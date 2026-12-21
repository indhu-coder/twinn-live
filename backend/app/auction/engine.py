import json
import os
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from redis.asyncio import Redis


@dataclass(frozen=True)
class BidResult:
    accepted: bool
    code: int
    reason: str
    current_price_cents: int | None = None
    highest_bidder_id: str | None = None
    end_time_ms: int | None = None
    min_increment_cents: int | None = None
    pinned_item_id: str | None = None


class AuctionEngine:
    def __init__(self, redis: Redis) -> None:
        self.redis = redis
        script_path = Path(__file__).with_name("place_bid.lua")
        self._place_bid_script = redis.register_script(script_path.read_text(encoding="utf-8"))

    @staticmethod
    def _auction_key(auction_id: str) -> str:
        return f"auction:{auction_id}"

    @staticmethod
    def _channel(auction_id: str) -> str:
        return f"auction:{auction_id}:updates"

    @staticmethod
    def _expiration_key() -> str:
        return "auction:expirations"

    @staticmethod
    def _payment_verified_key(bidder_id: str) -> str:
        return f"buyer:payment-verified:{bidder_id}"

    @staticmethod
    def decimal_to_cents(value: Decimal | str | int) -> int:
        try:
            amount = value if isinstance(value, Decimal) else Decimal(str(value))
        except (InvalidOperation, ValueError) as exc:
            raise ValueError("bid_amount must be a valid decimal") from exc

        cents = amount * 100
        if cents != cents.to_integral_value():
            raise ValueError("bid_amount cannot contain fractional cents")
        return int(cents)

    async def configure_auction(
        self,
        *,
        auction_id: str,
        status: str,
        seller_id: str,
        current_price: Decimal | str | int,
        min_increment: Decimal | str | int,
        duration_ms: int,
        pinned_item: str | None = None,
        pinned_item_id: str | None = None,
        pinned_item_image_url: str | None = None,
        show_id: str | None = None,
    ) -> None:
        if duration_ms <= 0:
            raise ValueError("duration_ms must be positive")
        seconds, microseconds = await self.redis.time()
        end_time_ms = seconds * 1000 + microseconds // 1000 + duration_ms
        mapping = {
            "status": status,
            "seller_id": seller_id,
            "current_price_cents": self.decimal_to_cents(current_price),
            "min_increment_cents": self.decimal_to_cents(min_increment),
            "end_time_ms": end_time_ms,
            "highest_bidder_id": "",
            "highest_bidder_name": "",
            "winner_name": "",
            "settlement_status": "live",
            # Always overwrite these so reconfiguring the same show auction
            # for the next item cannot leave a stale item/show ID behind.
            # Settlement keys off pinned_item_id, not the show/auction ID.
            "pinned_item": pinned_item or "",
            "pinned_item_id": pinned_item_id or "",
            "pinned_item_image_url": pinned_item_image_url or "",
            "show_id": show_id or "",
        }
        await self.redis.hset(
            self._auction_key(auction_id),
            mapping=mapping,
        )
        await self.redis.zadd(
            self._expiration_key(),
            {auction_id: end_time_ms},
        )
        if pinned_item_id:
            # A (re-)pinned item starts fresh: drop any stale per-item
            # settlement status from a previous run of this item.
            from app.settlement_state import clear_settlement_state

            await clear_settlement_state(self.redis, pinned_item_id)

    async def set_payment_verified(self, bidder_id: str) -> None:
        await self.redis.set(self._payment_verified_key(bidder_id), "1")

    async def get_state(self, auction_id: str) -> dict[str, Any] | None:
        state = await self.redis.hgetall(self._auction_key(auction_id))
        if not state:
            return None

        current_price_cents = int(state["current_price_cents"])
        min_increment_cents = int(state["min_increment_cents"])
        end_time_ms = int(state["end_time_ms"])
        winner_id = state.get("highest_bidder_id") or None
        # A refreshed client must not see LIVE after the timer ran out just
        # because Celery has not finalized the Redis status yet.
        seconds, microseconds = await self.redis.time()
        now_ms = seconds * 1000 + microseconds // 1000
        is_ended = state.get("status") == "ENDED" or (
            state.get("status") == "LIVE" and end_time_ms <= now_ms
        )
        return {
            "auction_id": auction_id,
            "show_id": state.get("show_id") or None,
            "status": "ENDED" if is_ended else state.get("status"),
            "is_ended": is_ended,
            "seller_id": state.get("seller_id"),
            "current_price_cents": current_price_cents,
            # Frozen at expiry: final_price_cents is the winning amount
            # (None when nobody bid); frozen_price_cents always carries the
            # last displayed price so the UI can lock it to the item.
            "final_price_cents": current_price_cents if is_ended and winner_id else None,
            "frozen_price_cents": current_price_cents if is_ended else None,
            "min_increment_cents": min_increment_cents,
            "next_minimum_bid_cents": (
                current_price_cents
                if is_ended
                else current_price_cents + min_increment_cents
            ),
            "highest_bidder_id": winner_id,
            "winner_id": winner_id if is_ended else None,
            # Filled by Celery settlement (tasks._publish_auction_ended)
            # once the winner is known; None until then, and the gallery
            # API (GET /api/shows/{id}) carries the same name.
            "winner_name": (
                (state.get("winner_name") or state.get("highest_bidder_name") or None)
                if is_ended and winner_id
                else None
            ),
            "has_winner": bool(winner_id),
            "highest_bidder_name": state.get("highest_bidder_name") or None,
            "highest_bidder_avatar_url": state.get("highest_bidder_avatar_url") or None,
            "winner_avatar_url": (
                (state.get("winner_avatar_url") or state.get("highest_bidder_avatar_url") or None)
                if is_ended and winner_id
                else None
            ),
            # Persisted by tasks._publish_auction_ended / expire_auction
            # so pending/failed settlement survives a page refresh;
            # derived when an older hash has no stored value.
            "settlement_status": (
                "live"
                if not is_ended
                else "unsold"
                if not winner_id
                else state.get("settlement_status")
                if state.get("settlement_status")
                in ("pending", "sold", "permanent_failure")
                else "pending"
            ),
            "end_time_ms": end_time_ms,
            "pinned_item": state.get("pinned_item") or None,
            "pinned_item_id": state.get("pinned_item_id") or None,
            "pinned_item_image_url": state.get("pinned_item_image_url") or None,
        }

    async def expire_auction(self, auction_id: str) -> bool:
        """Stop bidding now and queue the auction for settlement.

        Returns True if a live auction was expired. The expiration entry is
        kept (scored due immediately) so the Celery dispatcher settles any
        winning bid exactly once; with no winner it is cleaned up there.
        """
        state = await self.redis.hgetall(self._auction_key(auction_id))
        if not state or state.get("status") != "LIVE":
            return False
        seconds, microseconds = await self.redis.time()
        now_ms = seconds * 1000 + microseconds // 1000
        has_winner = bool(state.get("highest_bidder_id"))
        settlement_status = "pending" if has_winner else "unsold"
        await self.redis.hset(
            self._auction_key(auction_id),
            mapping={
                "status": "ENDED",
                "end_time_ms": now_ms,
                "settlement_status": settlement_status,
            },
        )
        if state.get("pinned_item_id"):
            from app.settlement_state import record_settlement_state

            await record_settlement_state(
                self.redis,
                state["pinned_item_id"],
                settlement_status,
                show_id=state.get("show_id") or auction_id,
                winner_id=state.get("highest_bidder_id") or None,
                winner_name=(
                    state.get("winner_name")
                    or state.get("highest_bidder_name")
                    or None
                ),
                amount_cents=int(state.get("current_price_cents") or 0),
            )
        await self.redis.zadd(self._expiration_key(), {auction_id: now_ms})
        await self.redis.publish(
            self._channel(auction_id),
            json.dumps(
                {
                    "type": "AUCTION_ENDED",
                    "auction_id": auction_id,
                    "show_id": state.get("show_id") or None,
                    "status": "ENDED",
                    "is_ended": True,
                    "pinned_item": state.get("pinned_item") or None,
                    "pinned_item_id": state.get("pinned_item_id") or None,
                    "pinned_item_image_url": state.get("pinned_item_image_url") or None,
                    "highest_bidder_id": state.get("highest_bidder_id") or None,
                    "winner_id": state.get("highest_bidder_id") or None,
                    "winner_name": (
                        state.get("winner_name")
                        or state.get("highest_bidder_name")
                        or None
                    ),
                    "has_winner": bool(state.get("highest_bidder_id")),
                    "current_price_cents": int(state.get("current_price_cents") or 0),
                    "final_price_cents": (
                        int(state.get("current_price_cents") or 0)
                        if state.get("highest_bidder_id")
                        else None
                    ),
                    "frozen_price_cents": int(state.get("current_price_cents") or 0),
                    "settlement_status": settlement_status,
                    "end_time_ms": now_ms,
                },
                separators=(",", ":"),
            ),
        )
        return True

    async def place_bid(
        self,
        *,
        auction_id: str,
        bidder_id: str,
        bid_amount: Decimal | str | int,
        bidder_name: str | None = None,
        bidder_avatar_url: str | None = None,
    ) -> BidResult:
        bid_cents = self.decimal_to_cents(bid_amount)
        response = await self._place_bid_script(
            keys=[
                self._auction_key(auction_id),
                self._expiration_key(),
                self._payment_verified_key(bidder_id),
            ],
            args=[
                bidder_id,
                bid_cents,
                auction_id,
                # Demo mode: payment verification not required at all.
                "0"
                if os.getenv("PAYMENTS_DEMO_MODE", "").strip().lower() == "true"
                else "1",
            ],
        )

        code = int(response[0])
        reason = str(response[1])
        accepted = code == 0

        result = BidResult(
            accepted=accepted,
            code=code,
            reason=reason,
            current_price_cents=int(response[2]) if accepted else None,
            highest_bidder_id=str(response[3]) if accepted else None,
            end_time_ms=int(response[4]) if accepted else None,
            min_increment_cents=(
                int(response[6]) if accepted and len(response) > 6 else None
            ),
            pinned_item_id=(
                str(response[7])
                if accepted and len(response) > 7 and response[7]
                else None
            ),
        )

        if accepted:
            await self.redis.publish(
                self._channel(auction_id),
                json.dumps(
                    {
                        "type": "bid_accepted",
                        "auction_id": auction_id,
                        "pinned_item_id": result.pinned_item_id,
                        "item_id": result.pinned_item_id,
                        "bidder_id": result.highest_bidder_id,
                        "highest_bidder_id": result.highest_bidder_id,
                        "highest_bidder_name": bidder_name,
                        "winner_name": bidder_name,
                        "highest_bidder_avatar_url": bidder_avatar_url,
                        "winner_avatar_url": bidder_avatar_url,
                        "current_price_cents": result.current_price_cents,
                        "min_increment_cents": result.min_increment_cents,
                        "next_minimum_bid_cents": (
                            result.current_price_cents + result.min_increment_cents
                            if result.current_price_cents is not None
                            and result.min_increment_cents is not None
                            else None
                        ),
                        "end_time_ms": result.end_time_ms,
                    },
                    separators=(",", ":"),
                ),
            )

        return result

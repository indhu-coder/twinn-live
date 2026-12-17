import asyncio
import json
import logging
import os
import uuid
from decimal import Decimal
from pathlib import Path

from celery import shared_task
from redis import Redis
from redis.asyncio import Redis as AsyncRedis

from app.db import AsyncSessionLocal
from app.display_names import safe_winner_name
from app.auction.engine import AuctionEngine
from app.models import AuctionItem, AuctionItemStatus, User
from app.payments import PaymentGateway
from app.settlement import settle_winning_bid
from app.settlement_state import make_snapshot, record_settlement_state


logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
_FINALIZE_SCRIPT_PATH = Path(__file__).with_name("auction") / "finalize_auction.lua"
_RELEASE_LOCK_SCRIPT = """
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
end
return 0
"""


class SettlementRetry(RuntimeError):
    """Transient settlement failure carrying the captured snapshot.

    Celery autoretry of the legacy (no-snapshot) call would re-run the
    finalize script against the show hash — which the seller may have
    re-pinned for the next item by then. Retrying with the snapshot
    settles the old item without touching the new auction.
    """

    def __init__(self, snapshot, original=None):
        super().__init__(str(original) if original else "settlement retry")
        self.snapshot = snapshot
        self.original = original


def _settlement_lock_key(auction_id: str) -> str:
    return f"auction:settlement-lock:{auction_id}"


def _item_lock_key(item_id: str) -> str:
    # Per-item, not per-show: item 1 settling must not block item 2's
    # settlement (or its auction) in a multi-item show.
    return f"auction:settlement-lock:item:{item_id}"


async def _mark_item_terminal(session_factory, item_id, *, sold: bool) -> None:
    """Move an ended item out of ACTIVE immediately.

    Sold-but-unsettled items used to stay ACTIVE until payment
    settlement succeeded, which blocked start-next (409 "already
    active") and Seller Studio's Start buttons — the seller could not
    auction the next item until Celery landed the order. The item is
    SOLD the moment its auction ends with a winner; settlement_status
    (pending/failed/sold) tracks the payment/order separately.
    Best-effort: a DB hiccup here must not lose the settlement itself
    (settle_winning_bid also sets SOLD, and start-next finalizes any
    ACTIVE-but-ended item before pinning the next).
    """
    try:
        item_uuid = uuid.UUID(str(item_id))
    except (TypeError, ValueError):
        return
    try:
        async with session_factory() as session:
            async with session.begin():
                item = await session.get(AuctionItem, item_uuid)
                if item is not None and item.status == AuctionItemStatus.ACTIVE:
                    item.status = (
                        AuctionItemStatus.SOLD
                        if sold
                        else AuctionItemStatus.UNSOLD
                    )
    except Exception:
        logger.exception("Failed to mark item %s terminal", item_id)


async def _mark_item_unsold(session_factory, pinned_item_id) -> None:
    await _mark_item_terminal(session_factory, pinned_item_id, sold=False)


async def _winner_name(session_factory, winner_id) -> str | None:
    """Public winner label for AUCTION_ENDED; best-effort, never email."""
    try:
        winner_uuid = uuid.UUID(str(winner_id))
    except (TypeError, ValueError):
        return None
    try:
        async with session_factory() as session:
            user = await session.get(User, winner_uuid)
    except Exception:
        logger.exception("Failed to look up winner name for %s", winner_id)
        return None
    if user is None:
        return None
    return safe_winner_name(user.display_name, user.email)


async def _publish_auction_ended(
    redis,
    auction_id: str,
    *,
    winner_id: str | None,
    final_price_cents: int,
    settlement_status: str,
    winner_name: str | None = None,
    pinned_item_id: str | None = None,
    pinned_item: str | None = None,
    pinned_item_image_url: str | None = None,
    show_id: str | None = None,
    end_time_ms=None,
) -> None:
    """Tell live clients one item's auction ended and its amount froze.

    The event always names its item (``pinned_item_id``) so clients can
    update that gallery card only. The show-level auction hash is only
    written when it still describes this item: if the seller already
    pinned the next item, a late settlement event for the old item
    must not clobber the new live auction's winner/settlement fields.
    Per-item status always lands in ``settlement:{item_id}``.
    Best-effort: a publish failure must not break settlement.
    """
    try:
        state = {}
        hgetall = getattr(redis, "hgetall", None)
        if hgetall is not None:
            state = await hgetall(AuctionEngine._auction_key(auction_id)) or {}
        current_item_id = state.get("pinned_item_id") or None
        if pinned_item_id is None:
            pinned_item_id = current_item_id
        is_current = bool(pinned_item_id) and str(current_item_id) == str(
            pinned_item_id
        )
        if is_current:
            pinned_item = pinned_item or state.get("pinned_item") or None
            pinned_item_image_url = (
                pinned_item_image_url
                or state.get("pinned_item_image_url")
                or None
            )
            end_time_ms = end_time_ms or state.get("end_time_ms")
            hset = getattr(redis, "hset", None)
            if hset is not None:
                mapping = {"settlement_status": settlement_status}
                if winner_name:
                    mapping["winner_name"] = winner_name
                    mapping["highest_bidder_name"] = winner_name
                await hset(
                    AuctionEngine._auction_key(auction_id), mapping=mapping
                )
        await record_settlement_state(
            redis,
            pinned_item_id,
            settlement_status,
            show_id=show_id or state.get("show_id") or auction_id,
            winner_id=winner_id,
            winner_name=winner_name,
            amount_cents=final_price_cents,
        )
        payload = {
            "type": "AUCTION_ENDED",
            "auction_id": auction_id,
            "show_id": show_id or state.get("show_id") or auction_id,
            "status": "ENDED",
            "is_ended": True,
            "pinned_item": pinned_item,
            "pinned_item_id": pinned_item_id,
            "item_id": pinned_item_id,
            "pinned_item_image_url": pinned_item_image_url,
            "highest_bidder_id": winner_id,
            "winner_id": winner_id,
            "winner_name": winner_name if winner_id else None,
            "has_winner": bool(winner_id),
            "current_price_cents": final_price_cents,
            "final_price_cents": final_price_cents if winner_id else None,
            "frozen_price_cents": final_price_cents,
            "settlement_status": settlement_status,
            "end_time_ms": int(end_time_ms) if end_time_ms else None,
        }
        await redis.publish(
            AuctionEngine._channel(auction_id),
            json.dumps(payload, separators=(",", ":")),
        )
    except Exception:
        logger.exception("Failed to publish AUCTION_ENDED for %s", auction_id)


@shared_task(name="app.tasks.dispatch_expired_auctions")
def dispatch_expired_auctions() -> int:
    redis = Redis.from_url(REDIS_URL, decode_responses=True)
    try:
        seconds, microseconds = redis.time()
        server_now_ms = seconds * 1000 + microseconds // 1000
        auction_ids = redis.zrangebyscore(
            "auction:expirations", "-inf", server_now_ms, start=0, num=100
        )
        dispatched = 0
        for auction_id in auction_ids:
            # A settlement already in flight for the pinned item will
            # remove the expiration entry; do not spawn a duplicate
            # task every second meanwhile.
            pinned_item_id = redis.hget(
                AuctionEngine._auction_key(auction_id), "pinned_item_id"
            )
            if pinned_item_id and redis.exists(
                _item_lock_key(str(pinned_item_id))
            ):
                continue
            if redis.exists(_settlement_lock_key(auction_id)):
                continue
            settle_auction.delay(auction_id)
            dispatched += 1
        return dispatched
    finally:
        redis.close()


@shared_task(
    name="app.tasks.settle_auction",
    bind=True,
    max_retries=5,
)
def settle_auction(self, auction_id: str, snapshot: dict | None = None) -> str:
    """Settle one ended auction item.

    ``snapshot`` (item/winner/amount captured at auction end) is the
    preferred form: it settles that item even after the seller pinned
    the next one. Without it (Beat dispatcher, older queued tasks) the
    finalize script captures the snapshot atomically from Redis.
    Transient failures retry with the snapshot, never by re-finalizing
    whatever item happens to be pinned then.
    """
    try:
        return asyncio.run(_settle_auction(auction_id, snapshot=snapshot))
    except SettlementRetry as retry:
        if self.request.retries >= self.max_retries:
            # Out of automatic retries: surface failed (Retry button
            # re-enqueues the same snapshot) instead of pending forever.
            async def _record_failed():
                redis = AsyncRedis.from_url(REDIS_URL, decode_responses=True)
                try:
                    await record_settlement_state(
                        redis,
                        retry.snapshot.get("item_id"),
                        "permanent_failure",
                        show_id=retry.snapshot.get("show_id") or auction_id,
                        winner_id=retry.snapshot.get("winner_id"),
                        amount_cents=retry.snapshot.get("amount_cents"),
                    )
                finally:
                    await redis.aclose()

            try:
                asyncio.run(_record_failed())
            except Exception:
                logger.exception("Failed to record settlement failure")
            raise retry.original or retry
        raise self.retry(
            args=[auction_id, retry.snapshot],
            exc=retry.original or retry,
            countdown=min(2 ** self.request.retries, 60),
        )


async def _remove_expiration_if_current(redis, auction_id, item_id) -> None:
    """Drop the dispatcher entry only if it still belongs to this item.

    The expirations set is keyed by show; after the seller pins the
    next item its entry is that item's timer and must survive.
    """
    try:
        current = await redis.hget(
            AuctionEngine._auction_key(auction_id), "pinned_item_id"
        )
    except Exception:
        current = None
    if current is None or str(current) == str(item_id):
        await redis.zrem(AuctionEngine._expiration_key(), auction_id)


async def _settle_snapshot(
    auction_id: str,
    snapshot: dict,
    *,
    redis,
    session_factory,
    gateway,
    settle_fn,
) -> str:
    """Settle exactly the snapshotted item, whatever is pinned now."""
    factory = session_factory or AsyncSessionLocal
    item_id = str(snapshot.get("item_id") or auction_id)
    winner_id = snapshot.get("winner_id") or None
    amount_cents = int(snapshot.get("amount_cents") or 0)
    publish_fields = {
        "pinned_item_id": item_id,
        "pinned_item": snapshot.get("pinned_item"),
        "pinned_item_image_url": snapshot.get("pinned_item_image_url"),
        "show_id": snapshot.get("show_id") or auction_id,
        "end_time_ms": snapshot.get("end_time_ms"),
    }

    if not winner_id:
        await _mark_item_terminal(factory, item_id, sold=False)
        await _remove_expiration_if_current(redis, auction_id, item_id)
        await _publish_auction_ended(
            redis,
            auction_id,
            winner_id=None,
            final_price_cents=amount_cents,
            settlement_status="unsold",
            **publish_fields,
        )
        return "no_winner"

    winner_id = str(winner_id)
    # SOLD at auction end, before payment settlement: this is what
    # frees the seller to pin the next item immediately.
    await _mark_item_terminal(factory, item_id, sold=True)
    winner_name = await _winner_name(factory, winner_id)
    await _publish_auction_ended(
        redis,
        auction_id,
        winner_id=winner_id,
        final_price_cents=amount_cents,
        settlement_status="pending",
        winner_name=winner_name,
        **publish_fields,
    )

    lock_key = _item_lock_key(item_id)
    lock_token = str(uuid.uuid4())
    if not await redis.set(lock_key, lock_token, nx=True, ex=300):
        # Another task is settling this item; retry with the snapshot
        # instead of dropping this attempt on the floor.
        raise SettlementRetry(
            snapshot, RuntimeError("settlement already in progress")
        )
    try:
        await _remove_expiration_if_current(redis, auction_id, item_id)
        settle = settle_fn or settle_winning_bid
        try:
            await settle(
                auction_id=item_id,
                winner_id=winner_id,
                amount=Decimal(amount_cents) / 100,
                session_factory=factory,
                gateway=gateway or PaymentGateway(),
            )
        except ValueError:
            # Permanent data problem (unknown item/buyer, no verified
            # payment method, capture conflict, bad ID): retrying
            # cannot fix it. The item stays SOLD with settlement
            # failed visible + Retry; the seller still moves on.
            logger.exception(
                "Permanent settlement failure for auction %s item %s; "
                "not retrying. Manual intervention required.",
                auction_id,
                item_id,
            )
            await _publish_auction_ended(
                redis,
                auction_id,
                winner_id=winner_id,
                final_price_cents=amount_cents,
                settlement_status="permanent_failure",
                winner_name=winner_name,
                **publish_fields,
            )
            return "permanent_failure"
        except Exception as exc:
            # Transient: Celery retries with this snapshot, so the old
            # item settles even if a new item is live by then.
            raise SettlementRetry(snapshot, exc) from exc
        await _publish_auction_ended(
            redis,
            auction_id,
            winner_id=winner_id,
            final_price_cents=amount_cents,
            settlement_status="sold",
            winner_name=winner_name,
            **publish_fields,
        )
        return "settled"
    finally:
        await redis.eval(_RELEASE_LOCK_SCRIPT, 1, lock_key, lock_token)


async def _settle_auction(
    auction_id: str,
    *,
    snapshot: dict | None = None,
    redis=None,
    session_factory=None,
    gateway=None,
    settle_fn=None,
) -> str:
    """Settle one expired auction.

    With ``snapshot`` the item/winner/amount are already known and the
    show hash is never consulted for them. Without it, the finalize
    script flips LIVE->ENDED and returns the pinned snapshot
    atomically, so a seller pinning the next item a moment later
    cannot redirect this settlement onto the new item.
    """
    owns_redis = redis is None
    if owns_redis:
        redis = AsyncRedis.from_url(REDIS_URL, decode_responses=True)
    try:
        if snapshot and snapshot.get("item_id"):
            return await _settle_snapshot(
                auction_id,
                snapshot,
                redis=redis,
                session_factory=session_factory,
                gateway=gateway,
                settle_fn=settle_fn,
            )

        finalize = redis.register_script(
            _FINALIZE_SCRIPT_PATH.read_text(encoding="utf-8")
        )
        result = await finalize(
            keys=[
                AuctionEngine._auction_key(auction_id),
                AuctionEngine._expiration_key(),
            ],
            args=[auction_id],
        )
        code = int(result[0])
        if code == 1:
            await redis.zrem(AuctionEngine._expiration_key(), auction_id)
            return "not_live"
        if code == 2:
            return "not_expired"

        def _field(index):
            if len(result) > index and result[index]:
                return str(result[index])
            return None

        item_id = _field(3)
        if not item_id:
            # Legacy hash without pinned_item_id (pre-fix auctions) or a
            # test double: fall back to reading it, then to the auction
            # ID, which settlement rejects permanently instead of looping.
            item_id = await redis.hget(
                AuctionEngine._auction_key(auction_id), "pinned_item_id"
            )
            item_id = str(item_id) if item_id else auction_id
        snapshot = make_snapshot(
            show_id=_field(6) or auction_id,
            item_id=item_id,
            winner_id=str(result[1]) if result[1] else None,
            amount_cents=int(result[2]),
            pinned_item=_field(4),
            pinned_item_image_url=_field(5),
            end_time_ms=_field(7),
        )
        return await _settle_snapshot(
            auction_id,
            snapshot,
            redis=redis,
            session_factory=session_factory,
            gateway=gateway,
            settle_fn=settle_fn,
        )
    finally:
        if owns_redis:
            await redis.aclose()


@shared_task(name="app.tasks.send_live_notifications")
def send_live_notifications(show_id: str) -> dict:
    """Go-live email/SMS to followers + seller confirmation."""
    from app.notifications import dispatch_live_notifications

    return asyncio.run(dispatch_live_notifications(show_id))

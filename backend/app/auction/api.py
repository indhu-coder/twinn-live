import asyncio
import json
import logging
import uuid
from decimal import Decimal

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.auth import decode_access_token
from app.db import AsyncSessionLocal
from app.avatar_host import read_last_answer, read_present_state
from app.display_names import safe_winner_name
from app.models import Bid, Show, User

logger = logging.getLogger(__name__)

router = APIRouter()


# NOTE: there is deliberately no POST /auctions/{id}/configure endpoint.
# Auctions are configured only by the authenticated, owning seller through
# POST /api/shows/{show_id}/start-next; a public configure endpoint allowed
# unauthenticated takeover/reset of a live auction.


@router.get("/auctions/{auction_id}")
async def get_auction(auction_id: str, request: Request) -> dict:
    engine = request.app.state.auction_engine
    state = await engine.get_state(auction_id)
    if state is None:
        raise HTTPException(status_code=404, detail="Auction not found")
    return state


@router.websocket("/ws/auctions/{auction_id}")
async def auction_websocket(websocket: WebSocket, auction_id: str) -> None:
    await websocket.accept()
    engine = websocket.app.state.auction_engine
    pubsub = engine.redis.pubsub()
    await pubsub.subscribe(engine._channel(auction_id))
    # Send current state immediately after subscribing: a pin that
    # landed between the client's REST fetch and socket connect was
    # previously missed forever, leaving the buyer on "Awaiting"
    # with no working Bid button.
    try:
        initial_state = await engine.get_state(auction_id)
    except Exception:
        initial_state = None
    if initial_state is not None:
        await websocket.send_json({"type": "auction_state", **initial_state})
    # New joiner mid-presentation gets the current AI Avatar state.
    avatar_state = await read_present_state(engine.redis, auction_id)
    if avatar_state is not None:
        await websocket.send_json(avatar_state)
        last_answer = await read_last_answer(engine.redis, auction_id)
        if last_answer is not None:
            await websocket.send_json({**last_answer, "replay": True})
    presence_member: str | None = None
    auth_user_id: str | None = None
    authorization = websocket.headers.get("authorization", "")
    token = (
        authorization[7:]
        if authorization.lower().startswith("bearer ")
        else websocket.query_params.get("token", "")
    )
    if token:
        try:
            authenticated_user = decode_access_token(token)
            auth_user_id = str(uuid.UUID(str(authenticated_user.get("sub") or "")))
            presence_member = auth_user_id
        except (HTTPException, ValueError):
            presence_member = None
    if presence_member is not None:
        try:
            show_uuid = uuid.UUID(auction_id)
        except ValueError:
            presence_member = None
        else:
            async with AsyncSessionLocal() as session:
                seller_id = await session.scalar(
                    select(Show.seller_id).where(Show.id == show_uuid)
                )
            if seller_id is None or str(seller_id) == presence_member:
                presence_member = None
            else:
                await engine.redis.sadd(f"show:{auction_id}:presence", presence_member)

    async def forward_updates() -> None:
        async for message in pubsub.listen():
            if message["type"] != "message":
                continue
            data = message["data"]
            if isinstance(data, bytes):
                data = data.decode("utf-8")
            await websocket.send_text(data)

    forward_task = asyncio.create_task(forward_updates())
    try:
        while True:
            payload = json.loads(await websocket.receive_text())
            if payload.get("action") != "bid":
                if payload.get("action") == "chat":
                    text = str(payload.get("text", "")).strip()
                    if text:
                        # Name/avatar come from the authenticated user
                        # row, never trusted from the client payload.
                        chat_name = str(payload.get("name") or "Viewer")
                        chat_avatar = None
                        if auth_user_id is not None:
                            async with AsyncSessionLocal() as session:
                                sender = await session.get(
                                    User, uuid.UUID(auth_user_id)
                                )
                            if sender is not None:
                                chat_name = safe_winner_name(
                                    sender.display_name, sender.email
                                )
                                chat_avatar = sender.avatar_url
                        await engine.redis.publish(
                            engine._channel(auction_id),
                            json.dumps(
                                {
                                    "type": "chat",
                                    "id": str(payload.get("id") or f"{auth_user_id or 'viewer'}-{asyncio.get_running_loop().time()}"),
                                    "sender_id": auth_user_id,
                                    "name": chat_name,
                                    "avatar_url": chat_avatar,
                                    "text": text[:500],
                                },
                                separators=(",", ":"),
                            ),
                        )
                    continue
                await websocket.send_json({"type": "error", "reason": "invalid_action"})
                continue

            authorization = websocket.headers.get("authorization", "")
            token = (
                authorization[7:]
                if authorization.lower().startswith("bearer ")
                else websocket.query_params.get("token", "")
            )
            try:
                authenticated_user = decode_access_token(token)
            except HTTPException:
                await websocket.send_json({"type": "error", "reason": "authentication_required"})
                continue

            try:
                bidder_id = str(uuid.UUID(str(authenticated_user.get("sub") or "")))
            except ValueError:
                await websocket.send_json({"type": "error", "reason": "authentication_required"})
                continue
            # The bidder is always the authenticated JWT subject. Any
            # client-supplied bidder_id is ignored (older clients sent a
            # placeholder that never matched the token).
            bid_amount = payload.get("bid_amount")

            bidder = None
            try:
                async with AsyncSessionLocal() as session:
                    bidder = await session.get(User, uuid.UUID(bidder_id))
            except Exception:
                logger.exception("Failed to look up bidder %s", bidder_id)
            bidder_name = (
                safe_winner_name(bidder.display_name, bidder.email)
                if bidder is not None else None
            )
            # Self-heal payment flag (Redis recreate loses it) before Lua gate.
            from app.payment_verified import ensure_payment_verified
            await ensure_payment_verified(bidder_id, engine.redis)
            try:
                result = await engine.place_bid(
                    auction_id=auction_id,
                    bidder_id=bidder_id,
                    bid_amount=bid_amount,
                    bidder_name=bidder_name,
                    bidder_avatar_url=bidder.avatar_url if bidder else None,
                )
            except (ValueError, TypeError):
                await websocket.send_json({"type": "error", "reason": "invalid_bid_amount"})
                continue

            state = await engine.get_state(auction_id)
            # The item the bid actually landed on, captured atomically
            # by place_bid.lua. Reading pinned_item_id from a later
            # get_state could name the NEXT item if the seller already
            # moved on, persisting this bid against the wrong item.
            bid_item_id = result.pinned_item_id or (
                state.get("pinned_item_id") if state else None
            )
            if result.accepted and bid_item_id:
                # Persist the accepted bid immediately. Bids used to
                # live only in Redis until settlement inserted the
                # winning one, so if Celery settlement stalled/failed
                # there was no buyer name or amount anywhere in the DB
                # for Seller Studio / post-show orders to show.
                # Best-effort: the Redis bid already stands, and
                # settlement re-inserts the winning bid if missing.
                try:
                    async with AsyncSessionLocal() as session:
                        session.add(
                            Bid(
                                item_id=uuid.UUID(str(bid_item_id)),
                                bidder_id=uuid.UUID(bidder_id),
                                amount=Decimal(
                                    result.current_price_cents or 0
                                )
                                / 100,
                            )
                        )
                        await session.commit()
                    if bidder is not None and (
                        await engine.redis.hget(
                            engine._auction_key(auction_id), "pinned_item_id"
                        )
                    ) == str(bid_item_id):
                        await engine.redis.hset(
                            engine._auction_key(auction_id),
                            mapping={
                                "highest_bidder_name": safe_winner_name(
                                    bidder.display_name, bidder.email
                                ),
                                "highest_bidder_avatar_url": (
                                    bidder.avatar_url or ""
                                ),
                            },
                        )
                except Exception:
                    logger.exception(
                        "Failed to persist accepted bid for auction %s",
                        auction_id,
                    )
            await websocket.send_json(
                {
                    "type": "bid_result",
                    "accepted": result.accepted,
                    "code": result.code,
                    "reason": result.reason,
                    "current_price_cents": (
                        result.current_price_cents
                        if result.current_price_cents is not None
                        else (state or {}).get("current_price_cents")
                    ),
                    "min_increment_cents": (state or {}).get("min_increment_cents"),
                    "next_minimum_bid_cents": (state or {}).get(
                        "next_minimum_bid_cents"
                    ),
                    "highest_bidder_id": result.highest_bidder_id,
                    "highest_bidder_name": bidder_name if result.accepted else (state or {}).get("highest_bidder_name"),
                    "winner_name": bidder_name if result.accepted else None,
                    "highest_bidder_avatar_url": (bidder.avatar_url if bidder else None) if result.accepted else None,
                    "pinned_item_id": bid_item_id,
                    "item_id": bid_item_id,
                    "end_time_ms": result.end_time_ms
                    if result.end_time_ms is not None
                    else (state or {}).get("end_time_ms"),
                }
            )
    except (WebSocketDisconnect, json.JSONDecodeError):
        pass
    finally:
        forward_task.cancel()
        await asyncio.gather(forward_task, return_exceptions=True)
        await pubsub.unsubscribe(engine._channel(auction_id))
        await pubsub.close()
        if presence_member is not None:
            await engine.redis.srem(f"show:{auction_id}:presence", presence_member)

import json
import hmac
import logging
import os
import secrets
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_authenticated_user
from app.db import AsyncSessionLocal
from app.demo_reset import reset_demo_show
from app.display_names import safe_winner_name
from app.livekit import (
    create_room_token,
    livekit_server_url,
    livekit_token_diagnostics,
)
from app.notifications import enqueue_live_notifications
from app.settlement_state import (
    make_snapshot,
    normalize_settlement_status,
    read_settlement_states,
    record_settlement_state,
)
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Bid,
    EscrowLedger,
    EscrowStatus,
    Order,
    OrderItem,
    OrderStatus,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)


logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/shows")
shipping_router = APIRouter(prefix="/api/webhooks")
DEMO_SHOW_SLUG = "demo-show"
DEMO_SHOW_TITLE = "Friday Collectibles Drop"


async def get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


class AuctionItemInput(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    image_url: str | None = Field(default=None, max_length=2048)
    starting_price: Decimal = Field(gt=0)

    @field_validator("image_url", mode="before")
    @classmethod
    def _validate_image_url(cls, value):
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("image_url must be a string URL")
        value = value.strip()
        if not value:
            return None
        if not (value.startswith("https://") or value.startswith("http://")):
            raise ValueError("image_url must start with http:// or https://")
        return value
    min_increment: Decimal = Field(default=Decimal("1.00"), gt=0)
    weight: Decimal = Field(default=Decimal("0.000"), ge=0)


class ScheduleShowRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    currency: str = Field(default="USD", min_length=3, max_length=3)
    starts_at: datetime | None = None
    items: list[AuctionItemInput] = Field(min_length=1)


class StartNextRequest(BaseModel):
    duration_ms: int = Field(default=60_000, gt=0)
    # Optional: start this specific DRAFT item instead of the next queued one.
    item_id: uuid.UUID | None = None


class GiveawayRequest(BaseModel):
    title: str = Field(default="Show giveaway", min_length=1, max_length=200)
    weight: Decimal = Field(default=Decimal("0.000"), ge=0)


class ShippingWebhookRequest(BaseModel):
    tracking_id: str = Field(min_length=1, max_length=80)
    status: Literal["delivered"]


def _authenticated_user_id(user: dict) -> uuid.UUID:
    try:
        return uuid.UUID(str(user["sub"]))
    except (KeyError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=401, detail="Invalid authenticated user") from exc


async def _owned_show(
    db: AsyncSession, show_id: str, seller_id: uuid.UUID, *, lock: bool = False
) -> Show:
    try:
        show_uuid = uuid.UUID(show_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Show not found") from exc

    query = select(Show).where(Show.id == show_uuid, Show.seller_id == seller_id)
    if lock:
        query = query.with_for_update()
    show = await db.scalar(query)
    if show is None:
        raise HTTPException(status_code=404, detail="Show not found")
    return show


async def _get_show_by_id_or_slug(db: AsyncSession, show_id: str) -> Show:
    if show_id == DEMO_SHOW_SLUG:
        show = await db.scalar(
            select(Show)
            .where(Show.title == DEMO_SHOW_TITLE)
            .options(
                selectinload(Show.items),
                selectinload(Show.seller).selectinload(SellerProfile.user),
            )
            .order_by(Show.created_at, Show.id)
        )
    else:
        try:
            show_uuid = uuid.UUID(show_id)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="Show not found") from exc
        show = await db.scalar(
            select(Show)
            .where(Show.id == show_uuid)
            .options(
                selectinload(Show.items),
                selectinload(Show.seller).selectinload(SellerProfile.user),
            )
        )

    if show is None:
        raise HTTPException(status_code=404, detail="Show not found")
    return show



def _normalize_settlement_status(value) -> str | None:
    return normalize_settlement_status(value)


async def _auction_state(request, show_id) -> dict | None:
    """Redis auction state for the show, or None if unavailable.

    The DB alone cannot describe an expired-but-unsettled item: bids live
    in Redis until settlement, and the item row stays ACTIVE until Celery
    flips it to SOLD/UNSOLD. Reading Redis here is what lets Seller
    Studio stop claiming LIVE and show the buyer name while settlement
    is still pending or has failed.
    """
    if request is None:
        return None
    engine = getattr(getattr(request, "app", None), "state", None)
    engine = getattr(engine, "auction_engine", None)
    if engine is None:
        return None
    try:
        return await engine.get_state(str(show_id))
    except Exception:
        logger.exception("Failed to read auction state for show %s", show_id)
        return None


def _enqueue_settlement(show_id, snapshot: dict | None = None) -> str:
    """Enqueue settlement for one ended item; returns task id.

    Normal mode publishes a Celery task through app.celery_app
    explicitly (the FastAPI process never imports the worker's Celery
    app otherwise, so a bare shared_task.delay() would hit the wrong
    broker). Free single-service mode (FREE_SINGLE_SERVICE=true, no
    worker exists) schedules the same settlement in-process. Either
    way the snapshot (item/winner/amount at auction end) is what lets
    settlement complete for the old item after the seller pinned the
    next one, and settlement is idempotent (per-item lock +
    capture/order uniqueness), so enqueueing on end-show, start-next
    and retry cannot double-settle.
    """
    from app.free_mode import enqueue_settlement

    return enqueue_settlement(show_id, snapshot)


def _redis_client(request):
    state = getattr(getattr(request, "app", None), "state", None)
    redis = getattr(state, "redis", None)
    if redis is not None:
        return redis
    engine = getattr(state, "auction_engine", None)
    return getattr(engine, "redis", None)


async def _viewer_count(request, show_id) -> int | None:
    """Real presence count for a show, or None when unknown.

    Presence is the Redis set the auction socket maintains
    (``show:{id}:presence``, authenticated buyers only; the seller is
    excluded on join). Returning None instead of 0 when Redis is
    unreachable lets clients show "Live" without inventing a number.
    """
    redis = _redis_client(request)
    if redis is None:
        return None
    try:
        return int(await redis.scard(f"show:{show_id}:presence"))
    except Exception:
        logger.exception("Failed to read presence for show %s", show_id)
        return None


def _seller_label(show: Show) -> str:
    seller = show.seller
    if seller is not None:
        store = (seller.store_name or "").strip()
        if store:
            return store
        if seller.user is not None:
            label = safe_winner_name(seller.user.display_name, seller.user.email)
            if label:
                return label
    return "ShopOn seller"


def _seller_avatar_url(show: Show) -> str | None:
    seller = show.seller
    if seller is not None and seller.user is not None:
        return seller.user.avatar_url
    return None


async def _settlement_states_for(request, items) -> dict:
    """Per-item settlement status for items that may be pending/failed.

    The show auction hash only describes the currently pinned item;
    once the seller moves on, earlier items' pending/failed status
    lives in their own settlement:{item_id} hashes.
    """
    item_ids = [
        item.id
        for item in items
        if item.status
        in (
            AuctionItemStatus.ACTIVE,
            AuctionItemStatus.SOLD,
            AuctionItemStatus.UNSOLD,
        )
    ]
    if not item_ids:
        return {}
    return await read_settlement_states(_redis_client(request), item_ids)


async def _item_payloads(
    show: Show, db: AsyncSession, auction_state, settlement_states=None
) -> list[dict]:
    """Item cards with winner/settlement truth, settled or not.

    Winner resolution order: settled order (SOLD items) -> highest DB
    bid (persisted on bid acceptance and by settlement) -> Redis highest
    bidder (covers auctions bid on before bid persistence / Celery not
    having run yet). Draft items never carry a winner: re-seeding the
    demo resets items to draft while old orders/bids remain, and a draft
    card must not claim a stale result.
    """
    items = sorted(
        show.items,
        key=lambda item: (item.queue_position, item.created_at, item.id),
    )
    # Settled order lines for SOLD items.
    final_prices: dict = {}
    sold_item_ids = [
        item.id for item in items if item.status == AuctionItemStatus.SOLD
    ]
    if sold_item_ids:
        rows = (
            await db.execute(
                select(
                    OrderItem.auction_item_id,
                    OrderItem.unit_price,
                    Order.buyer_id,
                    User.display_name,
                    User.email,
                    User.avatar_url,
                )
                .join(Order, Order.id == OrderItem.order_id)
                .join(User, User.id == Order.buyer_id)
                .where(OrderItem.auction_item_id.in_(sold_item_ids))
            )
        ).all()
        final_prices = {
            item_id: (
                unit_price,
                buyer_id,
                safe_winner_name(display_name, email),
                avatar_url,
            )
            for item_id, unit_price, buyer_id, display_name, email, avatar_url in rows
        }
    # Highest persisted bid per non-draft item.
    highest_bids: dict = {}
    bid_item_ids = [
        item.id for item in items if item.status != AuctionItemStatus.DRAFT
    ]
    if bid_item_ids:
        rows = (
            await db.execute(
                select(
                    Bid.item_id,
                    Bid.amount,
                    Bid.bidder_id,
                    User.display_name,
                    User.email,
                    User.avatar_url,
                )
                .join(User, User.id == Bid.bidder_id)
                .where(Bid.item_id.in_(bid_item_ids))
                .order_by(Bid.amount.desc(), Bid.created_at.desc())
            )
        ).all()
        for item_id, amount, bidder_id, display_name, email, avatar_url in rows:
            highest_bids.setdefault(
                item_id,
                (
                    amount,
                    bidder_id,
                    safe_winner_name(display_name, email),
                    avatar_url,
                ),
            )
    # Redis state describes the currently/last pinned item of this show.
    state = auction_state or {}
    state_item_id = state.get("pinned_item_id")
    state_settlement = _normalize_settlement_status(
        state.get("settlement_status")
    )
    state_ended = bool(state.get("is_ended"))
    state_winner_id = state.get("winner_id") or state.get("highest_bidder_id")
    state_winner_name = state.get("winner_name") or state.get(
        "highest_bidder_name"
    )
    state_winner_avatar = state.get("winner_avatar_url") or state.get(
        "highest_bidder_avatar_url"
    )
    if state_winner_id and (not state_winner_name or not state_winner_avatar):
        try:
            winner = await db.get(User, uuid.UUID(str(state_winner_id)))
        except (TypeError, ValueError):
            winner = None
        if winner is not None:
            state_winner_name = state_winner_name or safe_winner_name(
                winner.display_name, winner.email
            )
            state_winner_avatar = state_winner_avatar or winner.avatar_url
    state_price_cents = state.get("final_price_cents") or state.get(
        "frozen_price_cents"
    ) or state.get("current_price_cents")

    settlement_states = settlement_states or {}
    payloads = []
    for item in items:
        is_state_item = bool(state_item_id) and str(item.id) == str(state_item_id)
        order = final_prices.get(item.id)
        highest = highest_bids.get(item.id)
        # This item's own settlement record: survives the seller
        # pinning the next item (which overwrites the show hash).
        item_settlement = settlement_states.get(str(item.id)) or {}
        item_settlement_status = _normalize_settlement_status(
            item_settlement.get("status")
        )
        winner_id = winner_name = winner_avatar = highest_bid = None
        if item.status != AuctionItemStatus.DRAFT:
            if order is not None:
                highest_bid, winner_id, winner_name, winner_avatar = order
            elif highest is not None:
                highest_bid, winner_id, winner_name, winner_avatar = highest
            elif item_settlement.get("winner_id"):
                winner_id = item_settlement["winner_id"]
                winner_name = item_settlement.get("winner_name")
                if item_settlement.get("amount_cents"):
                    highest_bid = (
                        Decimal(int(item_settlement["amount_cents"])) / 100
                    ).quantize(Decimal("0.01"))
            elif is_state_item and state_winner_id:
                winner_id = state_winner_id
                winner_name = state_winner_name
                winner_avatar = state_winner_avatar
                if state_price_cents:
                    highest_bid = (Decimal(int(state_price_cents)) / 100).quantize(Decimal("0.01"))
            if winner_id and (not winner_name or not winner_avatar):
                try:
                    winner = await db.get(User, uuid.UUID(str(winner_id)))
                except (TypeError, ValueError):
                    winner = None
                if winner is not None:
                    winner_name = winner_name or safe_winner_name(
                        winner.display_name, winner.email
                    )
                    winner_avatar = winner_avatar or winner.avatar_url
        # A DRAFT item is upcoming, full stop: stale Redis/settlement
        # records from before a demo reset must never mark it ended.
        auction_ended = bool(
            item.status != AuctionItemStatus.DRAFT
            and (
                item.status
                in (AuctionItemStatus.SOLD, AuctionItemStatus.UNSOLD)
                or (is_state_item and state_ended)
                or item_settlement_status
                in ("pending", "failed", "sold", "unsold")
                or (
                    item.status == AuctionItemStatus.ACTIVE
                    and show.status == ShowStatus.ENDED
                )
            )
        )
        if item.status == AuctionItemStatus.DRAFT:
            settlement_status = None
        elif order is not None:
            settlement_status = "sold"
        elif item.status == AuctionItemStatus.UNSOLD:
            settlement_status = "unsold"
        elif item_settlement_status in ("pending", "failed"):
            settlement_status = item_settlement_status
        elif item.status == AuctionItemStatus.SOLD:
            # SOLD at auction end, no order yet: payment settlement is
            # still in flight (or its status record expired).
            settlement_status = "pending"
        elif is_state_item and state_settlement in ("pending", "failed"):
            settlement_status = state_settlement
        elif auction_ended:
            # Expired/ended with a winner but no order yet: settlement
            # has not landed, whatever Celery is doing. No winner means
            # it will be marked unsold.
            settlement_status = "pending" if winner_id else "unsold"
        else:
            settlement_status = "live"
        frozen_price = None
        if order is not None:
            frozen_price = order[0]
        elif auction_ended and winner_id and highest_bid is not None:
            frozen_price = highest_bid
        payloads.append(
            {
                "item_id": str(item.id),
                "title": item.title,
                "description": item.description,
                "image_url": item.image_url,
                "starting_price": str(item.starting_price),
                "min_increment": str(item.min_increment),
                "status": item.status.value,
                "queue_position": item.queue_position,
                "highest_bid": (
                    str(highest_bid) if highest_bid is not None else None
                ),
                "final_price": (
                    str(frozen_price) if frozen_price is not None else None
                ),
                "sold_price": (
                    str(order[0]) if order is not None else None
                ),
                "winner_id": str(winner_id) if winner_id else None,
                "winner_name": winner_name,
                "winner_avatar_url": winner_avatar,
                "settlement_status": settlement_status,
                "is_auction_ended": auction_ended,
                "auction_end_time_ms": (
                    state.get("end_time_ms") if is_state_item else None
                ),
            }
        )
    return payloads


def _show_summary(
    show: Show, auction_state: dict | None = None, viewer_count: int | None = None
) -> dict:
    """Feed-card payload for one show (home live feed).

    The cover image is the currently live item's image when there is
    one, otherwise the first queued item with an image, so a card
    never shows a blank tile while the show has photos. The seller
    label is the store name, falling back to a masked display name —
    never a raw email address.
    """
    items = sorted(
        show.items,
        key=lambda item: (item.queue_position, item.created_at, item.id),
    )
    # "Live" on a feed card means an item auction is running right
    # now. An ACTIVE row alone is not proof: the show may have ended,
    # or the timer may have expired with settlement still pending
    # (item flips to SOLD/UNSOLD only when settlement/finalize runs).
    # The Redis auction state is the timer truth when available.
    active_item = next(
        (item for item in items if item.status == AuctionItemStatus.ACTIVE),
        None,
    )
    live_item = None
    if show.status == ShowStatus.LIVE and active_item is not None:
        state = auction_state or {}
        if not state:
            # No Redis state reachable (or none recorded): fall back to
            # the DB row so a genuinely live show still renders live.
            live_item = active_item
        else:
            state_item_id = state.get("pinned_item_id")
            settlement = _normalize_settlement_status(
                state.get("settlement_status")
            )
            end_time_ms = state.get("end_time_ms")
            expired = bool(
                state.get("is_ended")
                or state.get("status") == "ENDED"
                or settlement in ("pending", "failed", "sold", "unsold")
                or (
                    isinstance(end_time_ms, (int, float))
                    and end_time_ms
                    <= datetime.now(timezone.utc).timestamp() * 1000
                )
            )
            if (
                not expired
                and state.get("status") == "LIVE"
                and (
                    not state_item_id
                    or str(state_item_id) == str(active_item.id)
                )
            ):
                live_item = active_item
    cover_item = live_item or next(
        (item for item in items if item.image_url), None
    ) or (items[0] if items else None)
    seller_name = _seller_label(show)
    return {
        "show_id": str(show.id),
        "title": show.title,
        "description": show.description,
        "status": show.status.value,
        # True only while an item auction is actually running. A LIVE
        # show between items has status "live" but is_live False, so
        # the feed can say "next item soon" instead of claiming an
        # item is live; an ended show is never live.
        "is_live": live_item is not None,
        "currency": show.currency,
        "seller_id": str(show.seller_id),
        "seller_name": seller_name,
        "seller_avatar_url": _seller_avatar_url(show),
        # Real presence count while live; None = unknown (clients
        # show the Live pill without a number, never a fake count).
        "viewer_count": viewer_count if live_item is not None else None,
        "item_count": len(items),
        # Titles let the feed match a show to every category its
        # items belong to (e.g. demo collectibles + Nike sneakers).
        "item_titles": [item.title for item in items],
        "cover_image_url": cover_item.image_url if cover_item else None,
        "cover_item_title": cover_item.title if cover_item else None,
        "starting_price": (
            str(cover_item.starting_price) if cover_item else None
        ),
        "live_item": (
            {
                "item_id": str(live_item.id),
                "title": live_item.title,
                "image_url": live_item.image_url,
                "starting_price": str(live_item.starting_price),
                "status": live_item.status.value,
            }
            if live_item is not None
            else None
        ),
        "starts_at": show.starts_at.isoformat() if show.starts_at else None,
        "created_at": (
            show.created_at.isoformat() if show.created_at else None
        ),
    }


# NOTE: the list routes must stay above GET /{show_id}; otherwise
# "GET /api/shows" would be parsed as a show id and 404.
@router.get("")
@router.get("/")
async def list_shows(
    request: Request,
    limit: int = Query(default=50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Shows for the home feed: live first, then scheduled, then ended.

    Cancelled shows are hidden. Public (like GET /{show_id}) so the
    feed can render before/without a token; it exposes no buyer data.
    """
    status_rank = case(
        (Show.status == ShowStatus.LIVE, 0),
        (Show.status == ShowStatus.SCHEDULED, 1),
        else_=2,
    )
    shows = (
        await db.scalars(
            select(Show)
            .where(Show.status != ShowStatus.CANCELLED)
            .options(
                selectinload(Show.items),
                selectinload(Show.seller).selectinload(SellerProfile.user),
            )
            .order_by(status_rank, Show.created_at.desc(), Show.id)
            .limit(limit)
        )
    ).all()
    summaries = []
    for show in shows:
        # Only LIVE shows need the Redis timer check; ended/scheduled
        # shows can never have a live item.
        state = (
            await _auction_state(request, show.id)
            if show.status == ShowStatus.LIVE
            else None
        )
        summaries.append(
            _show_summary(
                show,
                state,
                await _viewer_count(request, show.id)
                if show.status == ShowStatus.LIVE
                else None,
            )
        )
    return {"shows": summaries}


@router.post("/demo-show/reset")
async def reset_demo_show_endpoint(
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Refresh everything about the seeded demo show.

    Prototype rule: any authenticated seller may reset the shared
    demo (she may be signed in as a newly registered seller, not the
    seeded demo seller); buyers get 403 and logged-out callers 401
    from the auth dependency. Reset scope is strictly the demo
    seller's demo show: clears demo orders, escrow/captures, bids,
    giveaway items and Redis auction / settlement state, and returns
    the demo items to DRAFT with images + descriptions. Non-demo
    shows are never touched.
    """
    user_id = _authenticated_user_id(user)
    seller_profile = await db.get(SellerProfile, user_id)
    if seller_profile is None:
        raise HTTPException(
            status_code=403,
            detail="Seller account required to reset the demo show",
        )
    summary = await reset_demo_show(db, _redis_client(request))
    return {
        "show_id": summary["show_id"],
        "items_reset": summary["items_reset"],
        "item_ids": summary["item_ids"],
        "orders_deleted": summary["orders_deleted"],
        "order_items_deleted": summary["order_items_deleted"],
        "escrow_deleted": summary["escrow_deleted"],
        "captures_deleted": summary["captures_deleted"],
        "bids_deleted": summary["bids_deleted"],
        "extra_items_deleted": summary["extra_items_deleted"],
        "redis_cleared": summary["redis_cleared"],
    }


@router.get("/{show_id}")
async def get_show(
    show_id: str,
    db: AsyncSession = Depends(get_db),
    request: Request = None,
) -> dict:
    show = await _get_show_by_id_or_slug(db, show_id)
    auction_state = await _auction_state(request, show.id)
    items = await _item_payloads(
        show,
        db,
        auction_state,
        await _settlement_states_for(request, show.items),
    )
    viewer_count = await _viewer_count(request, show.id)
    return {
        "show_id": str(show.id),
        "title": show.title,
        "description": show.description,
        "status": show.status.value,
        # True only while an item auction is actually running; an
        # ended show (or a LIVE show between items) is never live.
        "is_live": bool(
            show.status == ShowStatus.LIVE
            and any(
                item["status"] == "active"
                and not item["is_auction_ended"]
                and item["settlement_status"] == "live"
                for item in items
            )
        ),
        "currency": show.currency,
        "seller_id": str(show.seller_id),
        "seller_name": _seller_label(show),
        "seller_avatar_url": _seller_avatar_url(show),
        # Presence = viewers in the room and, for the giveaway,
        # the pool a winner is picked from. None when unknown.
        "viewer_count": viewer_count,
        "giveaway_entries": viewer_count,
        "items": items,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def schedule_show(
    body: ScheduleShowRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    seller = await db.get(SellerProfile, seller_id)
    if seller is None:
        raise HTTPException(status_code=403, detail="Seller account required")
    if body.starts_at is not None and body.starts_at.tzinfo is None:
        raise HTTPException(status_code=422, detail="starts_at must include a timezone")

    show = Show(
        seller_id=seller_id,
        title=body.title,
        description=body.description,
        currency=body.currency.upper(),
        starts_at=body.starts_at,
        status=ShowStatus.SCHEDULED,
    )
    db.add(show)
    await db.flush()
    items = [
        AuctionItem(
            show_id=show.id,
            title=item.title,
            description=item.description,
            image_url=item.image_url,
            starting_price=item.starting_price,
            min_increment=item.min_increment,
            weight=item.weight,
            queue_position=position,
            status=AuctionItemStatus.DRAFT,
        )
        for position, item in enumerate(body.items)
    ]
    db.add_all(items)
    await db.commit()
    return {
        "show_id": str(show.id),
        "title": show.title,
        "status": show.status.value,
        "item_count": len(items),
        # Titles let the feed match a show to every category its
        # items belong to (e.g. demo collectibles + Nike sneakers).
        "item_titles": [item.title for item in items],
    }


async def _highest_db_bid(db: AsyncSession, item_id):
    """(amount, bidder_id) of the highest persisted bid, or None."""
    row = (
        await db.execute(
            select(Bid.amount, Bid.bidder_id)
            .where(Bid.item_id == item_id)
            .order_by(Bid.amount.desc(), Bid.created_at.desc())
            .limit(1)
        )
    ).first()
    return (row[0], row[1]) if row else None


async def _snapshot_for_ended_item(db, show, item, state) -> dict:
    """Capture winner/amount for an ended item from Redis + DB bids.

    ``state`` is only consulted when it describes this item; after the
    seller moves on it describes the next item and must be ignored.
    """
    state = state or {}
    state_matches = str(state.get("pinned_item_id") or "") == str(item.id)
    winner_id = None
    amount_cents = None
    if state_matches:
        winner_id = state.get("winner_id") or state.get("highest_bidder_id")
        price_cents = (
            state.get("final_price_cents")
            or state.get("frozen_price_cents")
            or state.get("current_price_cents")
        )
        if winner_id and price_cents:
            amount_cents = int(price_cents)
    highest = await _highest_db_bid(db, item.id)
    if highest is not None:
        db_amount, db_bidder = highest
        db_cents = int((db_amount * 100).to_integral_value())
        if not winner_id or amount_cents is None or db_cents > amount_cents:
            winner_id, amount_cents = str(db_bidder), db_cents
    if not winner_id:
        amount_cents = amount_cents or int(
            (item.starting_price * 100).to_integral_value()
        )
    return make_snapshot(
        show_id=show.id,
        item_id=item.id,
        winner_id=winner_id,
        amount_cents=amount_cents,
        pinned_item=item.title,
        pinned_item_image_url=item.image_url,
        end_time_ms=state.get("end_time_ms") if state_matches else None,
    )


async def _finalize_active_items(request, db, show) -> list[dict]:
    """Finalize ACTIVE-but-ended items so the next item can start.

    Returns settlement snapshots to enqueue after the caller commits.
    Raises 409 if an item is genuinely still live, and 503 if Redis
    cannot be checked (never pin over a possibly-live auction).
    A sold item whose settlement is pending/failed is SOLD, not
    ACTIVE, so it never reaches here and never blocks the next item.
    """
    active_items = list(
        (
            await db.scalars(
                select(AuctionItem)
                .where(
                    AuctionItem.show_id == show.id,
                    AuctionItem.status == AuctionItemStatus.ACTIVE,
                )
                .order_by(AuctionItem.queue_position, AuctionItem.created_at)
            )
        ).all()
    )
    if not active_items:
        return []
    engine = request.app.state.auction_engine
    try:
        state = await engine.get_state(str(show.id))
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=(
                "Unable to verify whether the current auction has "
                "ended; check Redis and try again"
            ),
        ) from exc
    state = state or {}
    pinned_id = state.get("pinned_item_id")
    if pinned_id and not state.get("is_ended"):
        # Something is genuinely live in Redis — this item or, if the
        # DB drifted, another one. Either way do not pin over it.
        raise HTTPException(
            status_code=409, detail="An auction item is already active"
        )
    snapshots = []
    for active in active_items:
        snapshot = await _snapshot_for_ended_item(db, show, active, state)
        active.status = (
            AuctionItemStatus.SOLD
            if snapshot["winner_id"]
            else AuctionItemStatus.UNSOLD
        )
        snapshots.append(snapshot)
    return snapshots


async def _enqueue_snapshots(request, show, snapshots) -> list[dict]:
    """Record + enqueue settlement for finalized items (best-effort).

    Enqueue failure does not block the seller: the item is SOLD with
    settlement pending visible and Retry settlement re-enqueues the
    same snapshot from the payload truth.
    """
    results = []
    for snapshot in snapshots:
        status = "pending" if snapshot["winner_id"] else "unsold"
        await record_settlement_state(
            _redis_client(request),
            snapshot["item_id"],
            status,
            show_id=show.id,
            winner_id=snapshot["winner_id"],
            amount_cents=snapshot["amount_cents"],
        )
        enqueued = False
        task_id = None
        if snapshot["winner_id"]:
            try:
                task_id = _enqueue_settlement(show.id, snapshot)
                enqueued = True
            except Exception:
                logger.exception(
                    "Failed to enqueue settlement for item %s",
                    snapshot["item_id"],
                )
        results.append(
            {
                "item_id": snapshot["item_id"],
                "settlement_status": status,
                "settlement_enqueued": enqueued,
                "settlement_task_id": task_id,
            }
        )
    return results


@router.post("/{show_id}/start-next")
async def start_next_auction_item(
    show_id: str,
    body: StartNextRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    if show.status not in (ShowStatus.SCHEDULED, ShowStatus.LIVE):
        raise HTTPException(status_code=409, detail="Show is not available for auctions")

    if body.item_id is not None:
        # Seller selected a specific item card in the gallery.
        item = await db.scalar(
            select(AuctionItem).where(
                AuctionItem.id == body.item_id,
                AuctionItem.show_id == show.id,
            )
        )
        if item is None:
            raise HTTPException(
                status_code=404, detail="Auction item not found for this show"
            )
        if item.status != AuctionItemStatus.DRAFT:
            raise HTTPException(
                status_code=409,
                detail=f"Auction item is {item.status.value}, not draft",
            )
    else:
        item = await db.scalar(
            select(AuctionItem)
            .where(
                AuctionItem.show_id == show.id,
                AuctionItem.status == AuctionItemStatus.DRAFT,
            )
            .order_by(
                AuctionItem.queue_position,
                AuctionItem.created_at,
                AuctionItem.id,
            )
            .limit(1)
        )
        if item is None:
            raise HTTPException(status_code=404, detail="No queued auction items")

    # Previous item ended but settlement is pending/failed (or Celery
    # never ran): finalize it to SOLD/UNSOLD with a settlement
    # snapshot and start this item now. Only a genuinely live auction
    # blocks (409), and unverifiable Redis state blocks safely (503).
    previous_snapshots = await _finalize_active_items(request, db, show)
    # Go-live moment = first pin of a scheduled show. Later pins in
    # the same live show must not re-notify followers.
    going_live = show.status == ShowStatus.SCHEDULED
    item.status = AuctionItemStatus.ACTIVE
    show.status = ShowStatus.LIVE
    await db.flush()

    engine = request.app.state.auction_engine
    try:
        # Configure Redis before committing: if it fails, roll the DB back
        # so the item is not stuck ACTIVE with no live auction behind it.
        # pinned_item_id is what Celery settlement settles on expiry; the
        # Redis auction key remains the show ID clients subscribe to.
        await engine.configure_auction(
            auction_id=str(show.id),
            status="LIVE",
            seller_id=str(seller_id),
            current_price=item.starting_price,
            min_increment=item.min_increment,
            duration_ms=body.duration_ms,
            pinned_item=item.title,
            pinned_item_id=str(item.id),
            pinned_item_image_url=item.image_url,
            show_id=str(show.id),
        )
        state = await engine.get_state(str(show.id))
    except Exception as exc:
        await db.rollback()
        raise HTTPException(status_code=503, detail="Unable to initialize the live auction") from exc
    await db.commit()

    if going_live:
        # Fire-and-forget: followers + seller confirmation by
        # email/SMS per prefs. Never blocks or fails the go-live;
        # unconfigured providers are logged as skipped.
        enqueue_live_notifications(show.id)

    # Previous settlements run in the background from their snapshots;
    # they cannot touch this new auction's Redis state.
    previous_settlements = await _enqueue_snapshots(
        request, show, previous_snapshots
    )

    try:
        await request.app.state.redis.publish(
            engine._channel(str(show.id)),
            json.dumps(
                {
                    "type": "ITEM_PINNED",
                    "status": "LIVE",
                    "is_ended": False,
                    "show_id": str(show.id),
                    "item_id": str(item.id),
                    "pinned_item": item.title,
                    "pinned_item_id": str(item.id),
                    "pinned_item_image_url": item.image_url,
                    "image_url": item.image_url,
                    "current_price_cents": engine.decimal_to_cents(item.starting_price),
                    "min_increment_cents": engine.decimal_to_cents(item.min_increment),
                    "next_minimum_bid_cents": (
                        state["next_minimum_bid_cents"] if state else None
                    ),
                    "end_time_ms": state["end_time_ms"] if state else None,
                },
                separators=(",", ":"),
            ),
        )
    except Exception:
        # The auction is live and committed; clients can fetch its state.
        # A failed pin notification must not fail the request.
        pass

    return {
        "show_id": str(show.id),
        "item_id": str(item.id),
        "title": item.title,
        "description": item.description,
        "image_url": item.image_url,
        "starting_price": str(item.starting_price),
        "min_increment": str(item.min_increment),
        "weight": str(item.weight),
        "auction": state,
        "previous_settlements": previous_settlements,
    }


async def select_giveaway_viewer(redis, show_id: str, seller_id: uuid.UUID, db: AsyncSession) -> uuid.UUID:
    candidates: set[uuid.UUID] = set()
    for candidate in await redis.smembers(f"show:{show_id}:presence"):
        try:
            candidate_id = uuid.UUID(str(candidate))
        except ValueError:
            continue
        if candidate_id != seller_id:
            candidates.add(candidate_id)

    if not candidates:
        raise HTTPException(status_code=409, detail="No active viewers are available")

    active_users = list(
        (
            await db.scalars(
                select(User.id).where(
                    User.id.in_(candidates),
                    User.is_active.is_(True),
                )
            )
        ).all()
    )
    if not active_users:
        raise HTTPException(status_code=409, detail="No active viewers are available")
    return secrets.choice(active_users)


@router.post("/{show_id}/giveaway", status_code=status.HTTP_201_CREATED)
async def run_giveaway(
    show_id: str,
    body: GiveawayRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    if show.status != ShowStatus.LIVE:
        raise HTTPException(status_code=409, detail="Giveaways are available during a live show")

    winner_id = await select_giveaway_viewer(request.app.state.redis, str(show.id), seller_id, db)
    item = AuctionItem(
        show_id=show.id,
        title=body.title,
        starting_price=Decimal("0.00"),
        min_increment=Decimal("0.01"),
        weight=body.weight,
        status=AuctionItemStatus.SOLD,
    )
    db.add(item)
    await db.flush()
    order = await db.scalar(
        select(Order)
        .where(Order.buyer_id == winner_id, Order.show_id == show.id)
        .with_for_update()
    )
    if order is None:
        order = Order(
            buyer_id=winner_id,
            show_id=show.id,
            status=OrderStatus.PAID,
            total_amount=Decimal("0.00"),
            currency=show.currency,
        )
        db.add(order)
        await db.flush()
    db.add(OrderItem(order_id=order.id, auction_item_id=item.id, unit_price=Decimal("0.00")))
    await db.commit()
    await request.app.state.redis.publish(
        f"auction:{show.id}:updates",
        json.dumps(
            {
                "type": "GIVEAWAY",
                "show_id": str(show.id),
                "winner_id": str(winner_id),
                "item_id": str(item.id),
                "title": item.title,
            },
            separators=(",", ":"),
        ),
    )

    return {
        "show_id": str(show.id),
        "winner_id": str(winner_id),
        "item_id": str(item.id),
        "title": item.title,
        "unit_price": "0.00",
        "weight": str(item.weight),
        "order_id": str(order.id),
    }


async def _end_show(db: AsyncSession, request: Request, show: Show) -> dict:
    """End a show (owner seller or admin): expire auction, snapshot
    settlement, broadcast SHOW_ENDED. Shared by seller + admin routes."""
    if show.status == ShowStatus.CANCELLED:
        raise HTTPException(status_code=409, detail="Cancelled shows cannot be ended")
    engine = request.app.state.auction_engine
    # Capture the live auction's winner/amount before expiring it, so
    # settlement gets an explicit snapshot instead of re-reading Redis.
    try:
        pre_state = await engine.get_state(str(show.id))
    except Exception:
        pre_state = None
    show.status = ShowStatus.ENDED
    show.ended_at = datetime.now(timezone.utc)
    await db.flush()
    try:
        # Expire the Redis auction so bidding stops immediately.
        auction_expired = await engine.expire_auction(str(show.id))
    except Exception as exc:
        await db.rollback()
        raise HTTPException(
            status_code=503, detail="Unable to stop the live auction"
        ) from exc
    # The ended item is SOLD/UNSOLD right away; payment settlement
    # (pending) is tracked separately and cannot resurrect it as LIVE.
    snapshots = []
    active_items = list(
        (
            await db.scalars(
                select(AuctionItem).where(
                    AuctionItem.show_id == show.id,
                    AuctionItem.status == AuctionItemStatus.ACTIVE,
                )
            )
        ).all()
    )
    for active in active_items:
        snapshot = await _snapshot_for_ended_item(db, show, active, pre_state)
        active.status = (
            AuctionItemStatus.SOLD
            if snapshot["winner_id"]
            else AuctionItemStatus.UNSOLD
        )
        snapshots.append(snapshot)
    await db.commit()
    # Actively trigger settlement now instead of relying solely on the
    # every-second Beat dispatcher (which silently does nothing if Beat
    # is not running). Best-effort and idempotent; Retry settlement
    # re-enqueues the same snapshot if this fails.
    settlements = await _enqueue_snapshots(request, show, snapshots)
    settlement_enqueued = any(
        entry["settlement_enqueued"] for entry in settlements
    )
    settlement_task_id = next(
        (
            entry["settlement_task_id"]
            for entry in settlements
            if entry["settlement_task_id"]
        ),
        None,
    )
    # Tell every connected live room the SHOW ended, even when ending
    # between items (no live auction to expire, so expire_auction
    # published nothing): buyers must flip to ENDED promptly instead
    # of sitting in a room that still looks live/waiting. Best-effort.
    try:
        redis = _redis_client(request)
        if redis is not None:
            await redis.publish(
                engine._channel(str(show.id)),
                json.dumps(
                    {
                        "type": "SHOW_ENDED",
                        "show_id": str(show.id),
                        "status": "ended",
                        "is_ended": True,
                    },
                    separators=(",", ":"),
                ),
            )
    except Exception:
        logger.exception("Failed to publish SHOW_ENDED for %s", show.id)
    if auction_expired and not snapshots:
        try:
            settlement_task_id = _enqueue_settlement(show.id)
            settlement_enqueued = True
        except Exception:
            logger.exception(
                "Failed to enqueue settlement for ended show %s", show.id
            )
    return {
        "show_id": str(show.id),
        "status": show.status.value,
        "auction_expired": auction_expired,
        "settlement_enqueued": settlement_enqueued,
        "settlement_task_id": settlement_task_id,
        "settlements": settlements,
    }



@router.post("/{show_id}/end")
async def end_show(
    show_id: str,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    return await _end_show(db, request, show)


@router.post("/{show_id}/retry-settlement")
async def retry_settlement(
    show_id: str,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Seller-triggered settlement retry for ended items.

    Enqueues one snapshot task per pending/failed item, so it works
    after the seller already pinned (or sold) later items: each task
    settles its own item without reading the current auction hash.
    Settlement is idempotent, so retrying cannot double-charge or
    double-create an order.
    """
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id)
    show_with_items = await _get_show_by_id_or_slug(db, str(show.id))
    auction_state = await _auction_state(request, show.id)
    payloads = await _item_payloads(
        show_with_items,
        db,
        auction_state,
        await _settlement_states_for(request, show_with_items.items),
    )
    pending = [
        item
        for item in payloads
        if item["settlement_status"] in ("pending", "failed")
        or (
            item["status"] == AuctionItemStatus.ACTIVE.value
            and item["is_auction_ended"]
        )
    ]
    if not pending:
        live = [
            item
            for item in payloads
            if item["status"] == AuctionItemStatus.ACTIVE.value
        ]
        if live:
            raise HTTPException(
                status_code=409,
                detail="Auction is still live; settlement runs when it ends",
            )
        raise HTTPException(
            status_code=409, detail="No pending settlement for this show"
        )
    items_by_id = {str(item.id): item for item in show_with_items.items}
    enqueued = []
    failures = []
    for item in pending:
        amount = item["final_price"] or item["highest_bid"]
        snapshot = make_snapshot(
            show_id=show.id,
            item_id=item["item_id"],
            winner_id=item["winner_id"],
            amount_cents=(
                int((Decimal(amount) * 100).to_integral_value())
                if amount
                else None
            ),
            pinned_item=item["title"],
            pinned_item_image_url=item["image_url"],
            end_time_ms=item["auction_end_time_ms"],
        )
        # A legacy ACTIVE-but-ended item becomes SOLD now too, so it
        # cannot block the next pin while this retry runs.
        db_item = items_by_id.get(item["item_id"])
        if db_item is not None and db_item.status == AuctionItemStatus.ACTIVE:
            db_item.status = (
                AuctionItemStatus.SOLD
                if snapshot["winner_id"]
                else AuctionItemStatus.UNSOLD
            )
        await record_settlement_state(
            _redis_client(request),
            item["item_id"],
            "pending",
            show_id=show.id,
            winner_id=item["winner_id"],
            winner_name=item["winner_name"],
            amount_cents=snapshot["amount_cents"],
        )
        try:
            task_id = _enqueue_settlement(show.id, snapshot)
        except Exception:
            logger.exception(
                "Failed to enqueue settlement retry for item %s",
                item["item_id"],
            )
            failures.append(item["item_id"])
            continue
        enqueued.append(
            {
                "item_id": item["item_id"],
                "title": item["title"],
                "winner_name": item["winner_name"],
                "amount": amount,
                "settlement_status": item["settlement_status"],
                "settlement_task_id": task_id,
            }
        )
    await db.commit()
    if not enqueued:
        raise HTTPException(
            status_code=503,
            detail="Unable to enqueue settlement; is Redis/Celery running?",
        )
    return {
        "show_id": str(show.id),
        "settlement_enqueued": True,
        "settlement_task_id": enqueued[0]["settlement_task_id"],
        "settlement_task_ids": [
            entry["settlement_task_id"] for entry in enqueued
        ],
        "enqueue_failures": failures,
        "pending_items": enqueued,
    }


@router.get("/{show_id}/orders")
async def get_show_orders(
    show_id: str,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
    request: Request = None,
) -> dict:
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id)
    # The owning seller may read orders/pending settlements at any show
    # stage (previously: ended shows and PAID orders only, so a sold
    # item whose settlement was pending/failed left this page empty
    # with no buyer name anywhere). Shipping labels still require an
    # ended show and a paid order.
    orders = list(
        (
            await db.scalars(
                select(Order)
                .where(Order.show_id == show.id)
                .options(
                    selectinload(Order.buyer),
                    selectinload(Order.items).selectinload(OrderItem.auction_item),
                )
                .order_by(Order.created_at, Order.id)
            )
        ).all()
    )
    ordered_item_ids = {
        item.auction_item_id for order in orders for item in order.items
    }
    show_with_items = await _get_show_by_id_or_slug(db, str(show.id))
    auction_state = await _auction_state(request, show.id)
    payloads = await _item_payloads(
        show_with_items,
        db,
        auction_state,
        await _settlement_states_for(request, show_with_items.items),
    )
    pending_settlements = [
        {
            "item_id": item["item_id"],
            "title": item["title"],
            "image_url": item["image_url"],
            "buyer_name": item["winner_name"],
            "buyer_id": item["winner_id"],
            "amount": item["final_price"] or item["highest_bid"],
            "currency": show.currency,
            "settlement_status": item["settlement_status"],
            "retryable": True,
        }
        for item in payloads
        if item["settlement_status"] in ("pending", "failed")
        and uuid.UUID(item["item_id"]) not in ordered_item_ids
    ]
    return {
        "show_id": str(show.id),
        "show_status": show.status.value,
        "orders": [
            {
                "order_id": str(order.id),
                "buyer_name": safe_winner_name(
                    order.buyer.display_name, order.buyer.email
                ),
                "buyer_email": order.buyer.email,
                "status": order.status.value,
                "status_label": order.status.value.replace("_", " ").title(),
                "total_amount": str(order.total_amount),
                "currency": order.currency,
                "combined_weight": str(
                    sum((item.auction_item.weight for item in order.items), Decimal("0.000"))
                ),
                "items": [
                    {
                        "item_id": str(item.auction_item.id),
                        "title": item.auction_item.title,
                        "image_url": item.auction_item.image_url,
                        "unit_price": str(item.unit_price),
                        "weight": str(item.auction_item.weight),
                    }
                    for item in order.items
                ],
                "tracking_id": order.shipping_tracking_id,
            }
            for order in orders
        ],
        "pending_settlements": pending_settlements,
    }


@router.post("/{show_id}/orders/{order_id}/label")
async def generate_shipping_label(
    show_id: str,
    order_id: str,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id)
    if show.status != ShowStatus.ENDED:
        raise HTTPException(status_code=409, detail="Shipping labels are available after the show ends")
    try:
        order_uuid = uuid.UUID(order_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Order not found") from exc
    order = await db.scalar(
        select(Order)
        .where(Order.id == order_uuid, Order.show_id == show.id)
        .with_for_update()
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status != OrderStatus.PAID:
        raise HTTPException(status_code=409, detail="Only paid orders can be shipped")
    if order.shipping_tracking_id is None:
        order.shipping_tracking_id = f"SHIPPO-{uuid.uuid4().hex[:20].upper()}"
        await db.commit()
    return {
        "order_id": str(order.id),
        "carrier": "mock-shippo",
        "tracking_id": order.shipping_tracking_id,
    }


async def release_escrow_for_tracking_id(
    db: AsyncSession, tracking_id: str
) -> tuple[Order | None, int]:
    order = await db.scalar(
        select(Order).where(Order.shipping_tracking_id == tracking_id).with_for_update()
    )
    if order is None:
        return None, 0
    result = await db.execute(
        update(EscrowLedger)
        .where(
            EscrowLedger.order_id == order.id,
            EscrowLedger.status == EscrowStatus.HELD,
        )
        .values(status=EscrowStatus.RELEASED)
    )
    await db.commit()
    return order, result.rowcount or 0


@shipping_router.post("/shipping")
async def shipping_webhook(
    body: ShippingWebhookRequest,
    x_shipping_webhook_secret: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict:
    configured_secret = os.getenv("SHIPPING_WEBHOOK_SECRET")
    if not configured_secret:
        raise HTTPException(status_code=503, detail="Shipping webhook is not configured")
    if x_shipping_webhook_secret is None or not hmac.compare_digest(
        x_shipping_webhook_secret, configured_secret
    ):
        raise HTTPException(status_code=401, detail="Invalid shipping webhook signature")

    order, released_count = await release_escrow_for_tracking_id(db, body.tracking_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Tracking ID not found")
    return {
        "order_id": str(order.id),
        "tracking_id": body.tracking_id,
        "status": body.status,
        "released_entries": released_count,
    }


@router.post("/{show_id}/token")
async def get_show_token(
    show_id: str,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    show = await _get_show_by_id_or_slug(db, show_id)

    user_id = str(user["sub"])
    is_host = str(show.seller_id) == user_id
    # JWTs carry only the subject, so the participant name comes from
    # the user row (never the raw email).
    display_name = str(user.get("name") or user.get("display_name") or "")
    if not display_name:
        try:
            account = await db.get(User, uuid.UUID(user_id))
        except (ValueError, TypeError):
            account = None
        display_name = (
            safe_winner_name(account.display_name, account.email)
            if account is not None
            else "ShopOn viewer"
        )
    # Always room by the resolved show UUID: a seller joining via the
    # "demo-show" slug and a buyer joining via the UUID must land in
    # the same LiveKit room, or the buyer never sees the seller video.
    room = str(show.id)

    try:
        token = create_room_token(
            show_id=room,
            user_id=user_id,
            display_name=display_name,
            is_host=is_host,
        )
        server_url = livekit_server_url()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    return {
        "server_url": server_url,
        "token": token,
        "room": room,
        "role": "host" if is_host else "viewer",
        "can_publish": is_host,
        "can_subscribe": True,
        "diagnostics": livekit_token_diagnostics(
            user_id=user_id, show_id=room, is_host=is_host
        ),
    }

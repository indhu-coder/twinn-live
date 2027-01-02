import base64
import binascii
import json
import hmac
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import case, func, select, update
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
from app.listing_suggest import (
    SAMPLE_CATEGORIES,
    call_gemini_vision,
    category_key,
    normalize_category,
)
from app.listing_import import import_from_url
from app.avatar_host import (
    AVATAR_ANSWER_COOLDOWN_SECONDS,
    VOICE_LANGS,
    AnamError,
    _price_label,
    anam_api_key,
    anam_create_avatar,
    anam_list_avatars,
    anam_list_voices,
    anam_session_token,
    avatar_provider_status,
    claim_anam_slot,
    clean_anam_config,
    clean_spoken_script,
    avatar_cooldown_key,
    broadcast_avatar_answer,
    build_present_event,
    clear_and_broadcast_stop,
    generate_avatar_answer,
    generate_avatar_script,
    question_eligibility,
    read_last_answer,
    read_present_state,
    release_anam_slot,
    store_and_broadcast_present,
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
    EscrowEntryType,
    EscrowLedger,
    EscrowStatus,
    ListingType,
    Order,
    OrderItem,
    OrderStatus,
    PaymentCapture,
    PaymentMethod,
    SellerCategory,
    SellerFollow,
    SellerProfile,
    ShippingPaidBy,
    ShippingStatus,
    Show,
    ShowStatus,
    User,
)
from app.payments import (
    PaymentGateway,
    PaymentGatewayConfigurationError,
    PaymentGatewayError,
)
from app.settlement import calculate_commission


logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/shows")
shipping_router = APIRouter(prefix="/api/webhooks")
# Seller-scoped settings live outside /api/shows so "seller" can
# never be parsed as a show id.
seller_router = APIRouter(prefix="/api/seller")
DEMO_SHOW_SLUG = "demo-show"
DEMO_SHOW_TITLE = "Friday Collectibles Drop"


async def get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


def _clean_money(value):
    """Accept prices as sellers type them: ₹13,995 / Rs. 499 / 13,995."""
    if isinstance(value, str):
        cleaned = (
            value.strip()
            .replace("₹", "")
            .replace(",", "")
            .replace(" ", "")
        )
        if cleaned.lower().startswith("rs."):
            cleaned = cleaned[3:]
        elif cleaned.lower().startswith("rs"):
            cleaned = cleaned[2:]
        return cleaned or value
    return value


_YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def parse_youtube_video_id(value) -> str | None:
    """Video ID from watch/youtu.be/shorts/live/embed links, else None."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if _YOUTUBE_ID_RE.match(text):
        return text
    try:
        parsed = urlparse(text if "://" in text else f"https://{text}")
    except ValueError:
        return None
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    parts = [part for part in parsed.path.split("/") if part]
    candidate = None
    if host == "youtu.be" and parts:
        candidate = parts[0]
    elif host in ("youtube.com", "youtube-nocookie.com", "music.youtube.com"):
        if parts and parts[0] == "watch":
            candidate = parse_qs(parsed.query).get("v", [None])[0]
        elif len(parts) >= 2 and parts[0] in ("shorts", "live", "embed", "v"):
            candidate = parts[1]
    return candidate if candidate and _YOUTUBE_ID_RE.match(candidate) else None


def _clean_youtube_url(value):
    """Canonical watch URL, None when empty; plain error when invalid."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    video_id = parse_youtube_video_id(value)
    if not video_id:
        raise ValueError(
            "YouTube video link is not valid — paste a youtube.com/watch, "
            "youtu.be, shorts or live link"
        )
    return f"https://www.youtube.com/watch?v={video_id}"


def _clean_image_url(value):
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("image_url must be a string URL")
    value = value.strip()
    if not value:
        return None
    if not (value.startswith("https://") or value.startswith("http://") or value.startswith("/uploads/listings/")):
        raise ValueError("image_url must start with http://, https:// or /uploads/listings/")
    return value


# Whatnot-style condition vocabulary; stored as a plain string.
ListingCondition = Literal[
    "new", "like_new", "very_good", "good", "fair", "poor"
]
ShippingPaidByLiteral = Literal["buyer", "seller", "free"]


class AuctionItemInput(BaseModel):
    """One show listing: auction, Buy It Now, or giveaway.

    starting_price is the auction start price or the Buy It Now
    price; giveaways are always 0. Shipping fields left as None
    inherit the seller's shipping settings at creation time.
    """

    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    image_url: str | None = Field(default=None, max_length=2048)
    image_urls: list[str] = Field(default_factory=list, max_length=8)
    youtube_url: str | None = Field(default=None, max_length=500)
    starting_price: Decimal = Field(default=Decimal("0.00"), ge=0)
    min_increment: Decimal = Field(default=Decimal("1.00"), gt=0)
    weight: Decimal = Field(default=Decimal("0.000"), ge=0)
    listing_type: Literal["auction", "buy_now", "giveaway"] = "auction"
    quantity: int = Field(default=1, ge=1, le=10_000)
    condition: ListingCondition | None = None
    category: str | None = Field(default=None, max_length=80)
    shipping_profile_name: str | None = Field(default=None, max_length=80)
    weight_grams: int | None = Field(default=None, ge=0, le=1_000_000)
    shipping_cost_cents: int | None = Field(default=None, ge=0)
    shipping_paid_by: ShippingPaidByLiteral | None = None
    giveaway_followers_only: bool = False
    giveaway_duration_seconds: int = Field(default=60, ge=10, le=600)
    giveaway_eligibility: Literal["everyone", "followers", "buyers"] = "everyone"
    sort_order: int | None = Field(default=None, ge=0)

    @field_validator("image_url", mode="before")
    @classmethod
    def _validate_image_url(cls, value):
        return _clean_image_url(value)

    @field_validator("image_urls", mode="before")
    @classmethod
    def _validate_image_urls(cls, value):
        if value is None:
            return value
        cleaned = [_clean_image_url(v) for v in value]
        return [v for v in cleaned if v][:8]

    @field_validator("starting_price", "min_increment", mode="before")
    @classmethod
    def _validate_money(cls, value):
        return _clean_money(value)

    @field_validator("condition", mode="before")
    @classmethod
    def _validate_condition(cls, value):
        return value or None

    @field_validator("youtube_url", mode="before")
    @classmethod
    def _validate_youtube_url(cls, value):
        return _clean_youtube_url(value)

    @model_validator(mode="after")
    def _validate_price_for_type(self):
        if self.listing_type in ("auction", "buy_now") and self.starting_price <= 0:
            raise ValueError(
                f"{self.listing_type} listings need a price above 0"
            )
        if self.listing_type == "giveaway":
            # A giveaway is free by definition; never charge for it.
            self.starting_price = Decimal("0.00")
        return self


# Creating a listing in an existing show takes the same shape as a
# listing inside ScheduleShowRequest.
ListingCreateRequest = AuctionItemInput


class ListingUpdateRequest(BaseModel):
    """Partial listing edit; only fields sent are changed."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    image_url: str | None = Field(default=None, max_length=2048)
    image_urls: list[str] = Field(default_factory=list, max_length=8)
    youtube_url: str | None = Field(default=None, max_length=500)
    starting_price: Decimal | None = Field(default=None, ge=0)
    min_increment: Decimal | None = Field(default=None, gt=0)
    weight: Decimal | None = Field(default=None, ge=0)
    listing_type: Literal["auction", "buy_now", "giveaway"] | None = None
    quantity: int | None = Field(default=None, ge=0, le=10_000)
    condition: ListingCondition | None = None
    category: str | None = Field(default=None, max_length=80)
    shipping_profile_name: str | None = Field(default=None, max_length=80)
    weight_grams: int | None = Field(default=None, ge=0, le=1_000_000)
    shipping_cost_cents: int | None = Field(default=None, ge=0)
    shipping_paid_by: ShippingPaidByLiteral | None = None
    giveaway_followers_only: bool | None = None
    giveaway_duration_seconds: int | None = Field(default=None, ge=10, le=600)
    giveaway_eligibility: Literal["everyone", "followers", "buyers"] | None = None
    sort_order: int | None = Field(default=None, ge=0)

    @field_validator("image_url", mode="before")
    @classmethod
    def _validate_image_url(cls, value):
        return _clean_image_url(value)

    @field_validator("image_urls", mode="before")
    @classmethod
    def _validate_image_urls(cls, value):
        if value is None:
            return value
        cleaned = [_clean_image_url(v) for v in value]
        return [v for v in cleaned if v][:8]

    @field_validator("starting_price", "min_increment", mode="before")
    @classmethod
    def _validate_money(cls, value):
        return _clean_money(value)

    @field_validator("condition", mode="before")
    @classmethod
    def _validate_condition(cls, value):
        return value or None

    @field_validator("youtube_url", mode="before")
    @classmethod
    def _validate_youtube_url(cls, value):
        return _clean_youtube_url(value)


class ListingReorderRequest(BaseModel):
    # Full queue order for the show (every listing exactly once).
    item_ids: list[uuid.UUID] = Field(min_length=1)


class ShippingSettingsUpdateRequest(BaseModel):
    """Partial seller shipping-settings edit."""

    shipping_profile_name: str | None = Field(
        default=None, min_length=1, max_length=80
    )
    shipping_weight_grams: int | None = Field(
        default=None, ge=0, le=1_000_000
    )
    shipping_cost_cents: int | None = Field(default=None, ge=0)
    shipping_paid_by: ShippingPaidByLiteral | None = None
    dispatch_days: int | None = Field(default=None, ge=0, le=60)
    carrier: str | None = Field(default=None, max_length=80)

    @field_validator("carrier", mode="before")
    @classmethod
    def _clean_carrier(cls, value):
        if isinstance(value, str):
            return value.strip() or None
        return value


class BuyNowRequest(BaseModel):
    quantity: int = Field(default=1, ge=1, le=100)
    # Client-generated key so a retried tap cannot double-buy.
    idempotency_key: str | None = Field(default=None, max_length=128)


class GiveawayRunRequest(BaseModel):
    # None = use the listing's giveaway_followers_only setting.
    followers_only: bool | None = None


class MarkShippedRequest(BaseModel):
    carrier: str | None = Field(default=None, max_length=80)
    tracking_id: str | None = Field(default=None, max_length=80)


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
    # Set to run the giveaway from a prepared giveaway listing
    # instead of creating an ad-hoc item from title/weight.
    item_id: uuid.UUID | None = None
    # None = listing setting (or everyone, for ad-hoc giveaways).
    followers_only: bool | None = None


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



async def _seller_profile_or_403(
    db: AsyncSession, seller_id: uuid.UUID
) -> SellerProfile:
    seller = await db.get(SellerProfile, seller_id)
    if seller is None:
        raise HTTPException(status_code=403, detail="Seller account required")
    return seller


def _shipping_settings_payload(seller: SellerProfile) -> dict:
    return {
        "seller_id": str(seller.user_id),
        "shipping_profile_name": seller.shipping_profile_name,
        "shipping_weight_grams": seller.shipping_weight_grams,
        "shipping_cost_cents": seller.shipping_cost_cents,
        "shipping_cost": str(
            (Decimal(seller.shipping_cost_cents) / 100).quantize(
                Decimal("0.01")
            )
        ),
        "shipping_paid_by": seller.shipping_paid_by,
        "dispatch_days": seller.dispatch_days,
        "carrier": seller.carrier,
    }


def _buyer_shipping_cents(item: AuctionItem) -> int:
    """Shipping charged to the buyer for one unit of this listing."""
    if item.shipping_paid_by == ShippingPaidBy.BUYER.value:
        return item.shipping_cost_cents
    return 0


def _item_image_urls(item: AuctionItem) -> list[str]:
    try:
        urls = json.loads(item.image_urls) if getattr(item, "image_urls", None) else []
    except (ValueError, TypeError):
        urls = []
    urls = [u for u in urls if isinstance(u, str) and u]
    if item.image_url and item.image_url not in urls:
        urls.insert(0, item.image_url)
    return urls[:8]

def _listing_fields(item: AuctionItem, currency: str | None = None) -> dict:
    """Seller-studio listing + buyer shipping display fields."""
    buyer_pays = _buyer_shipping_cents(item)
    if item.shipping_paid_by == ShippingPaidBy.FREE.value:
        label = "Free shipping"
    elif item.shipping_paid_by == ShippingPaidBy.SELLER.value:
        label = "Shipping paid by seller"
    elif buyer_pays:
        amount = (Decimal(buyer_pays) / 100).quantize(Decimal("0.01"))
        label = f"+{amount} {currency} shipping" if currency else f"+{amount} shipping"
    else:
        label = "Free shipping"
    return {
        "listing_type": item.listing_type,
        "quantity": item.quantity,
        "quantity_available": item.quantity,
        "is_available": bool(
            item.status == AuctionItemStatus.DRAFT and item.quantity > 0
        ),
        "condition": item.condition,
        "category": item.category,
        "price": str(item.starting_price),
        "buy_now_price": (
            str(item.starting_price)
            if item.listing_type == ListingType.BUY_NOW.value
            else None
        ),
        "giveaway_followers_only": bool(item.giveaway_followers_only),
        "giveaway_duration_seconds": int(getattr(item, "giveaway_duration_seconds", 60) or 60),
        "giveaway_eligibility": getattr(item, "giveaway_eligibility", "everyone") or "everyone",
        "image_urls": _item_image_urls(item),
        "youtube_url": getattr(item, "youtube_url", None),
        "youtube_video_id": parse_youtube_video_id(
            getattr(item, "youtube_url", None)
        ),
        "sort_order": item.sort_order,
        "weight": str(item.weight),
        "weight_grams": item.weight_grams,
        "shipping_profile_name": item.shipping_profile_name,
        "shipping_cost_cents": item.shipping_cost_cents,
        "shipping_cost": str(
            (Decimal(item.shipping_cost_cents) / 100).quantize(
                Decimal("0.01")
            )
        ),
        "shipping_paid_by": item.shipping_paid_by,
        "shipping": {
            "profile_name": item.shipping_profile_name,
            "weight_grams": item.weight_grams,
            "cost_cents": item.shipping_cost_cents,
            "cost": str(
                (Decimal(item.shipping_cost_cents) / 100).quantize(
                    Decimal("0.01")
                )
            ),
            "paid_by": item.shipping_paid_by,
            "buyer_pays_cents": buyer_pays,
            "buyer_pays": str(
                (Decimal(buyer_pays) / 100).quantize(Decimal("0.01"))
            ),
            "label": label,
        },
    }


def _listing_payload(
    item: AuctionItem, currency: str | None = None
) -> dict:
    return {
        "item_id": str(item.id),
        "show_id": str(item.show_id),
        "title": item.title,
        "description": item.description,
        "image_url": item.image_url,
        "starting_price": str(item.starting_price),
        "min_increment": str(item.min_increment),
        "status": item.status.value,
        "queue_position": item.queue_position,
        **_listing_fields(item, currency),
    }


def _resolve_shipping(
    *,
    paid_by: str,
    cost_cents: int,
    cost_was_explicit: bool,
) -> tuple[str, int]:
    """Free shipping has no cost; reject a contradictory edit."""
    if paid_by == ShippingPaidBy.FREE.value and cost_cents:
        if cost_was_explicit:
            raise HTTPException(
                status_code=422,
                detail=(
                    "shipping_cost_cents must be 0 when shipping "
                    "is free"
                ),
            )
        cost_cents = 0
    return paid_by, cost_cents


def _new_listing_item(
    show: Show,
    seller: SellerProfile,
    data: AuctionItemInput,
    position: int,
) -> AuctionItem:
    """Build a listing, inheriting seller shipping defaults."""
    if data.weight_grams is not None:
        weight_grams = data.weight_grams
    elif data.weight and data.weight > 0:
        weight_grams = int((data.weight * 1000).to_integral_value())
    else:
        weight_grams = seller.shipping_weight_grams
    paid_by, cost_cents = _resolve_shipping(
        paid_by=data.shipping_paid_by or seller.shipping_paid_by,
        cost_cents=(
            data.shipping_cost_cents
            if data.shipping_cost_cents is not None
            else seller.shipping_cost_cents
        ),
        cost_was_explicit=data.shipping_cost_cents is not None,
    )
    sort_order = data.sort_order if data.sort_order is not None else position
    return AuctionItem(
        show_id=show.id,
        title=data.title,
        description=data.description,
        image_url=(data.image_urls[0] if data.image_urls else data.image_url),
        image_urls=json.dumps(data.image_urls or ([data.image_url] if data.image_url else [])),
        youtube_url=data.youtube_url,
        starting_price=data.starting_price,
        min_increment=data.min_increment,
        weight=(Decimal(weight_grams) / 1000).quantize(Decimal("0.001")),
        queue_position=sort_order,
        sort_order=sort_order,
        listing_type=data.listing_type,
        quantity=data.quantity,
        condition=data.condition,
        category=normalize_category(data.category),
        shipping_profile_name=(
            data.shipping_profile_name or seller.shipping_profile_name
        ),
        weight_grams=weight_grams,
        shipping_cost_cents=cost_cents,
        shipping_paid_by=paid_by,
        giveaway_followers_only=data.giveaway_followers_only,
        giveaway_duration_seconds=data.giveaway_duration_seconds,
        giveaway_eligibility=("followers" if data.giveaway_followers_only else data.giveaway_eligibility),
        status=AuctionItemStatus.DRAFT,
    )


async def _show_item_or_404(
    db: AsyncSession, show: Show, item_id: str, *, lock: bool = False
) -> AuctionItem:
    try:
        item_uuid = uuid.UUID(str(item_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Listing not found") from exc
    query = select(AuctionItem).where(
        AuctionItem.id == item_uuid, AuctionItem.show_id == show.id
    )
    if lock:
        # populate_existing so a buyer queued behind another
        # purchase re-reads the decremented quantity, not a stale
        # identity-map copy.
        query = query.with_for_update().execution_options(
            populate_existing=True
        )
    item = await db.scalar(query)
    if item is None:
        raise HTTPException(status_code=404, detail="Listing not found")
    return item


async def _bundle_order(
    db: AsyncSession, *, buyer_id: uuid.UUID, show: Show
) -> Order:
    """The buyer's one bundled order for this show, created paid."""
    order = await db.scalar(
        select(Order)
        .where(Order.buyer_id == buyer_id, Order.show_id == show.id)
        .with_for_update()
    )
    if order is None:
        order = Order(
            buyer_id=buyer_id,
            show_id=show.id,
            status=OrderStatus.PAID,
            total_amount=Decimal("0.00"),
            currency=show.currency,
            shipping_status=ShippingStatus.PENDING.value,
        )
        db.add(order)
        await db.flush()
    return order


def _snapshot_shipping_on_order(
    order: Order, item: AuctionItem, units: int
) -> int:
    """Accumulate the listing's shipping snapshot onto the order.

    Returns the snapshot cents added. The order-level paid_by
    keeps the first line's value when lines disagree; each order
    line carries its own exact snapshot.
    """
    cents = item.shipping_cost_cents * units
    order.shipping_cost_cents = (order.shipping_cost_cents or 0) + cents
    if order.shipping_paid_by is None:
        order.shipping_paid_by = item.shipping_paid_by
    return cents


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
        key=lambda item: (
            item.sort_order,
            item.queue_position,
            item.created_at,
            item.id,
        ),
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
                **_listing_fields(item, show.currency),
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
        key=lambda item: (
            item.sort_order,
            item.queue_position,
            item.created_at,
            item.id,
        ),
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
    # Cover product: live item, else next queued draft (between
    # items/upcoming must show the upcoming product, never a sold
    # one), else first item.
    cover_item = (
        live_item
        or next(
            (
                item
                for item in items
                if item.status == AuctionItemStatus.DRAFT and item.image_url
            ),
            None,
        )
        or next(
            (item for item in items if item.status == AuctionItemStatus.DRAFT),
            None,
        )
        or next((item for item in items if item.image_url), None)
        or (items[0] if items else None)
    )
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
        "categories": sorted(
            {item.category for item in items if item.category}
        ),
        "has_buy_now": any(
            item.listing_type == ListingType.BUY_NOW.value
            and item.quantity > 0
            for item in items
        ),
        "has_giveaway": any(
            item.listing_type == ListingType.GIVEAWAY.value
            and item.quantity > 0
            for item in items
        ),
        # Titles let the feed match a show to every category its
        # items belong to (e.g. demo collectibles + Nike sneakers).
        "item_titles": [item.title for item in items],
        "cover_image_url": cover_item.image_url if cover_item else None,
        "cover_item_title": cover_item.title if cover_item else None,
        "cover_item_status": cover_item.status.value if cover_item else None,
        # Product preview for vertical feed pages: buyer/seller see
        # products per show while scrolling, not just the poster.
        "products": [
            {
                "item_id": str(item.id),
                "title": item.title,
                "image_url": item.image_url,
                "starting_price": str(item.starting_price),
                "status": item.status.value,
                "listing_type": item.listing_type,
                "category": item.category,
            }
            for item in items[:24]
        ],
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
                "listing_type": live_item.listing_type,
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
        # Seller dispatch/carrier defaults; per-listing shipping
        # (profile, weight, cost, paid_by) rides on each item.
        "seller_shipping": (
            _shipping_settings_payload(show.seller)
            if show.seller is not None
            else None
        ),
        "items": items,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def schedule_show(
    body: ScheduleShowRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    seller = await _seller_profile_or_403(db, seller_id)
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
        _new_listing_item(show, seller, item, position)
        for position, item in enumerate(body.items)
    ]
    db.add_all(items)
    for item in items:
        if item.category:
            item.category = await _register_seller_category(
                db, seller_id, item.category
            )
    await db.commit()
    return {
        "show_id": str(show.id),
        "title": show.title,
        "status": show.status.value,
        "item_count": len(items),
        # Titles let the feed match a show to every category its
        # items belong to (e.g. demo collectibles + Nike sneakers).
        "item_titles": [item.title for item in items],
        "items": [
            _listing_payload(item, show.currency) for item in items
        ],
    }


@seller_router.get("/shipping-settings")
async def get_seller_shipping_settings(
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The seller's default shipping profile for new listings."""
    seller = await _seller_profile_or_403(db, _authenticated_user_id(user))
    return _shipping_settings_payload(seller)


@seller_router.patch("/shipping-settings")
async def update_seller_shipping_settings(
    body: ShippingSettingsUpdateRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller = await _seller_profile_or_403(db, _authenticated_user_id(user))
    fields = body.model_dump(exclude_unset=True)
    paid_by, cost_cents = _resolve_shipping(
        paid_by=fields.get("shipping_paid_by", seller.shipping_paid_by),
        cost_cents=fields.get(
            "shipping_cost_cents", seller.shipping_cost_cents
        ),
        cost_was_explicit="shipping_cost_cents" in fields
        and "shipping_paid_by" not in fields,
    )
    if "image_urls" in fields and fields["image_urls"] is not None:
        fields["image_url"] = fields["image_urls"][0] if fields["image_urls"] else None
        fields["image_urls"] = json.dumps(fields["image_urls"])
    if fields.get("giveaway_eligibility"):
        fields["giveaway_followers_only"] = fields["giveaway_eligibility"] == "followers"
    elif fields.get("giveaway_followers_only"):
        fields["giveaway_eligibility"] = "followers"
    for name, value in fields.items():
        setattr(seller, name, value)
    seller.shipping_paid_by = paid_by
    seller.shipping_cost_cents = cost_cents
    await db.commit()
    return _shipping_settings_payload(seller)


async def _ordered_show_items(db: AsyncSession, show: Show) -> list:
    return list(
        (
            await db.scalars(
                select(AuctionItem)
                .where(AuctionItem.show_id == show.id)
                .order_by(
                    AuctionItem.sort_order,
                    AuctionItem.queue_position,
                    AuctionItem.created_at,
                    AuctionItem.id,
                )
            )
        ).all()
    )


async def _register_seller_category(
    db: AsyncSession, seller_id: uuid.UUID, raw_name
) -> str | None:
    """Persist a seller's category (dedupe case-insensitively).

    Called when a seller creates a category explicitly and whenever
    a listing is saved with one, so AI-proposed or typed categories
    (Books, Toys...) reappear in future listings. Sample names are
    not stored — they are always offered as suggestions.
    """
    name = normalize_category(raw_name)
    if name is None:
        return None
    if name in SAMPLE_CATEGORIES:
        return name
    existing = await db.scalar(
        select(SellerCategory).where(
            SellerCategory.seller_id == seller_id,
            SellerCategory.name_key == category_key(name),
        )
    )
    if existing is None:
        db.add(
            SellerCategory(
                seller_id=seller_id, name=name, name_key=category_key(name)
            )
        )
        await db.flush()
        return name
    return existing.name


async def _seller_category_names(
    db: AsyncSession, seller_id: uuid.UUID
) -> list[str]:
    rows = (
        await db.scalars(
            select(SellerCategory)
            .where(SellerCategory.seller_id == seller_id)
            .order_by(SellerCategory.name)
        )
    ).all()
    return [row.name for row in rows]


class CategoryCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@seller_router.get("/categories")
async def list_seller_categories(
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Sample suggestions + this seller's own categories."""
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    custom = await _seller_category_names(db, seller_id)
    return {
        "sample_categories": SAMPLE_CATEGORIES,
        "custom_categories": custom,
        "categories": [*SAMPLE_CATEGORIES, *custom],
    }


@seller_router.post("/categories", status_code=status.HTTP_201_CREATED)
async def create_seller_category(
    body: CategoryCreateRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Create (or dedupe) one of the seller's own categories."""
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    name = normalize_category(body.name)
    if name is None:
        raise HTTPException(
            status_code=422,
            detail="Category must be 2-40 letters, e.g. Books or Toys",
        )
    saved = await _register_seller_category(db, seller_id, name)
    await db.commit()
    custom = await _seller_category_names(db, seller_id)
    return {
        "name": saved,
        "custom": saved not in SAMPLE_CATEGORIES,
        "sample_categories": SAMPLE_CATEGORIES,
        "custom_categories": custom,
        "categories": [*SAMPLE_CATEGORIES, *custom],
    }


LISTING_UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads" / "listings"
LISTING_MAX_BYTES = 5 * 1024 * 1024
_LISTING_TYPES = {
    "image/png": ("png", (b"\x89PNG\r\n\x1a\n",)),
    "image/jpeg": ("jpg", (b"\xff\xd8\xff",)),
    "image/gif": ("gif", (b"GIF87a", b"GIF89a")),
    "image/webp": ("webp", (b"RIFF",)),
}

class ListingImageUploadRequest(BaseModel):
    content_type: str = Field(max_length=80)
    data_base64: str = Field(min_length=1, max_length=8_000_000)

@router.post("/listing-image", status_code=status.HTTP_201_CREATED)
async def upload_listing_image(
    body: ListingImageUploadRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Seller-only listing photo upload (camera capture or file)."""
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    spec = _LISTING_TYPES.get(body.content_type.strip().lower())
    if spec is None:
        raise HTTPException(status_code=422, detail="Listing photo must be PNG, JPEG, GIF or WebP")
    extension, magics = spec
    raw = body.data_base64.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid image data") from exc
    if not data or len(data) > LISTING_MAX_BYTES:
        raise HTTPException(status_code=422, detail="Listing photo must be 5 MB or smaller")
    if not any(data.startswith(m) for m in magics) or (extension == "webp" and data[8:12] != b"WEBP"):
        raise HTTPException(status_code=422, detail="File contents do not match an image")
    LISTING_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{seller_id.hex}-{secrets.token_hex(8)}.{extension}"
    (LISTING_UPLOAD_DIR / filename).write_bytes(data)
    return {"image_url": f"/uploads/listings/{filename}"}

class ListingSuggestRequest(BaseModel):
    # Cover photo as uploaded path (normal capture flow) or inline
    # base64/data URL. Arbitrary remote URLs are never fetched.
    image_url: str | None = Field(default=None, max_length=2048)
    content_type: str | None = Field(default=None, max_length=80)
    data_base64: str | None = Field(default=None, max_length=8_000_000)


@router.post("/listing-suggest")
async def listing_suggest(
    body: ListingSuggestRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """AI-identify the cover photo (Gemini vision, backend key only).

    Returns a suggestion the seller can edit, or a clean
    {available: false, reason, message} — never fake template text.
    """
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    image_bytes: bytes | None = None
    content_type = (body.content_type or "").strip().lower()
    if body.data_base64:
        raw = body.data_base64.strip()
        if raw.startswith("data:") and "," in raw:
            header, raw = raw.split(",", 1)
            if not content_type:
                content_type = header[5:].split(";")[0].strip().lower()
        try:
            image_bytes = base64.b64decode(raw, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status_code=422, detail="Invalid image data") from exc
    elif body.image_url and body.image_url.startswith("/uploads/listings/"):
        filename = Path(body.image_url).name
        path = LISTING_UPLOAD_DIR / filename
        if path.is_file():
            image_bytes = path.read_bytes()
            content_type = content_type or {
                ".png": "image/png", ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg", ".gif": "image/gif",
                ".webp": "image/webp",
            }.get(path.suffix.lower(), "")
    if not image_bytes:
        raise HTTPException(
            status_code=422,
            detail="Add a product photo first, then ask for a suggestion",
        )
    if len(image_bytes) > LISTING_MAX_BYTES:
        raise HTTPException(status_code=422, detail="Listing photo must be 5 MB or smaller")
    spec = _LISTING_TYPES.get(content_type)
    if spec is None:
        raise HTTPException(status_code=422, detail="Listing photo must be PNG, JPEG, GIF or WebP")
    extension, magics = spec
    if not any(image_bytes.startswith(m) for m in magics) or (
        extension == "webp" and image_bytes[8:12] != b"WEBP"
    ):
        raise HTTPException(status_code=422, detail="File contents do not match an image")
    existing = await _seller_category_names(db, seller_id)
    return await call_gemini_vision(image_bytes, content_type, existing)


class ListingImportUrlRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)


@router.post("/listing-import-url")
async def listing_import_url(
    body: ListingImportUrlRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Import a listing from a product page / image URL (v1.0.15).

    Backend safely fetches the page (SSRF-guarded), extracts the
    main image + title/price metadata, and Gemini identifies the
    image. Returns editable suggestion + image_url + suggested
    page price, or clean {available: false, reason, message}.
    """
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    existing = await _seller_category_names(db, seller_id)
    return await import_from_url(body.url, existing)


class AvatarScriptRequest(BaseModel):
    show_id: str = Field(min_length=1, max_length=80)
    item_id: str | None = Field(default=None, max_length=80)
    voice_lang: str = Field(default="en-IN", max_length=10)


@router.get("/avatar-provider")
async def avatar_provider(
    user: dict = Depends(get_authenticated_user),
) -> dict:
    """Real avatar (Anam) status: setup-pending until the seller
    adds ANAM_API_KEY in Railway. No cartoon substitute."""
    return avatar_provider_status()


class AvatarConfigRequest(BaseModel):
    anam_avatar_id: str = Field(default="", max_length=64)
    anam_voice_id: str = Field(default="", max_length=64)
    anam_persona_id: str = Field(default="", max_length=64)
    avatar_name: str = Field(default="", max_length=50)
    avatar_image_url: str = Field(default="", max_length=1000)


def _saved_anam_config(seller_user) -> dict:
    if seller_user and seller_user.avatar_config:
        try:
            saved = json.loads(seller_user.avatar_config)
        except (ValueError, TypeError):
            saved = None
        if isinstance(saved, dict):
            return clean_anam_config(saved)
    return clean_anam_config(None)


@router.get("/avatar-config")
async def get_avatar_config(
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_user = await db.get(User, _authenticated_user_id(user))
    return {
        "saved": _saved_anam_config(seller_user),
        "provider": avatar_provider_status(),
    }


@router.post("/avatar-config")
async def save_avatar_config(
    body: AvatarConfigRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Save the seller's Anam avatar/voice/persona ids (JSON in
    the existing avatar_config column; no migration needed)."""
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    seller_user = await db.get(User, seller_id)
    if seller_user is None:
        raise HTTPException(status_code=404, detail="User not found")
    saved = clean_anam_config(body.model_dump())
    seller_user.avatar_config = json.dumps(saved)
    await db.commit()
    return {"saved": saved}


def _anam_http(exc: AnamError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail=exc.detail)


@router.get("/avatar/anam-avatars")
async def anam_avatars(
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Stock REAL avatars from Anam (seller picks one)."""
    await _seller_profile_or_403(db, _authenticated_user_id(user))
    try:
        return {"avatars": await anam_list_avatars()}
    except AnamError as exc:
        raise _anam_http(exc)


@router.get("/avatar/anam-voices")
async def anam_voices(
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _seller_profile_or_403(db, _authenticated_user_id(user))
    try:
        return {"voices": await anam_list_voices()}
    except AnamError as exc:
        raise _anam_http(exc)


class AnamCreateAvatarRequest(BaseModel):
    display_name: str = Field(min_length=3, max_length=50)
    image_base64: str = Field(min_length=100, max_length=7_000_000)
    mime: str = Field(default="image/jpeg", max_length=30)
    consent_own_photo: bool = False


@router.post("/avatar/anam-create")
async def anam_create(
    body: AnamCreateAvatarRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Create the seller's photoreal avatar from their own photo
    via Anam POST /v1/avatars; saves the returned avatar id."""
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    if not body.consent_own_photo:
        raise HTTPException(
            status_code=422,
            detail="Tick consent first: this is my photo / I have "
            "rights to use it.",
        )
    if body.mime not in ("image/jpeg", "image/png", "image/webp"):
        raise HTTPException(
            status_code=422, detail="Photo must be JPG, PNG or WebP."
        )
    raw = body.image_base64.split(",", 1)[-1]
    try:
        image_bytes = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(
            status_code=422, detail="That photo could not be read."
        )
    if len(image_bytes) > 4_500_000:
        raise HTTPException(
            status_code=422,
            detail="Photo is over Anam's 4.5 MB limit — use a "
            "smaller JPG/PNG/WebP.",
        )
    try:
        avatar = await anam_create_avatar(
            body.display_name.strip(), image_bytes, body.mime
        )
    except AnamError as exc:
        raise _anam_http(exc)
    seller_user = await db.get(User, seller_id)
    saved = _saved_anam_config(seller_user)
    saved.update({
        "anam_avatar_id": avatar["id"],
        "avatar_name": body.display_name.strip()[:50],
        "avatar_image_url": avatar.get("image_url") or "",
    })
    if seller_user is not None:
        seller_user.avatar_config = json.dumps(
            clean_anam_config(saved)
        )
        await db.commit()
    return {"avatar": avatar, "saved": clean_anam_config(saved)}


class AnamSessionRequest(BaseModel):
    show_id: str | None = Field(default=None, max_length=80)
    # preview = seller testing their own avatar;
    # view = a viewer watching the presenting avatar.
    purpose: str = Field(default="view", max_length=10)


@router.post("/avatar/anam-session")
async def anam_session(
    body: AnamSessionRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Mint a short-lived Anam session token server-side.

    ANAM_API_KEY never leaves the backend. A viewer token is only
    minted while the avatar is actually presenting in that show,
    and a Redis slot claim enforces the plan concurrency (Free:
    1 session at a time) so minutes are not burned in parallel.
    """
    user_id = str(_authenticated_user_id(user))
    redis = request.app.state.redis
    if body.purpose == "preview":
        seller_id = _authenticated_user_id(user)
        await _seller_profile_or_403(db, seller_id)
        seller_user = await db.get(User, seller_id)
        saved = _saved_anam_config(seller_user)
        scope = f"preview:{user_id}"
        name = saved["avatar_name"]
    else:
        if not body.show_id:
            raise HTTPException(
                status_code=422, detail="show_id is required."
            )
        present = await read_present_state(redis, body.show_id)
        if present is None:
            raise HTTPException(
                status_code=409,
                detail="The AI avatar is not presenting right now.",
            )
        saved = clean_anam_config({
            "anam_avatar_id": present.get("anam_avatar_id"),
            "anam_voice_id": present.get("anam_voice_id"),
            "anam_persona_id": present.get("anam_persona_id"),
            "avatar_name": present.get("avatar_name"),
            "avatar_image_url": present.get("avatar_image_url"),
        })
        scope = f"show:{body.show_id}"
        name = present.get("avatar_name") or ""
    slot = await claim_anam_slot(redis, scope, user_id)
    if slot is None:
        raise HTTPException(
            status_code=409,
            detail="The real avatar is already streaming to "
            "another viewer (Anam Free allows 1 session at a "
            "time). Captions continue here; try again in a "
            "moment.",
        )
    try:
        result = await anam_session_token(saved, name)
    except AnamError as exc:
        await release_anam_slot(redis, scope, user_id)
        raise _anam_http(exc)
    return {**result, "scope": scope}


class AnamReleaseRequest(BaseModel):
    scope: str = Field(min_length=1, max_length=120)


@router.post("/avatar/anam-session/release")
async def anam_session_release(
    body: AnamReleaseRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
) -> dict:
    """Free the concurrency slot when a viewer stops streaming."""
    user_id = str(_authenticated_user_id(user))
    scope = body.scope.strip()
    # Only own preview scope, or a show scope, may be released;
    # release_anam_slot only deletes slots held by this user.
    if not (scope.startswith("show:")
            or scope == f"preview:{user_id}"):
        raise HTTPException(status_code=422, detail="Bad scope.")
    await release_anam_slot(
        request.app.state.redis, scope, user_id
    )
    return {"released": True}


@router.post("/avatar-script")
async def avatar_script(
    body: AvatarScriptRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Spoken pitch for the AI Avatar host (v1.0.21).

    Gemini from the listing's own facts, or a labelled fact-based
    template when AI is unavailable. Editable before presenting.
    """
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    show = await _owned_show(db, body.show_id, seller_id)
    item = None
    if body.item_id:
        try:
            item_uuid = uuid.UUID(body.item_id)
        except ValueError:
            item_uuid = None
        if item_uuid is not None:
            item = await db.scalar(
                select(AuctionItem).where(
                    AuctionItem.id == item_uuid,
                    AuctionItem.show_id == show.id,
                )
            )
    if item is None:
        item = await db.scalar(
            select(AuctionItem)
            .where(AuctionItem.show_id == show.id)
            .order_by(AuctionItem.sort_order, AuctionItem.created_at)
        )
    if item is None:
        raise HTTPException(
            status_code=422,
            detail="Add a listing first, then generate the avatar script",
        )
    result = await generate_avatar_script(
        {
            "title": item.title,
            "description": item.description or "",
            "category": item.category or "",
            "price": str(item.starting_price),
            "currency": show.currency,
        },
        body.voice_lang if body.voice_lang in VOICE_LANGS else "en-IN",
    )
    return {**result, "item_id": str(item.id), "item_title": item.title}


class AvatarPresentRequest(BaseModel):
    script: str = Field(min_length=1, max_length=700)
    voice_lang: str = Field(default="en-IN", max_length=10)
    item_id: str | None = Field(default=None, max_length=80)
    avatar_name: str = Field(default="", max_length=50)


@router.post("/{show_id}/avatar-present")
async def avatar_present(
    show_id: str,
    body: AvatarPresentRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Broadcast REAL Anam avatar presenting; each viewer streams
    their own Anam session and speaks this script in sync."""
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    show = await _owned_show(db, show_id, seller_id)
    if show.status in (ShowStatus.ENDED, ShowStatus.CANCELLED):
        raise HTTPException(status_code=409, detail="This show has ended")
    if not anam_api_key():
        raise HTTPException(
            status_code=409,
            detail="Real avatar setup pending: add ANAM_API_KEY "
            "in Railway (backend only), then present again. "
            "No cartoon substitute is shown.",
        )
    seller_user = await db.get(User, seller_id)
    saved = _saved_anam_config(seller_user)
    item = None
    if body.item_id:
        try:
            item_uuid = uuid.UUID(body.item_id)
        except ValueError:
            item_uuid = None
        if item_uuid is not None:
            item = await db.scalar(
                select(AuctionItem).where(
                    AuctionItem.id == item_uuid,
                    AuctionItem.show_id == show.id,
                )
            )
    event = build_present_event(
        show_id=str(show.id),
        script=body.script,
        voice_lang=body.voice_lang,
        item_id=str(item.id) if item else None,
        seller_name=safe_winner_name(
            seller_user.display_name, seller_user.email
        ) if seller_user else "",
        avatar_name=body.avatar_name or saved["avatar_name"],
        anam_config=saved,
        title=item.title if item else "",
        price_label=_price_label(
            str(item.starting_price), show.currency
        ) if item else "",
    )
    if not event["script"]:
        raise HTTPException(
            status_code=422, detail="Generate or type the script first."
        )
    engine = request.app.state.auction_engine
    await store_and_broadcast_present(
        request.app.state.redis, engine._channel(str(show.id)), event
    )
    return {"presenting": True, **event}


class AvatarAnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    asker_name: str = Field(default="A buyer", max_length=80)
    voice_lang: str = Field(default="en-IN", max_length=10)
    item_id: str | None = Field(default=None, max_length=80)
    # Seller toggle state, re-checked server-side: toggle off means
    # the avatar never answers, even if a stale client asks.
    answers_enabled: bool = False


@router.post("/{show_id}/avatar-answer")
async def avatar_answer(
    show_id: str,
    body: AvatarAnswerRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Avatar reads a buyer question and answers from listing facts.

    Seller-authenticated (the seller client picks the question);
    eligibility, cooldown and grounding are enforced here, and the
    AVATAR_ANSWER event is broadcast so every buyer hears the same.
    """
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    show = await _owned_show(db, show_id, seller_id)
    if not body.answers_enabled:
        return {"answered": False, "skipped": "toggle_off"}
    eligible, reason = question_eligibility(body.question)
    if not eligible:
        return {"answered": False, "skipped": reason}
    redis = request.app.state.redis
    # One answer at a time + cooldown between answers.
    acquired = await redis.set(
        avatar_cooldown_key(str(show.id)), "1",
        nx=True, ex=AVATAR_ANSWER_COOLDOWN_SECONDS,
    )
    if not acquired:
        return {"answered": False, "skipped": "cooldown"}
    present = await read_present_state(redis, str(show.id))
    if present is None:
        await redis.delete(avatar_cooldown_key(str(show.id)))
        return {"answered": False, "skipped": "not_presenting"}
    item = None
    wanted = body.item_id or present.get("item_id")
    if wanted:
        try:
            item_uuid = uuid.UUID(str(wanted))
        except ValueError:
            item_uuid = None
        if item_uuid is not None:
            item = await db.scalar(
                select(AuctionItem).where(
                    AuctionItem.id == item_uuid,
                    AuctionItem.show_id == show.id,
                )
            )
    if item is None:
        item = await db.scalar(
            select(AuctionItem)
            .where(AuctionItem.show_id == show.id)
            .order_by(AuctionItem.sort_order, AuctionItem.created_at)
        )
    facts = {
        "title": item.title if item else show.title,
        "description": (item.description or "") if item else "",
        "category": (item.category or "") if item else "",
        "price": str(item.starting_price) if item else "",
        "currency": show.currency,
        "condition": (item.condition or "") if item else "",
        "shipping": (
            "Free shipping" if item and item.shipping_paid_by == "free"
            else "Shipping paid by seller" if item and item.shipping_paid_by == "seller"
            else "Shipping paid by buyer" if item else ""
        ),
        "quantity": item.quantity if item else None,
    }
    result = await generate_avatar_answer(
        facts, body.question.strip(),
        body.voice_lang if body.voice_lang in VOICE_LANGS else "en-IN",
    )
    asker = safe_winner_name(body.asker_name, "") or "A buyer"
    event = {
        "type": "AVATAR_ANSWER",
        "show_id": str(show.id),
        "seller_name": present.get("seller_name") or "",
        "asker_name": asker,
        "question": body.question.strip()[:240],
        "answer": result["answer"],
        "known": result["known"],
        "source": result["source"],
        "voice_lang": result["voice_lang"],
        "item_id": str(item.id) if item else None,
        "started_at": int(__import__("time").time() * 1000),
    }
    engine = request.app.state.auction_engine
    await broadcast_avatar_answer(
        redis, engine._channel(str(show.id)), event
    )
    return {"answered": True, **event}


@router.post("/{show_id}/avatar-stop")
async def avatar_stop(
    show_id: str,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    seller_id = _authenticated_user_id(user)
    await _seller_profile_or_403(db, seller_id)
    show = await _owned_show(db, show_id, seller_id)
    engine = request.app.state.auction_engine
    await clear_and_broadcast_stop(
        request.app.state.redis, engine._channel(str(show.id)), str(show.id)
    )
    return {"presenting": False}


@router.post("/{show_id}/items", status_code=status.HTTP_201_CREATED)
async def create_show_listing(
    show_id: str,
    body: ListingCreateRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Add an auction / Buy It Now / giveaway listing to a show."""
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    if show.status in (ShowStatus.ENDED, ShowStatus.CANCELLED):
        raise HTTPException(
            status_code=409,
            detail="Listings cannot be added to an ended show",
        )
    seller = await _seller_profile_or_403(db, seller_id)
    next_position = int(
        await db.scalar(
            select(func.coalesce(func.max(AuctionItem.sort_order), -1)).where(
                AuctionItem.show_id == show.id
            )
        )
        or 0
    ) + 1
    item = _new_listing_item(show, seller, body, next_position)
    db.add(item)
    if item.category:
        item.category = await _register_seller_category(
            db, seller_id, item.category
        )
    await db.commit()
    return _listing_payload(item, show.currency)


@router.patch("/{show_id}/items/{item_id}")
async def update_show_listing(
    show_id: str,
    item_id: str,
    body: ListingUpdateRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Edit a draft listing (live/sold listings are frozen)."""
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id)
    item = await _show_item_or_404(db, show, item_id, lock=True)
    if item.status != AuctionItemStatus.DRAFT:
        raise HTTPException(
            status_code=409,
            detail=f"Only draft listings can be edited (this one is {item.status.value})",
        )
    fields = body.model_dump(exclude_unset=True)
    if not fields:
        return _listing_payload(item, show.currency)
    has_orders = (
        await db.scalar(
            select(func.count())
            .select_from(OrderItem)
            .where(OrderItem.auction_item_id == item.id)
        )
        or 0
    ) > 0
    has_bids = (
        await db.scalar(
            select(func.count())
            .select_from(Bid)
            .where(Bid.item_id == item.id)
        )
        or 0
    ) > 0
    # Once money/bids reference a listing its identity and price
    # are part of the record; shipping/title fixes stay allowed.
    if (has_orders or has_bids) and (
        fields.get("listing_type", item.listing_type) != item.listing_type
        or (
            "starting_price" in fields
            and fields["starting_price"] != item.starting_price
        )
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "Listing type and price cannot change after a sale, "
                "giveaway award, or bid"
            ),
        )
    new_type = fields.get("listing_type", item.listing_type)
    new_price = fields.get("starting_price", item.starting_price)
    if new_type in ("auction", "buy_now") and (
        new_price is None or new_price <= 0
    ):
        raise HTTPException(
            status_code=422,
            detail=f"{new_type} listings need a price above 0",
        )
    if new_type == "giveaway":
        fields["starting_price"] = Decimal("0.00")
    paid_by, cost_cents = _resolve_shipping(
        paid_by=fields.get("shipping_paid_by", item.shipping_paid_by),
        cost_cents=fields.get(
            "shipping_cost_cents", item.shipping_cost_cents
        ),
        cost_was_explicit="shipping_cost_cents" in fields
        and "shipping_paid_by" not in fields,
    )
    fields["shipping_paid_by"] = paid_by
    fields["shipping_cost_cents"] = cost_cents
    if "category" in fields:
        fields["category"] = normalize_category(fields["category"])
    # Keep legacy kg weight and weight_grams in sync either way.
    if fields.get("weight_grams") is not None:
        fields["weight"] = (
            Decimal(fields["weight_grams"]) / 1000
        ).quantize(Decimal("0.001"))
    elif fields.get("weight") is not None:
        fields["weight_grams"] = int(
            (fields["weight"] * 1000).to_integral_value()
        )
    if fields.get("sort_order") is not None:
        fields["queue_position"] = fields["sort_order"]
    if "image_urls" in fields and fields["image_urls"] is not None:
        fields["image_url"] = fields["image_urls"][0] if fields["image_urls"] else None
        fields["image_urls"] = json.dumps(fields["image_urls"])
    if fields.get("giveaway_eligibility"):
        fields["giveaway_followers_only"] = fields["giveaway_eligibility"] == "followers"
    elif fields.get("giveaway_followers_only"):
        fields["giveaway_eligibility"] = "followers"
    for name, value in fields.items():
        if value is not None or name in (
            "description",
            "image_url",
            "condition",
            "category",
            "shipping_profile_name",
            "youtube_url",
        ):
            setattr(item, name, value)
    if item.category:
        item.category = await _register_seller_category(
            db, seller_id, item.category
        )
    await db.commit()
    return _listing_payload(item, show.currency)


@router.delete("/{show_id}/items/{item_id}")
async def delete_show_listing(
    show_id: str,
    item_id: str,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Delete a draft listing with no sales/bids; renumber queue."""
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    item = await _show_item_or_404(db, show, item_id, lock=True)
    if item.status != AuctionItemStatus.DRAFT:
        raise HTTPException(
            status_code=409,
            detail=f"Only draft listings can be deleted (this one is {item.status.value})",
        )
    blockers = (
        await db.scalar(
            select(func.count())
            .select_from(OrderItem)
            .where(OrderItem.auction_item_id == item.id)
        )
        or 0
    ) + (
        await db.scalar(
            select(func.count())
            .select_from(Bid)
            .where(Bid.item_id == item.id)
        )
        or 0
    )
    if blockers:
        raise HTTPException(
            status_code=409,
            detail="Listings with sales, giveaway awards, or bids cannot be deleted",
        )
    deleted_id = str(item.id)
    await db.delete(item)
    await db.flush()
    remaining = await _ordered_show_items(db, show)
    for position, remaining_item in enumerate(remaining):
        remaining_item.sort_order = position
        remaining_item.queue_position = position
    await db.commit()
    return {
        "deleted_item_id": deleted_id,
        "show_id": str(show.id),
        "items": [
            _listing_payload(entry, show.currency) for entry in remaining
        ],
    }


@router.post("/{show_id}/items/reorder")
async def reorder_show_listings(
    show_id: str,
    body: ListingReorderRequest,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Set the full queue order (every listing exactly once)."""
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    items = await _ordered_show_items(db, show)
    by_id = {item.id: item for item in items}
    if len(body.item_ids) != len(items) or set(body.item_ids) != set(by_id):
        raise HTTPException(
            status_code=422,
            detail="item_ids must list every listing in the show exactly once",
        )
    ordered = []
    for position, item_id in enumerate(body.item_ids):
        item = by_id[item_id]
        item.sort_order = position
        item.queue_position = position
        ordered.append(item)
    await db.commit()
    return {
        "show_id": str(show.id),
        "items": [
            _listing_payload(item, show.currency) for item in ordered
        ],
    }


@router.post("/{show_id}/items/{item_id}/buy-now", status_code=status.HTTP_201_CREATED)
async def buy_now_listing(
    show_id: str,
    item_id: str,
    body: BuyNowRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Buy a Buy It Now listing during a live show.

    Real mode: a verified payment method in the show currency is
    required. PAYMENTS_DEMO_MODE: no payment verification at all —
    an internal demo placeholder is used silently and the fake demo
    capture is labelled `demo: true` (no real money moves). Buyer-paid
    shipping is charged per unit and snapshotted on the order.
    """
    buyer_id = _authenticated_user_id(user)
    show = await _get_show_by_id_or_slug(db, show_id)
    if show.seller_id == buyer_id:
        raise HTTPException(
            status_code=409, detail="Sellers cannot buy their own listings"
        )
    item = await _show_item_or_404(db, show, item_id, lock=True)
    if item.listing_type != ListingType.BUY_NOW.value:
        raise HTTPException(
            status_code=409, detail="This listing is not a Buy It Now listing"
        )
    idempotency_key = (
        f"buy_now:{item.id}:{buyer_id}:{body.idempotency_key}"
        if body.idempotency_key
        else f"buy_now:{item.id}:{buyer_id}:{uuid.uuid4()}"
    )
    if body.idempotency_key:
        existing = await db.scalar(
            select(EscrowLedger).where(
                EscrowLedger.idempotency_key == idempotency_key
            )
        )
        if existing is not None:
            order = await db.get(Order, existing.order_id)
            return {
                "show_id": str(show.id),
                "item_id": str(item.id),
                "order_id": str(existing.order_id),
                "buyer_id": str(buyer_id),
                "quantity": body.quantity,
                "quantity_remaining": item.quantity,
                "unit_price": str(item.starting_price),
                "total_amount": str(order.total_amount) if order else None,
                "currency": show.currency,
                "shipping_cost_cents": (
                    order.shipping_cost_cents if order else None
                ),
                "shipping_paid_by": (
                    order.shipping_paid_by if order else None
                ),
                "shipping_status": (
                    order.shipping_status if order else None
                ),
                "idempotent_replay": True,
                "payment": {"status": "succeeded", "demo": None},
            }
    if show.status != ShowStatus.LIVE:
        raise HTTPException(
            status_code=409,
            detail="Buy It Now is available during a live show",
        )
    if item.status != AuctionItemStatus.DRAFT or item.quantity < body.quantity:
        raise HTTPException(
            status_code=409,
            detail=(
                "Sold out"
                if item.quantity <= 0
                else f"Only {item.quantity} left"
            ),
        )
    buyer = await db.get(User, buyer_id)
    if buyer is None or not buyer.is_active:
        raise HTTPException(status_code=403, detail="Active account required")
    from app.payment_verified import ensure_payment_verified
    await ensure_payment_verified(
        buyer_id, getattr(request.app.state, "redis", None)
    )
    payment_method = await db.scalar(
        select(PaymentMethod)
        .where(
            PaymentMethod.user_id == buyer_id,
            PaymentMethod.currency == show.currency,
            PaymentMethod.verified.is_(True),
        )
        .order_by(
            PaymentMethod.is_default.desc(), PaymentMethod.verified_at.desc()
        )
    )
    if payment_method is None:
        from app.payment_verified import payments_demo_mode

        if not payments_demo_mode():
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Add a verified {show.currency} payment method "
                    "before buying"
                ),
            )
        # Demo: no verification asked of the buyer; internal
        # placeholder only so capture/order rows have a method.
        from datetime import datetime, timezone

        payment_method = PaymentMethod(
            user_id=buyer_id,
            provider="razorpay",
            provider_customer_id=f"cus_demo_{buyer_id.hex}",
            provider_payment_method_id=f"pay_demo_{buyer_id.hex}",
            currency=show.currency,
            verified=True,
            is_default=True,
            verified_at=datetime.now(timezone.utc),
        )
        db.add(payment_method)
        await db.flush()
    seller = await db.get(SellerProfile, show.seller_id)
    subtotal = (item.starting_price * body.quantity).quantize(
        Decimal("0.01")
    )
    buyer_shipping_cents = _buyer_shipping_cents(item) * body.quantity
    total = subtotal + (Decimal(buyer_shipping_cents) / 100)
    try:
        capture = await PaymentGateway().capture(
            provider=payment_method.provider,
            payment_method_id=payment_method.provider_payment_method_id,
            customer_id=payment_method.provider_customer_id,
            amount=total,
            currency=show.currency,
            idempotency_key=idempotency_key,
            seller_account_id=seller.payout_account_id if seller else None,
            customer_email=buyer.email,
        )
    except PaymentGatewayConfigurationError as exc:
        await db.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (PaymentGatewayError, ValueError) as exc:
        await db.rollback()
        raise HTTPException(status_code=402, detail=str(exc)) from exc

    item.quantity -= body.quantity
    if item.quantity <= 0:
        item.quantity = 0
        item.status = AuctionItemStatus.SOLD
    order = await _bundle_order(db, buyer_id=buyer_id, show=show)
    order.total_amount = (order.total_amount or Decimal("0.00")) + total
    order.status = OrderStatus.PAID
    shipping_snapshot_cents = _snapshot_shipping_on_order(
        order, item, body.quantity
    )
    db.add(
        OrderItem(
            order_id=order.id,
            auction_item_id=item.id,
            unit_price=item.starting_price,
            quantity=body.quantity,
            shipping_cost_cents=shipping_snapshot_cents,
        )
    )
    db.add(
        PaymentCapture(
            auction_item_id=item.id,
            winner_id=buyer_id,
            payment_method_id=payment_method.id,
            idempotency_key=idempotency_key,
            provider=payment_method.provider,
            amount=total,
            currency=show.currency,
            status="succeeded",
            provider_payment_id=capture.payment_id,
        )
    )
    commission, seller_net = calculate_commission(subtotal)
    db.add(
        EscrowLedger(
            order_id=order.id,
            auction_item_id=item.id,
            entry_type=EscrowEntryType.HOLD,
            amount=subtotal,
            currency=show.currency,
            platform_commission=commission,
            seller_net=seller_net,
            status=EscrowStatus.HELD,
            idempotency_key=idempotency_key,
        )
    )
    await db.commit()

    demo_payment = capture.payment_id.startswith("demo_capture_")
    redis = _redis_client(request)
    if redis is not None:
        try:
            await redis.publish(
                f"auction:{show.id}:updates",
                json.dumps(
                    {
                        "type": "BUY_NOW",
                        "show_id": str(show.id),
                        "item_id": str(item.id),
                        "title": item.title,
                        "buyer_id": str(buyer_id),
                        "quantity": body.quantity,
                        "quantity_remaining": item.quantity,
                    },
                    separators=(",", ":"),
                ),
            )
        except Exception:
            logger.exception("Failed to publish BUY_NOW for %s", item.id)
    return {
        "show_id": str(show.id),
        "item_id": str(item.id),
        "order_id": str(order.id),
        "buyer_id": str(buyer_id),
        "quantity": body.quantity,
        "quantity_remaining": item.quantity,
        "unit_price": str(item.starting_price),
        "subtotal": str(subtotal),
        "shipping_cost_cents": shipping_snapshot_cents,
        "buyer_shipping_cents": buyer_shipping_cents,
        "shipping_paid_by": item.shipping_paid_by,
        "shipping_status": order.shipping_status,
        "total_amount": str(total),
        "order_total_amount": str(order.total_amount),
        "currency": show.currency,
        "idempotent_replay": False,
        "payment": {
            "provider": payment_method.provider,
            "status": "succeeded",
            "demo": demo_payment,
            "note": (
                "Demo payment — no real money moved"
                if demo_payment
                else None
            ),
        },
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
        if item.listing_type != ListingType.AUCTION.value:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"{item.listing_type} listings cannot be pinned "
                    "as auctions"
                ),
            )
        if item.status != AuctionItemStatus.DRAFT:
            raise HTTPException(
                status_code=409,
                detail=f"Auction item is {item.status.value}, not draft",
            )
        if item.quantity <= 0:
            raise HTTPException(
                status_code=409, detail="Auction item is out of stock"
            )
    else:
        item = await db.scalar(
            select(AuctionItem)
            .where(
                AuctionItem.show_id == show.id,
                AuctionItem.status == AuctionItemStatus.DRAFT,
                # Buy It Now / giveaway listings sit in the same
                # queue but are never auctioned.
                AuctionItem.listing_type == ListingType.AUCTION.value,
                AuctionItem.quantity > 0,
            )
            .order_by(
                AuctionItem.sort_order,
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
        **_listing_fields(item, show.currency),
        "auction": state,
        "previous_settlements": previous_settlements,
    }


async def select_giveaway_viewer(
    redis,
    show_id: str,
    seller_id: uuid.UUID,
    db: AsyncSession,
    *,
    followers_only: bool = False,
    eligibility: str = "everyone",
    since=None,
) -> uuid.UUID:
    """Pick a random present, active viewer (optionally followers).

    Presence is the Redis set the auction socket maintains; the
    seller is never eligible. With followers_only, only viewers
    following this seller (seller_follows) can win.
    """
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

    query = select(User.id).where(
        User.id.in_(candidates),
        User.is_active.is_(True),
    )
    if followers_only or eligibility == "followers":
        query = query.join(
            SellerFollow,
            (SellerFollow.follower_id == User.id)
            & (SellerFollow.seller_id == seller_id),
        )
    if eligibility == "buyers":
        # Buyer giveaway: only purchasers in this show after the
        # giveaway listing was created (video rule).
        query = query.join(Order, Order.buyer_id == User.id).where(
            Order.show_id == uuid.UUID(str(show_id)),
            Order.status == OrderStatus.PAID,
        )
        if since is not None:
            query = query.where(Order.created_at >= since)
    active_users = list((await db.scalars(query)).all())
    if not active_users:
        raise HTTPException(
            status_code=409,
            detail=(
                "No eligible viewers are watching right now"
                if followers_only
                else "No active viewers are available"
            ),
        )
    return secrets.choice(active_users)


@router.post("/{show_id}/giveaway", status_code=status.HTTP_201_CREATED)
async def run_giveaway(
    show_id: str,
    body: GiveawayRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Run a giveaway, from a prepared listing or ad hoc.

    With body.item_id the prepared giveaway listing is awarded
    (quantity decrements; followers-only from the listing unless
    overridden). Without it, the legacy ad-hoc item is created
    from title/weight. The winner's bundled order gets a 0.00
    line plus the listing's shipping snapshot; buyer-paid
    shipping is reported as due, never silently charged.
    """
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id, lock=True)
    if show.status != ShowStatus.LIVE:
        raise HTTPException(status_code=409, detail="Giveaways are available during a live show")

    if body.item_id is not None:
        item = await _show_item_or_404(db, show, str(body.item_id), lock=True)
        if item.listing_type != ListingType.GIVEAWAY.value:
            raise HTTPException(
                status_code=409,
                detail="This listing is not a giveaway listing",
            )
        if item.status != AuctionItemStatus.DRAFT or item.quantity <= 0:
            raise HTTPException(
                status_code=409, detail="This giveaway has already been awarded"
            )
        followers_only = (
            body.followers_only
            if body.followers_only is not None
            else bool(item.giveaway_followers_only)
        )
    else:
        seller = await _seller_profile_or_403(db, seller_id)
        weight_grams = int((body.weight * 1000).to_integral_value())
        next_position = int(
            await db.scalar(
                select(
                    func.coalesce(func.max(AuctionItem.sort_order), -1)
                ).where(AuctionItem.show_id == show.id)
            )
            or 0
        ) + 1
        item = AuctionItem(
            show_id=show.id,
            title=body.title,
            starting_price=Decimal("0.00"),
            min_increment=Decimal("0.01"),
            weight=body.weight,
            weight_grams=weight_grams or seller.shipping_weight_grams,
            listing_type=ListingType.GIVEAWAY.value,
            quantity=1,
            shipping_profile_name=seller.shipping_profile_name,
            shipping_cost_cents=seller.shipping_cost_cents,
            shipping_paid_by=seller.shipping_paid_by,
            giveaway_followers_only=bool(body.followers_only),
            sort_order=next_position,
            queue_position=next_position,
            status=AuctionItemStatus.DRAFT,
        )
        db.add(item)
        await db.flush()
        followers_only = bool(body.followers_only)

    winner_id = await select_giveaway_viewer(
        request.app.state.redis,
        str(show.id),
        seller_id,
        db,
        followers_only=followers_only,
        eligibility=(getattr(item, "giveaway_eligibility", "everyone") or "everyone"),
        since=item.created_at,
    )
    item.quantity -= 1
    if item.quantity <= 0:
        item.quantity = 0
        item.status = AuctionItemStatus.SOLD
    order = await _bundle_order(db, buyer_id=winner_id, show=show)
    shipping_snapshot_cents = _snapshot_shipping_on_order(order, item, 1)
    db.add(
        OrderItem(
            order_id=order.id,
            auction_item_id=item.id,
            unit_price=Decimal("0.00"),
            quantity=1,
            shipping_cost_cents=shipping_snapshot_cents,
        )
    )
    winner = await db.get(User, winner_id)
    await db.commit()
    try:
        await request.app.state.redis.publish(
            f"auction:{show.id}:updates",
            json.dumps(
                {
                    "type": "GIVEAWAY",
                    "show_id": str(show.id),
                    "winner_id": str(winner_id),
                    "winner_name": safe_winner_name(winner.display_name, winner.email) if winner else None,
                    "winner_avatar_url": winner.avatar_url if winner else None,
                    "item_id": str(item.id),
                    "title": item.title,
                    "quantity_remaining": item.quantity,
                },
                separators=(",", ":"),
            ),
        )
    except Exception:
        logger.exception("Failed to publish GIVEAWAY for %s", item.id)

    return {
        "show_id": str(show.id),
        "winner_id": str(winner_id),
        "winner_name": (
            safe_winner_name(winner.display_name, winner.email)
            if winner is not None
            else None
        ),
        "item_id": str(item.id),
        "title": item.title,
        "listing_type": item.listing_type,
        "unit_price": "0.00",
        "weight": str(item.weight),
        "weight_grams": item.weight_grams,
        "quantity_remaining": item.quantity,
        "followers_only": followers_only,
        "shipping_cost_cents": shipping_snapshot_cents,
        "shipping_paid_by": item.shipping_paid_by,
        "shipping_due_cents": _buyer_shipping_cents(item),
        "shipping_status": order.shipping_status,
        "order_id": str(order.id),
    }


@router.post(
    "/{show_id}/items/{item_id}/giveaway/run",
    status_code=status.HTTP_201_CREATED,
)
async def run_giveaway_listing(
    show_id: str,
    item_id: str,
    request: Request,
    body: GiveawayRunRequest | None = None,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Award a prepared giveaway listing to a random viewer."""
    try:
        item_uuid = uuid.UUID(item_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Listing not found") from exc
    return await run_giveaway(
        show_id,
        GiveawayRequest(
            item_id=item_uuid,
            followers_only=body.followers_only if body else None,
        ),
        request,
        user,
        db,
    )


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
            try:
                await clear_and_broadcast_stop(
                    redis, engine._channel(str(show.id)), str(show.id)
                )
            except Exception:
                logger.exception("Failed to stop avatar for %s", show.id)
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
            "listing_type": item["listing_type"],
            "shipping_cost_cents": item["shipping_cost_cents"],
            "shipping_paid_by": item["shipping_paid_by"],
            "shipping_status": ShippingStatus.PENDING.value,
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
                "combined_weight_grams": sum(
                    item.auction_item.weight_grams * item.quantity
                    for item in order.items
                ),
                "shipping_status": order.shipping_status,
                "shipping_cost_cents": order.shipping_cost_cents,
                "shipping_cost": str(
                    (Decimal(order.shipping_cost_cents) / 100).quantize(
                        Decimal("0.01")
                    )
                ),
                "shipping_paid_by": order.shipping_paid_by,
                "shipped_at": (
                    order.shipped_at.isoformat() if order.shipped_at else None
                ),
                "items": [
                    {
                        "item_id": str(item.auction_item.id),
                        "title": item.auction_item.title,
                        "image_url": item.auction_item.image_url,
                        "unit_price": str(item.unit_price),
                        "quantity": item.quantity,
                        "listing_type": item.auction_item.listing_type,
                        "weight": str(item.auction_item.weight),
                        "weight_grams": item.auction_item.weight_grams,
                        "shipping_cost_cents": item.shipping_cost_cents,
                        "shipping_paid_by": item.auction_item.shipping_paid_by,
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
    seller = await db.get(SellerProfile, seller_id)
    if order.shipping_tracking_id is None:
        order.shipping_tracking_id = f"SHIPPO-{uuid.uuid4().hex[:20].upper()}"
    if order.shipping_status == ShippingStatus.PENDING.value:
        order.shipping_status = ShippingStatus.LABEL_CREATED.value
    await db.commit()
    return {
        "order_id": str(order.id),
        # Prototype label: no real carrier label is purchased.
        "carrier": (seller.carrier if seller else None) or "mock-shippo",
        "tracking_id": order.shipping_tracking_id,
        "shipping_status": order.shipping_status,
        "shipping_cost_cents": order.shipping_cost_cents,
        "shipping_paid_by": order.shipping_paid_by,
        "prototype": True,
    }


@router.post("/{show_id}/orders/{order_id}/ship")
async def mark_order_shipped(
    show_id: str,
    order_id: str,
    body: MarkShippedRequest | None = None,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Mark a paid order shipped (prototype fulfilment).

    Generates a prototype tracking id when the seller does not
    supply one; no real carrier shipment is created.
    """
    seller_id = _authenticated_user_id(user)
    show = await _owned_show(db, show_id, seller_id)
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
    if order.shipping_status in (
        ShippingStatus.SHIPPED.value,
        ShippingStatus.DELIVERED.value,
    ):
        raise HTTPException(
            status_code=409,
            detail=f"Order is already {order.shipping_status}",
        )
    seller = await db.get(SellerProfile, seller_id)
    if body and body.tracking_id:
        order.shipping_tracking_id = body.tracking_id.strip()
    elif order.shipping_tracking_id is None:
        order.shipping_tracking_id = f"SHIPPO-{uuid.uuid4().hex[:20].upper()}"
    order.shipping_status = ShippingStatus.SHIPPED.value
    order.shipped_at = datetime.now(timezone.utc)
    await db.commit()
    return {
        "order_id": str(order.id),
        "carrier": (
            (body.carrier if body else None)
            or (seller.carrier if seller else None)
            or "mock-shippo"
        ),
        "tracking_id": order.shipping_tracking_id,
        "shipping_status": order.shipping_status,
        "shipped_at": order.shipped_at.isoformat(),
        "shipping_cost_cents": order.shipping_cost_cents,
        "shipping_paid_by": order.shipping_paid_by,
        "prototype": True,
    }


async def release_escrow_for_tracking_id(
    db: AsyncSession, tracking_id: str
) -> tuple[Order | None, int]:
    order = await db.scalar(
        select(Order).where(Order.shipping_tracking_id == tracking_id).with_for_update()
    )
    if order is None:
        return None, 0
    order.shipping_status = ShippingStatus.DELIVERED.value
    if order.shipped_at is None:
        order.shipped_at = datetime.now(timezone.utc)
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
        "shipping_status": order.shipping_status,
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

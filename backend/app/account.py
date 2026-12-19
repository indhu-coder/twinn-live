"""Account sections: profile summary + saved addresses.

Profile *editing* stays on PATCH /api/auth/me (app.auth); this
router serves the account screens' read model (follow counts, the
seller's own shows and shop items) and address book CRUD.

Auth reuses app.auth's bearer dependency and _current_user. This
module imports from app.auth and app.auth never imports this one,
so there is no circular import; app.main wires the router in.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, select, update

from app.auth import _current_user, _role_for, _user_payload, get_authenticated_user
from app.db import AsyncSessionLocal
from app.models import (
    AuctionItem,
    Bid,
    Order,
    OrderItem,
    SellerFollow,
    SellerProfile,
    Show,
    User,
    UserAddress,
)

router = APIRouter(prefix="/api/account", tags=["account"])


def _status_value(value: object) -> str:
    return str(getattr(value, "value", value))


@router.get("/profile")
async def get_profile(
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    current = await _current_user(payload)
    async with AsyncSessionLocal() as session:
        user = await session.get(User, current.id)
        if user is None or not user.is_active:
            raise HTTPException(status_code=401, detail="Invalid authenticated user")
        has_seller_profile = (
            await session.scalar(
                select(SellerProfile.user_id).where(
                    SellerProfile.user_id == user.id
                )
            )
            is not None
        )
        followers_count = int(
            await session.scalar(
                select(func.count())
                .select_from(SellerFollow)
                .where(SellerFollow.seller_id == user.id)
            )
            or 0
        )
        following_count = int(
            await session.scalar(
                select(func.count())
                .select_from(SellerFollow)
                .where(SellerFollow.follower_id == user.id)
            )
            or 0
        )
        shows = (
            await session.scalars(
                select(Show)
                .where(Show.seller_id == user.id)
                .order_by(Show.created_at.desc())
            )
        ).all()
        shop_items = (
            await session.scalars(
                select(AuctionItem)
                .join(Show, AuctionItem.show_id == Show.id)
                .where(Show.seller_id == user.id)
                .order_by(AuctionItem.created_at.desc())
            )
        ).all()
        user_payload = _user_payload(user, _role_for(user, has_seller_profile))
        return {
            "user": {
                **user_payload,
                "followers_count": followers_count,
                "following_count": following_count,
            },
            "followers_count": followers_count,
            "following_count": following_count,
            "shows": [
                {
                    "id": str(show.id),
                    "title": show.title,
                    "status": _status_value(show.status),
                    "starts_at": show.starts_at.isoformat()
                    if show.starts_at
                    else None,
                    "starts": show.starts_at.isoformat() if show.starts_at else None,
                }
                for show in shows
            ],
            "shop_items": [
                {
                    "id": str(item.id),
                    "show_id": str(item.show_id),
                    "title": item.title,
                    "image_url": item.image_url,
                    "image": item.image_url,
                    "price": str(item.starting_price),
                    "starting_price": str(item.starting_price),
                    "status": _status_value(item.status),
                }
                for item in shop_items
            ],
        }


@router.get("/activity")
async def get_activity(
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    """Real Purchases + Bids for Activity (Offers stay empty: no
    offer model exists, so the client shows an honest empty state)."""
    current = await _current_user(payload)
    async with AsyncSessionLocal() as session:
        purchase_rows = (
            await session.execute(
                select(OrderItem, Order, AuctionItem, Show)
                .join(Order, OrderItem.order_id == Order.id)
                .join(AuctionItem, OrderItem.auction_item_id == AuctionItem.id)
                .join(Show, Order.show_id == Show.id)
                .where(Order.buyer_id == current.id)
                .order_by(Order.created_at.desc())
                .limit(100)
            )
        ).all()
        bid_rows = (
            await session.execute(
                select(Bid, AuctionItem, Show)
                .join(AuctionItem, Bid.item_id == AuctionItem.id)
                .join(Show, AuctionItem.show_id == Show.id)
                .where(Bid.bidder_id == current.id)
                .order_by(Bid.created_at.desc())
                .limit(100)
            )
        ).all()
        return {
            "purchases": [
                {
                    "id": str(line.id),
                    "order_id": str(order.id),
                    "show_id": str(show.id),
                    "show_title": show.title,
                    "item_id": str(item.id),
                    "title": item.title,
                    "image_url": item.image_url,
                    "amount": str(line.unit_price),
                    "quantity": line.quantity,
                    "currency": order.currency,
                    "status": _status_value(order.status),
                    "shipping_status": order.shipping_status,
                    "created_at": order.created_at.isoformat() if order.created_at else None,
                }
                for line, order, item, show in purchase_rows
            ],
            "bids": [
                {
                    "id": str(bid.id),
                    "show_id": str(show.id),
                    "show_title": show.title,
                    "item_id": str(item.id),
                    "title": item.title,
                    "image_url": item.image_url,
                    "amount": str(bid.amount),
                    "currency": show.currency,
                    "item_status": _status_value(item.status),
                    "created_at": bid.created_at.isoformat() if bid.created_at else None,
                }
                for bid, item, show in bid_rows
            ],
            "offers": [],
        }


# --- Addresses -----------------------------------------------------

_ADDRESS_LIMITS = {
    "full_name": 160,
    "country": 80,
    "line1": 255,
    "line2": 255,
    "city": 120,
    "state": 120,
    "postal_code": 32,
}


class AddressRequest(BaseModel):
    full_name: str
    country: str
    line1: str
    line2: str | None = None
    city: str
    state: str
    postal_code: str
    is_default_shipping: bool = False
    is_return: bool = False

    @field_validator(
        "full_name", "country", "line1", "city", "state", "postal_code",
        mode="before",
    )
    @classmethod
    def _validate_required(cls, value: object, info) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{info.field_name} is required")
        value = value.strip()
        if len(value) > _ADDRESS_LIMITS[info.field_name]:
            raise ValueError(
                f"{info.field_name} must be "
                f"{_ADDRESS_LIMITS[info.field_name]} characters or fewer"
            )
        return value

    @field_validator("line2", mode="before")
    @classmethod
    def _validate_line2(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("line2 must be text")
        value = value.strip()
        if len(value) > _ADDRESS_LIMITS["line2"]:
            raise ValueError("line2 must be 255 characters or fewer")
        return value or None


def _address_payload(address: UserAddress) -> dict[str, object]:
    return {
        "id": str(address.id),
        "full_name": address.full_name,
        "country": address.country,
        "line1": address.line1,
        "line2": address.line2,
        "city": address.city,
        "state": address.state,
        "postal_code": address.postal_code,
        "is_default_shipping": bool(address.is_default_shipping),
        "is_return": bool(address.is_return),
        "created_at": address.created_at.isoformat()
        if address.created_at
        else None,
    }


@router.get("/addresses")
async def list_addresses(
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    current = await _current_user(payload)
    async with AsyncSessionLocal() as session:
        addresses = (
            await session.scalars(
                select(UserAddress)
                .where(UserAddress.user_id == current.id)
                .order_by(
                    UserAddress.is_default_shipping.desc(),
                    UserAddress.created_at.asc(),
                )
            )
        ).all()
        return {"addresses": [_address_payload(a) for a in addresses]}


@router.post("/addresses", status_code=status.HTTP_201_CREATED)
async def create_address(
    body: AddressRequest,
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    current = await _current_user(payload)
    async with AsyncSessionLocal() as session:
        existing_count = int(
            await session.scalar(
                select(func.count())
                .select_from(UserAddress)
                .where(UserAddress.user_id == current.id)
            )
            or 0
        )
        # First saved address becomes the shipping default unless a
        # later one explicitly takes over; at most one default ever.
        is_default = body.is_default_shipping or existing_count == 0
        if is_default:
            await session.execute(
                update(UserAddress)
                .where(
                    UserAddress.user_id == current.id,
                    UserAddress.is_default_shipping.is_(True),
                )
                .values(is_default_shipping=False)
            )
        address = UserAddress(
            user_id=current.id,
            full_name=body.full_name,
            country=body.country,
            line1=body.line1,
            line2=body.line2,
            city=body.city,
            state=body.state,
            postal_code=body.postal_code,
            is_default_shipping=is_default,
            is_return=body.is_return,
        )
        session.add(address)
        await session.commit()
        await session.refresh(address)
        return {"address": _address_payload(address)}


@router.delete("/addresses/{address_id}")
async def delete_address(
    address_id: str,
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    current = await _current_user(payload)
    try:
        address_uuid = uuid.UUID(address_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Address not found") from exc
    async with AsyncSessionLocal() as session:
        address = await session.scalar(
            select(UserAddress).where(
                UserAddress.id == address_uuid,
                UserAddress.user_id == current.id,
            )
        )
        if address is None:
            raise HTTPException(status_code=404, detail="Address not found")
        was_default = bool(address.is_default_shipping)
        await session.delete(address)
        await session.flush()
        if was_default:
            # Promote the oldest remaining address so the account
            # always has a shipping default while it has addresses.
            remaining = await session.scalar(
                select(UserAddress)
                .where(UserAddress.user_id == current.id)
                .order_by(UserAddress.created_at.asc())
                .limit(1)
            )
            if remaining is not None:
                remaining.is_default_shipping = True
        await session.commit()
        return {"deleted": True, "id": str(address_uuid)}

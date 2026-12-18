"""Admin panel API: stats, users, shows, orders, moderation actions.

Every route requires an authenticated user with is_admin=true in the
database (checked per request, so revoking admin takes effect at
once); buyers/sellers get 403, logged-out callers 401. The admin
account (admin@twinn.live) takes its password only from the
ADMIN_PASSWORD env var and is locked/absent without one — it never
uses the demo seller/buyer password (see app.demo_reset).
"""

import logging
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_authenticated_user
from app.db import AsyncSessionLocal
from app.demo_reset import reset_demo_show
from app.display_names import safe_winner_name
from app.models import (
    KycStatus,
    NotificationLog,
    Order,
    OrderStatus,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.notifications import provider_status
from app.shows import _auction_state, _end_show, _redis_client, _show_summary, _viewer_count

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/admin", tags=["admin"])


async def get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


async def require_admin(
    payload: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    try:
        user_id = uuid.UUID(str(payload.get("sub") or ""))
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Invalid authenticated user") from exc
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid authenticated user")
    if not user.is_admin:
        raise HTTPException(status_code=403, detail="Admin account required")
    return user


class UpdateUserRequest(BaseModel):
    is_active: bool | None = None
    kyc_status: Literal["pending", "approved", "rejected"] | None = None


def _user_row(user: User, profile: SellerProfile | None) -> dict:
    role = "admin" if user.is_admin else "seller" if profile else "buyer"
    return {
        "id": str(user.id),
        "email": user.email,
        "display_name": user.display_name,
        "avatar_url": user.avatar_url,
        "role": role,
        "is_admin": bool(user.is_admin),
        "is_active": bool(user.is_active),
        "store_name": profile.store_name if profile else None,
        "kyc_status": profile.kyc_status.value if profile else None,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


@router.get("/stats")
async def admin_stats(
    _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    async def count(query) -> int:
        return int(await db.scalar(query) or 0)

    revenue = await db.scalar(
        select(func.coalesce(func.sum(Order.total_amount), 0)).where(
            Order.status == OrderStatus.PAID
        )
    )
    return {
        "users": await count(select(func.count()).select_from(User)),
        "sellers": await count(select(func.count()).select_from(SellerProfile)),
        "buyers": await count(
            select(func.count())
            .select_from(User)
            .outerjoin(SellerProfile, SellerProfile.user_id == User.id)
            .where(SellerProfile.user_id.is_(None), User.is_admin.is_(False))
        ),
        "admins": await count(
            select(func.count()).select_from(User).where(User.is_admin.is_(True))
        ),
        "shows": await count(select(func.count()).select_from(Show)),
        "live_shows": await count(
            select(func.count())
            .select_from(Show)
            .where(Show.status == ShowStatus.LIVE)
        ),
        "orders": await count(select(func.count()).select_from(Order)),
        "paid_orders": await count(
            select(func.count())
            .select_from(Order)
            .where(Order.status == OrderStatus.PAID)
        ),
        # Paid order totals, INR canonical. Prototype demo payments
        # are included; this is bookkeeping, not bank revenue.
        "revenue_inr": str(revenue),
    }


@router.get("/users")
async def admin_users(
    _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    users = (
        await db.scalars(select(User).order_by(User.created_at, User.id).limit(200))
    ).all()
    profiles = {
        profile.user_id: profile
        for profile in (await db.scalars(select(SellerProfile))).all()
    }
    return {"users": [_user_row(user, profiles.get(user.id)) for user in users]}


@router.patch("/users/{user_id}")
async def admin_update_user(
    user_id: str,
    body: UpdateUserRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        target_id = uuid.UUID(user_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="User not found") from exc
    user = await db.get(User, target_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    if body.is_active is not None:
        if user.id == admin.id and not body.is_active:
            raise HTTPException(
                status_code=409, detail="You cannot deactivate your own admin account"
            )
        user.is_active = body.is_active
    profile = await db.get(SellerProfile, target_id)
    if body.kyc_status is not None:
        if profile is None:
            raise HTTPException(
                status_code=409, detail="Only sellers have a verification status"
            )
        profile.kyc_status = KycStatus(body.kyc_status)
    await db.commit()
    await db.refresh(user)
    return {"user": _user_row(user, profile)}


@router.get("/shows")
async def admin_shows(
    request: Request,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    shows = (
        await db.scalars(
            select(Show)
            .options(
                selectinload(Show.items),
                selectinload(Show.seller).selectinload(SellerProfile.user),
            )
            .order_by(Show.created_at.desc(), Show.id)
            .limit(100)
        )
    ).all()
    summaries = []
    for show in shows:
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


@router.post("/shows/{show_id}/end")
async def admin_end_show(
    show_id: str,
    request: Request,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        show_uuid = uuid.UUID(show_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Show not found") from exc
    show = await db.scalar(
        select(Show).where(Show.id == show_uuid).with_for_update()
    )
    if show is None:
        raise HTTPException(status_code=404, detail="Show not found")
    return await _end_show(db, request, show)


@router.post("/demo/reset")
async def admin_reset_demo(
    request: Request,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    summary = await reset_demo_show(db, _redis_client(request))
    return {
        "show_id": summary["show_id"],
        "items_reset": summary["items_reset"],
        "orders_deleted": summary["orders_deleted"],
        "redis_cleared": summary["redis_cleared"],
    }


@router.get("/orders")
async def admin_orders(
    _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    rows = (
        await db.execute(
            select(Order, User, Show)
            .join(User, User.id == Order.buyer_id)
            .join(Show, Show.id == Order.show_id)
            .order_by(Order.created_at.desc(), Order.id)
            .limit(50)
        )
    ).all()
    return {
        "orders": [
            {
                "order_id": str(order.id),
                "buyer_name": safe_winner_name(buyer.display_name, buyer.email),
                "buyer_avatar_url": buyer.avatar_url,
                "show_id": str(show.id),
                "show_title": show.title,
                "status": order.status.value,
                "total_amount": str(order.total_amount),
                "currency": order.currency,
                "created_at": (
                    order.created_at.isoformat() if order.created_at else None
                ),
            }
            for order, buyer, show in rows
        ]
    }


@router.get("/notifications")
async def admin_notifications(
    _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    """Provider configured-status (names only) + recent log rows."""
    rows = (
        await db.execute(
            select(NotificationLog, User, Show)
            .outerjoin(User, User.id == NotificationLog.recipient_id)
            .outerjoin(Show, Show.id == NotificationLog.show_id)
            .order_by(NotificationLog.created_at.desc(), NotificationLog.id)
            .limit(100)
        )
    ).all()
    return {
        "providers": provider_status(),
        "notifications": [
            {
                "id": str(log.id),
                "show_title": show.title if show else None,
                "recipient_name": (
                    safe_winner_name(user.display_name, user.email) if user else None
                ),
                "channel": log.channel,
                "kind": log.kind,
                "status": log.status,
                "destination_masked": log.destination_masked,
                "detail": log.detail,
                "created_at": log.created_at.isoformat() if log.created_at else None,
            }
            for log, user, show in rows
        ],
    }

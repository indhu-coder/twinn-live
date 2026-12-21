"""Go-live notifications: email (SMTP) + SMS (Twilio or webhook).

Trigger: a show's first pin transitions it SCHEDULED -> LIVE. That
moment is claimed atomically via ``shows.live_notified_at`` so later
pins / retries never re-notify; demo reset clears the claim so the
next run notifies again. Followers who opted in get email and/or
SMS; the seller gets a confirmation on their enabled channels.

Providers are env-configured (names only in docs, values never in
code/logs):
  Email: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM
         (optional SMTP_USE_TLS=true/false, APP_BASE_URL for links)
  SMS:   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
         or SMS_WEBHOOK_URL (POST JSON {"to","message"}; optional
         SMS_WEBHOOK_TOKEN sent as a Bearer header)
Unconfigured providers do not error the go-live: each attempt is
written to notification_logs as skipped with the reason, visible in
the admin panel. India note: transactional SMS to Indian numbers
needs DLT registration + an approved template with the provider;
email works as soon as SMTP is set.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import smtplib
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.config import FREE_SINGLE_SERVICE
from app.redis_client import redis_mode_setting
from app.db import AsyncSessionLocal
from app.models import (
    NotificationLog,
    SellerFollow,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)

logger = logging.getLogger(__name__)


def email_configured() -> bool:
    return bool(os.getenv("SMTP_HOST", "").strip())


def sms_configured() -> bool:
    if os.getenv("SMS_WEBHOOK_URL", "").strip():
        return True
    return bool(
        os.getenv("TWILIO_ACCOUNT_SID", "").strip()
        and os.getenv("TWILIO_AUTH_TOKEN", "").strip()
        and os.getenv("TWILIO_FROM", "").strip()
    )


def provider_status() -> dict:
    """Configured-or-not only; never values."""
    return {
        "email_configured": email_configured(),
        "sms_configured": sms_configured(),
        "sms_provider": (
            "webhook"
            if os.getenv("SMS_WEBHOOK_URL", "").strip()
            else "twilio"
            if sms_configured()
            else None
        ),
    }


def mask_destination(channel: str, destination: str | None) -> str | None:
    if not destination:
        return None
    if channel == "email" and "@" in destination:
        local, domain = destination.split("@", 1)
        return f"{local[:1]}***@{domain}"
    digits = destination.strip()
    return f"***{digits[-4:]}" if len(digits) > 4 else "***"


def _show_link(show_id) -> str:
    base = os.getenv("APP_BASE_URL", "").strip().rstrip("/")
    return f"{base}/live/{show_id}" if base else f"/live/{show_id}"


def _send_email_sync(to: str, subject: str, body: str) -> None:
    host = os.environ["SMTP_HOST"].strip()
    port = int(os.getenv("SMTP_PORT", "587") or "587")
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASSWORD", "")
    sender = os.getenv("SMTP_FROM", "").strip() or user
    if not sender:
        raise RuntimeError("SMTP_FROM/SMTP_USER not set")
    message = EmailMessage()
    message["From"] = sender
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    use_tls = os.getenv("SMTP_USE_TLS", "true").strip().lower() not in (
        "0", "false", "no", "off",
    )
    with smtplib.SMTP(host, port, timeout=20) as smtp:
        if use_tls:
            smtp.starttls()
        if user:
            smtp.login(user, password)
        smtp.send_message(message)


def _send_sms_sync(to: str, body: str) -> None:
    webhook = os.getenv("SMS_WEBHOOK_URL", "").strip()
    if webhook:
        request = urllib.request.Request(
            webhook,
            data=json.dumps({"to": to, "message": body}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        token = os.getenv("SMS_WEBHOOK_TOKEN", "").strip()
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request, timeout=20) as response:
            if response.status >= 300:
                raise RuntimeError(f"SMS webhook HTTP {response.status}")
        return
    sid = os.environ["TWILIO_ACCOUNT_SID"].strip()
    auth = base64.b64encode(
        f"{sid}:{os.environ['TWILIO_AUTH_TOKEN']}".encode()
    ).decode()
    data = urllib.parse.urlencode(
        {"From": os.environ["TWILIO_FROM"].strip(), "To": to, "Body": body}
    ).encode()
    request = urllib.request.Request(
        f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
        data=data,
        headers={
            "Authorization": f"Basic {auth}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            if response.status >= 300:
                raise RuntimeError(f"Twilio HTTP {response.status}")
    except urllib.error.HTTPError as exc:
        # Body may echo account details; status only.
        raise RuntimeError(f"Twilio HTTP {exc.code}") from exc


async def _record(session, **fields) -> bool:
    """Insert one log row; False if dedupe_key already exists."""
    session.add(NotificationLog(**fields))
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        return False
    return True


async def _deliver(session, *, show, recipient, channel, kind, subject, body, event_key):
    if channel == "email":
        destination = recipient.email
        if not email_configured():
            status, detail = "skipped", "email not configured (SMTP_HOST unset)"
        else:
            try:
                await asyncio.to_thread(_send_email_sync, destination, subject, body)
                status, detail = "sent", None
            except Exception as exc:  # provider failure never blocks go-live
                status, detail = "failed", f"{type(exc).__name__}: {exc}"[:300]
    else:
        destination = recipient.phone
        if not destination:
            status, detail = "skipped", "no phone number saved"
        elif not sms_configured():
            status, detail = "skipped", "sms not configured (Twilio/webhook env unset)"
        else:
            try:
                await asyncio.to_thread(_send_sms_sync, destination, body)
                status, detail = "sent", None
            except Exception as exc:
                status, detail = "failed", f"{type(exc).__name__}: {exc}"[:300]
    await _record(
        session,
        show_id=show.id,
        recipient_id=recipient.id,
        channel=channel,
        kind=kind,
        status=status,
        destination_masked=mask_destination(channel, destination),
        detail=detail,
        dedupe_key=f"{event_key}:{recipient.id}:{channel}:{kind}",
    )
    return status


async def dispatch_live_notifications(show_id, session_factory=None) -> dict:
    """Notify followers + seller once for this go-live. Idempotent."""
    factory = session_factory or AsyncSessionLocal
    try:
        show_uuid = uuid.UUID(str(show_id))
    except (TypeError, ValueError):
        return {"claimed": False, "reason": "bad show id"}
    async with factory() as session:
        show = await session.get(Show, show_uuid)
        if show is None or show.status != ShowStatus.LIVE:
            return {"claimed": False, "reason": "show not live"}
        # Atomic claim: only the first dispatch for this run sends.
        now = datetime.now(timezone.utc)
        result = await session.execute(
            update(Show)
            .where(Show.id == show_uuid, Show.live_notified_at.is_(None))
            .values(live_notified_at=now)
        )
        await session.commit()
        if not result.rowcount:
            return {"claimed": False, "reason": "already notified"}
        await session.refresh(show)
        seller_profile = await session.get(SellerProfile, show.seller_id)
        seller = await session.get(User, show.seller_id)
        store = seller_profile.store_name if seller_profile else "A ShopOn seller"
        follower_ids = (
            await session.scalars(
                select(SellerFollow.follower_id).where(
                    SellerFollow.seller_id == show.seller_id
                )
            )
        ).all()
        followers = []
        if follower_ids:
            followers = (
                await session.scalars(
                    select(User).where(
                        User.id.in_(follower_ids), User.is_active.is_(True)
                    )
                )
            ).all()
        link = _show_link(show.id)
        event_key = f"live:{show.id}:{now.isoformat()}"
        counts = {"sent": 0, "skipped": 0, "failed": 0}
        for follower in followers:
            if follower.id == show.seller_id:
                continue
            subject = f"{store} is live on ShopOn: {show.title}"
            body = (
                f"Hi {follower.display_name},\n\n{store} just went live "
                f"on ShopOn with \"{show.title}\".\nJoin the live show: {link}\n\n"
                "You are getting this because you follow this seller. "
                "Manage notifications in Account settings."
            )
            if follower.notify_email_live:
                counts[await _deliver(
                    session, show=show, recipient=follower, channel="email",
                    kind="follower_live", subject=subject, body=body,
                    event_key=event_key,
                )] += 1
            if follower.notify_sms_live:
                counts[await _deliver(
                    session, show=show, recipient=follower, channel="sms",
                    kind="follower_live", subject=subject,
                    body=f"ShopOn: {store} is live now - {show.title}. Join: {link}",
                    event_key=event_key,
                )] += 1
        if seller is not None and seller.is_active:
            subject = f"You're live on ShopOn: {show.title}"
            body = (
                f"Hi {seller.display_name},\n\nYour show \"{show.title}\" is "
                f"live on ShopOn. {len(followers)} follower(s) were notified "
                f"per their preferences.\nYour live room: {link}"
            )
            channels = []
            if seller.notify_email_live:
                channels.append("email")
            if seller.notify_sms_live:
                channels.append("sms")
            if not channels:
                await _record(
                    session, show_id=show.id, recipient_id=seller.id,
                    channel="email", kind="seller_live", status="skipped",
                    destination_masked=mask_destination("email", seller.email),
                    detail="seller notification preferences are off",
                    dedupe_key=f"{event_key}:{seller.id}:email:seller_live",
                )
                counts["skipped"] += 1
            for channel in channels:
                counts[await _deliver(
                    session, show=show, recipient=seller, channel=channel,
                    kind="seller_live", subject=subject,
                    body=body if channel == "email"
                    else f"ShopOn: you're live - {show.title}. {link}",
                    event_key=event_key,
                )] += 1
        await session.commit()
        return {"claimed": True, "followers": len(followers), **counts}


def enqueue_live_notifications(show_id) -> str:
    """Fire-and-forget dispatch; never blocks or fails go-live.

    Normal mode: Celery task. Free single-service mode (no worker):
    in-process asyncio task, same dispatch code.
    """
    try:
        if FREE_SINGLE_SERVICE or redis_mode_setting() == "memory":
            asyncio.get_running_loop().create_task(
                dispatch_live_notifications(show_id)
            )
            return "in-process"
        from app.celery_app import celery_app

        celery_app.send_task(
            "app.tasks.send_live_notifications", args=[str(show_id)]
        )
        return "celery"
    except Exception:
        logger.exception("Could not enqueue live notifications for %s", show_id)
        # Last resort: try in-process so a dead broker does not lose it.
        try:
            asyncio.get_running_loop().create_task(
                dispatch_live_notifications(show_id)
            )
            return "in-process-fallback"
        except Exception:
            logger.exception("Live notification fallback failed for %s", show_id)
            return "failed"


# --- Follow API -------------------------------------------------------
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_authenticated_user

router = APIRouter(prefix="/api/sellers", tags=["follows"])


async def _get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


def _caller_id(payload: dict) -> uuid.UUID:
    try:
        return uuid.UUID(str(payload.get("sub") or ""))
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Invalid authenticated user") from exc


async def _follow_state(db: AsyncSession, seller_id: uuid.UUID, caller_id) -> dict:
    count = int(
        await db.scalar(
            select(func.count()).select_from(SellerFollow).where(
                SellerFollow.seller_id == seller_id
            )
        )
        or 0
    )
    following = False
    if caller_id is not None:
        following = (
            await db.get(SellerFollow, (caller_id, seller_id)) is not None
        )
    return {
        "seller_id": str(seller_id),
        "following": following,
        "follower_count": count,
    }


@router.get("/{seller_id}/follow")
async def follow_status(
    seller_id: str,
    payload: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(_get_db),
) -> dict:
    try:
        seller_uuid = uuid.UUID(seller_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Seller not found") from exc
    if await db.get(SellerProfile, seller_uuid) is None:
        raise HTTPException(status_code=404, detail="Seller not found")
    return await _follow_state(db, seller_uuid, _caller_id(payload))


@router.post("/{seller_id}/follow")
async def toggle_follow(
    seller_id: str,
    payload: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(_get_db),
) -> dict:
    """Toggle following a seller; followers get go-live alerts."""
    try:
        seller_uuid = uuid.UUID(seller_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Seller not found") from exc
    caller_id = _caller_id(payload)
    if caller_id == seller_uuid:
        raise HTTPException(status_code=409, detail="You cannot follow yourself")
    if await db.get(SellerProfile, seller_uuid) is None:
        raise HTTPException(status_code=404, detail="Seller not found")
    existing = await db.get(SellerFollow, (caller_id, seller_uuid))
    if existing is not None:
        await db.execute(
            delete(SellerFollow).where(
                SellerFollow.follower_id == caller_id,
                SellerFollow.seller_id == seller_uuid,
            )
        )
    else:
        db.add(SellerFollow(follower_id=caller_id, seller_id=seller_uuid))
    await db.commit()
    return await _follow_state(db, seller_uuid, caller_id)

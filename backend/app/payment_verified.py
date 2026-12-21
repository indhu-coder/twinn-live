"""Self-healing payment-verified gate.

Bidding Lua checks a Redis flag buyer:payment-verified:{id}. That flag
was only set at register/reset/payment-setup, so recreating the Redis
database (Upstash free-tier delete+recreate) silently blocked every
existing/demo buyer with verified_payment_method_required even though
their verified payment method still exists in Postgres.

In PAYMENTS_DEMO_MODE there is NO payment verification at all:
bidding/Buy Now never require a flag or method and no verification
message is shown. Real mode only: ensure_payment_verified() re-arms
the flag from the DB. Chat/video never depend on this gate.
"""
import logging
import os
import uuid
from datetime import datetime, timezone

from sqlalchemy import select

from app.db import AsyncSessionLocal
from app.models import PaymentMethod, SellerProfile, User

logger = logging.getLogger(__name__)


def payments_demo_mode() -> bool:
    return os.getenv("PAYMENTS_DEMO_MODE", "").strip().lower() == "true"


async def ensure_payment_verified(user_id, redis=None) -> bool:
    """Return True when buyer may bid.

    Demo mode: always True, no flag/method/DB check. Real mode:
    re-arm the Redis flag from the DB verified method.
    """
    if payments_demo_mode():
        return True
    uid = uuid.UUID(str(user_id))
    try:
        async with AsyncSessionLocal() as session:
            user = await session.get(User, uid)
            if user is None or not user.is_active:
                return False
            method = await session.scalar(
                select(PaymentMethod).where(
                    PaymentMethod.user_id == uid,
                    PaymentMethod.verified.is_(True),
                )
            )
            if method is None:
                return False
    except Exception:
        logger.exception("ensure_payment_verified DB check failed for %s", uid)
        return False
    if redis is not None:
        try:
            await redis.set(f"buyer:payment-verified:{uid}", "1")
        except Exception:
            logger.warning("Could not re-arm payment flag for %s", uid)
            return False
    return True

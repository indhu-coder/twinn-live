import uuid
from datetime import datetime, timezone
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_authenticated_user
from app.db import AsyncSessionLocal
from app.models import PaymentMethod, User
from app.payments import (
    PROVIDER_CURRENCY,
    PaymentGateway,
    PaymentGatewayConfigurationError,
    PaymentGatewayError,
    Provider,
)


router = APIRouter(prefix="/api/payments")


async def get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


class SetupMethodRequest(BaseModel):
    provider: Literal["razorpay", "stripe"]
    setup_reference: str = Field(min_length=8, max_length=255)


@router.post("/setup-method", status_code=status.HTTP_201_CREATED)
async def setup_method(
    body: SetupMethodRequest,
    request: Request,
    user: dict = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    try:
        user_id = uuid.UUID(str(user["sub"]))
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="Invalid authenticated user") from exc

    account = await db.get(User, user_id)
    if account is None or not account.is_active:
        raise HTTPException(status_code=401, detail="User account is unavailable")

    provider: Provider = body.provider
    currency = PROVIDER_CURRENCY[provider]
    gateway: PaymentGateway = request.app.state.payment_gateway
    try:
        verified = await gateway.verify_setup_reference(provider, body.setup_reference)
    except PaymentGatewayConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=400, detail="Payment provider did not verify the setup reference"
        ) from exc
    except httpx.RequestError as exc:
        raise HTTPException(status_code=503, detail="Payment provider is unavailable") from exc
    except PaymentGatewayError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = await db.scalar(
        select(PaymentMethod).where(
            PaymentMethod.provider == provider,
            PaymentMethod.provider_payment_method_id == verified.payment_method_id,
        )
    )
    if existing is not None and existing.user_id != user_id:
        raise HTTPException(status_code=409, detail="Payment method is already linked to another account")

    await db.execute(
        update(PaymentMethod)
        .where(PaymentMethod.user_id == user_id, PaymentMethod.currency == currency)
        .values(is_default=False)
    )
    if existing is None:
        existing = PaymentMethod(
            user_id=user_id,
            provider=provider,
            provider_customer_id=verified.customer_id,
            provider_payment_method_id=verified.payment_method_id,
            currency=currency,
            verified=True,
            is_default=True,
            verified_at=datetime.now(timezone.utc),
        )
        db.add(existing)
    else:
        existing.provider_customer_id = verified.customer_id
        existing.verified = True
        existing.is_default = True
        existing.verified_at = datetime.now(timezone.utc)

    await db.commit()
    await request.app.state.redis.set(f"buyer:payment-verified:{user_id}", "1")
    return {"status": "verified", "provider": provider, "currency": currency}

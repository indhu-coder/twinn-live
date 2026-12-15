import hashlib
import hmac
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.db import AsyncSessionLocal
from app.models import KycStatus, PaymentMethod, SellerProfile, User


logger = logging.getLogger(__name__)

bearer_scheme = HTTPBearer(auto_error=False)
router = APIRouter(prefix="/auth", tags=["authentication"])

PASSWORD_HASH_ROUNDS = 310_000
DEMO_PASSWORD = "Pass1234!"

_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class LoginRequest(BaseModel):
    email: str
    password: str


class RegisterRequest(BaseModel):
    email: str
    password: str
    display_name: str
    role: Literal["buyer", "seller"]

    @field_validator("email", mode="before")
    @classmethod
    def _validate_email(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Enter a valid email address")
        email = value.strip().lower()
        if len(email) > 320 or not _EMAIL_PATTERN.match(email):
            raise ValueError("Enter a valid email address")
        return email

    @field_validator("password", mode="before")
    @classmethod
    def _validate_password(cls, value: object) -> str:
        if not isinstance(value, str) or len(value) < 8:
            raise ValueError("Password must be at least 8 characters")
        return value

    @field_validator("display_name", mode="before")
    @classmethod
    def _validate_display_name(cls, value: object) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Enter your display name")
        display_name = value.strip()
        if len(display_name) > 120:
            raise ValueError("Display name must be 120 characters or fewer")
        return display_name


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PASSWORD_HASH_ROUNDS
    )
    return f"pbkdf2_sha256${PASSWORD_HASH_ROUNDS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, password_hash: str | None) -> bool:
    if not password_hash:
        return False
    try:
        algorithm, rounds_text, salt_hex, digest_hex = password_hash.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        rounds = int(rounds_text)
        if rounds != PASSWORD_HASH_ROUNDS:
            return False
        salt = bytes.fromhex(salt_hex)
        expected_digest = bytes.fromhex(digest_hex)
    except (ValueError, TypeError):
        return False

    actual_digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, rounds
    )
    return hmac.compare_digest(actual_digest, expected_digest)


def create_access_token(user_id: str) -> str:
    secret = os.getenv("JWT_SECRET")
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured",
        )
    expires_at = datetime.now(timezone.utc) + timedelta(hours=1)
    return jwt.encode(
        {"sub": user_id, "exp": expires_at},
        secret,
        algorithm=os.getenv("JWT_ALGORITHM", "HS256"),
    )


def _auth_response(
    user_id: uuid.UUID,
    email: str,
    display_name: str,
    role: str,
    access_token: str | None = None,
) -> dict[str, object]:
    return {
        "access_token": access_token or create_access_token(str(user_id)),
        "token_type": "bearer",
        "user": {
            "id": str(user_id),
            "email": email,
            "display_name": display_name,
            "role": role,
        },
    }


def _payments_demo_mode() -> bool:
    # Same opt-in payments.py checks before allowing a fake capture.
    return os.getenv("PAYMENTS_DEMO_MODE", "").strip().lower() == "true"


async def _unique_store_name(session, display_name: str, attempt: int = 0) -> str:
    """Derive a store name from the display name, suffixing collisions.

    Deterministic: "<name> Store", then "<name> Store 2", " 3", ...
    ``attempt`` offsets the suffix when retrying after a uniqueness race.
    """
    base = f"{display_name} Store"[:160].rstrip()
    suffix_number = 1 + attempt
    while True:
        candidate = base if suffix_number == 1 else f"{base[:150].rstrip()} {suffix_number}"
        existing = await session.scalar(
            select(SellerProfile.user_id).where(SellerProfile.store_name == candidate)
        )
        if existing is None:
            return candidate
        suffix_number += 1


@router.post("/login")
async def login(body: LoginRequest) -> dict[str, object]:
    async with AsyncSessionLocal() as session:
        user = await session.scalar(
            select(User).where(User.email == body.email.strip().lower())
        )
        if user is None or not user.is_active or not verify_password(
            body.password, user.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            )

        seller_profile = await session.scalar(
            select(SellerProfile.user_id).where(SellerProfile.user_id == user.id)
        )
        return _auth_response(
            user.id,
            user.email,
            user.display_name,
            "seller" if seller_profile is not None else "buyer",
        )


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(body: RegisterRequest, request: Request) -> dict[str, object]:
    """Create a buyer or seller account and sign it in (same shape as login).

    Prototype demo mode (PAYMENTS_DEMO_MODE=true) only: a new buyer also
    gets a verified demo payment method (pay_demo_*/cus_demo_* placeholder
    IDs, the pattern payments.py fake-captures in demo mode) plus the
    Redis buyer:payment-verified flag bidding requires, so a freshly
    signed-up buyer can bid and settle in the local walkthrough. With
    demo mode off, no fake payment method or flag is created — the buyer
    must complete real payment setup before bidding.

    Sellers get a SellerProfile with kyc_status=pending. Scheduling a
    show currently only requires a SellerProfile (shows.schedule_show
    does not gate on KYC), so a new seller can schedule right away; real
    KYC approval is still outstanding work before any production use.
    """
    demo_mode = _payments_demo_mode()
    password_hash = hash_password(body.password)

    # Mint the token up front so a missing JWT_SECRET fails before any
    # row is written (otherwise the account would exist but sign-up
    # would report failure, and a retry would hit "already exists").
    user_id = uuid.uuid4()
    access_token = create_access_token(str(user_id))

    async with AsyncSessionLocal() as session:
        existing = await session.scalar(
            select(User.id).where(User.email == body.email)
        )
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists. Try logging in instead.",
            )

        # Retry loop only absorbs a store-name uniqueness race between
        # the collision check and commit; an email race becomes a 409.
        for attempt in range(5):
            user = User(
                id=user_id,
                email=body.email,
                display_name=body.display_name,
                password_hash=password_hash,
                is_active=True,
            )
            session.add(user)
            if body.role == "seller":
                session.add(
                    SellerProfile(
                        user_id=user_id,
                        store_name=await _unique_store_name(
                            session, body.display_name, attempt
                        ),
                        kyc_status=KycStatus.PENDING,
                    )
                )
            elif demo_mode:
                session.add(
                    PaymentMethod(
                        user_id=user_id,
                        provider="razorpay",
                        provider_customer_id=f"cus_demo_{user_id.hex}",
                        provider_payment_method_id=f"pay_demo_{user_id.hex}",
                        currency="INR",
                        verified=True,
                        is_default=True,
                        verified_at=datetime.now(timezone.utc),
                    )
                )
            try:
                await session.commit()
                break
            except IntegrityError:
                await session.rollback()
                duplicate = await session.scalar(
                    select(User.id).where(User.email == body.email)
                )
                if duplicate is not None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="An account with this email already exists. Try logging in instead.",
                    ) from None
                if attempt == 4:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Could not create the account. Please try again.",
                    ) from None

    if body.role == "buyer" and demo_mode:
        # Best-effort, mirroring scripts/seed_demo.py: the account and
        # demo payment method are already committed, so a Redis outage
        # must not fail sign-up. Bidding stays blocked until the flag
        # is set (re-registering is not possible; payment setup via the
        # API also sets it).
        redis = getattr(request.app.state, "redis", None)
        try:
            if redis is None:
                raise RuntimeError("Redis client is not configured")
            await redis.set(f"buyer:payment-verified:{user_id}", "1")
        except Exception as exc:  # noqa: BLE001 - best-effort by design
            logger.warning(
                "Registered demo buyer %s but could not set the Redis "
                "payment-verified flag (%s); bidding will be rejected "
                "until Redis is running and payment setup is completed.",
                user_id,
                exc,
            )

    return _auth_response(
        user_id, body.email, body.display_name, body.role, access_token
    )


def decode_access_token(token: str) -> dict:
    secret = os.getenv("JWT_SECRET")
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured",
        )

    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[os.getenv("JWT_ALGORITHM", "HS256")],
            options={"require": ["sub"]},
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    return payload


async def get_authenticated_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return decode_access_token(credentials.credentials)

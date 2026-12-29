import base64
import binascii
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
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
_USERNAME_PATTERN = re.compile(r"^[a-z0-9_]{3,30}$")

# Notification toggle keys the account UI may store. Anything else is
# rejected on write and dropped on read, so the JSON column can never
# accumulate arbitrary client-supplied keys.
NOTIFICATION_PREF_KEYS = frozenset(
    {
        "push",
        "challenges",
        "followed_users",
        "offers",
        "pre_bids",
        "purchases",
        "recommendations",
        "referrals",
        "rewards",
        "saved_content",
        "social_activity",
        "seller_auctions",
        "seller_orders",
        "seller_promote",
        "seller_promotional",
        "seller_guidance",
        "seller_shows",
        "general_promotional",
    }
)


def parse_notification_prefs(raw: str | None) -> dict[str, bool]:
    """Stored JSON text -> {allowlisted key: bool}. Never raises:
    a corrupt/legacy value reads back as no preferences set."""
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {
        key: value
        for key, value in parsed.items()
        if key in NOTIFICATION_PREF_KEYS and isinstance(value, bool)
    }


class LoginRequest(BaseModel):
    email: str
    password: str


class GoogleLoginRequest(BaseModel):
    id_token: str
    # Role applies only when Google creates a brand-new account
    # (chosen on the Sign up tab); existing accounts keep their role.
    role: Literal["buyer", "seller"] = "buyer"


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


def validate_avatar_url(value: object, field: str = "avatar_url") -> str | None:
    """Avatar/cover URL: http(s) image, or our own uploaded-avatar path.

    Empty/None clears the picture (initials/blank fallback). Anything
    else (javascript:, data:, relative junk) is rejected. Cover
    images reuse the same rules (and the same upload directory).
    """
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a string URL")
    value = value.strip()
    if not value:
        return None
    if len(value) > 2048:
        raise ValueError(f"{field} is too long")
    if value.startswith(("https://", "http://", "/uploads/avatars/")):
        return value
    raise ValueError(f"{field} must start with http://, https:// or /uploads/avatars/")


class UpdateProfileRequest(BaseModel):
    display_name: str | None = None
    username: str | None = None
    bio: str | None = None
    cover_url: str | None = None
    avatar_url: str | None = None
    phone: str | None = None
    notify_email_live: bool | None = None
    notify_sms_live: bool | None = None
    # Partial updates merge into the stored preferences (PATCH
    # semantics per toggle); sending null clears them all.
    notification_prefs: dict[str, bool] | None = None

    @field_validator("username", mode="before")
    @classmethod
    def _validate_username(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Username must be 3-30 lowercase letters, numbers or underscores")
        username = value.strip().lower()
        if not username:
            return None
        if not _USERNAME_PATTERN.fullmatch(username):
            raise ValueError("Username must be 3-30 lowercase letters, numbers or underscores")
        return username

    @field_validator("bio", mode="before")
    @classmethod
    def _validate_bio(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Bio must be text")
        if len(value) > 750:
            raise ValueError("Bio must be 750 characters or fewer")
        return value.strip() or None

    @field_validator("cover_url", mode="before")
    @classmethod
    def _validate_cover(cls, value: object) -> str | None:
        return validate_avatar_url(value, field="cover_url")

    @field_validator("notification_prefs", mode="before")
    @classmethod
    def _validate_notification_prefs(cls, value: object) -> dict[str, bool] | None:
        if value is None:
            return None
        if not isinstance(value, dict):
            raise ValueError("notification_prefs must be an object of true/false toggles")
        unknown = sorted(str(key) for key in value if key not in NOTIFICATION_PREF_KEYS)
        if unknown:
            raise ValueError(f"Unknown notification preference: {', '.join(unknown)}")
        for key, toggle in value.items():
            if not isinstance(toggle, bool):
                raise ValueError(f"notification_prefs.{key} must be true or false")
        return dict(value)

    @field_validator("phone", mode="before")
    @classmethod
    def _validate_phone(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Enter a valid phone number")
        phone = re.sub(r"[\s()-]", "", value.strip())
        if not phone:
            return None
        if not re.fullmatch(r"\+?\d{8,15}", phone):
            raise ValueError("Phone must be 8-15 digits, e.g. +919876543210")
        return phone if phone.startswith("+") else f"+{phone}"

    @field_validator("display_name", mode="before")
    @classmethod
    def _validate_display_name(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Enter your display name")
        value = value.strip()
        if len(value) > 120:
            raise ValueError("Display name must be 120 characters or fewer")
        return value

    @field_validator("avatar_url", mode="before")
    @classmethod
    def _validate_avatar(cls, value: object) -> str | None:
        return validate_avatar_url(value)


class AvatarUploadRequest(BaseModel):
    # Base64 JSON instead of multipart: no python-multipart dependency,
    # and the web file picker / native URL fallback both fit this shape.
    content_type: str
    data_base64: str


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


def _username_for(user: User) -> str:
    """Chosen handle, or the email prefix until one is picked."""
    return user.username or user.email.split("@", 1)[0]


def _user_payload(user: User, role: str) -> dict[str, object]:
    return {
        "id": str(user.id),
        "email": user.email,
        "display_name": user.display_name,
        "username": _username_for(user),
        "bio": user.bio,
        "cover_url": user.cover_url,
        "role": role,
        "avatar_url": user.avatar_url,
        "is_admin": bool(user.is_admin),
        "phone": user.phone,
        "notify_email_live": bool(user.notify_email_live),
        "notify_sms_live": bool(user.notify_sms_live),
        "notification_prefs": parse_notification_prefs(user.notification_prefs),
        # Configured-or-not only, so Account can be honest about
        # whether email/SMS can actually send yet. Never values.
        "email_notifications_configured": bool(os.getenv("SMTP_HOST", "").strip()),
        "sms_notifications_configured": bool(
            os.getenv("SMS_WEBHOOK_URL", "").strip()
            or (
                os.getenv("TWILIO_ACCOUNT_SID", "").strip()
                and os.getenv("TWILIO_AUTH_TOKEN", "").strip()
                and os.getenv("TWILIO_FROM", "").strip()
            )
        ),
    }


def _role_for(user: User, has_seller_profile: bool) -> str:
    if user.is_admin:
        return "admin"
    return "seller" if has_seller_profile else "buyer"


def _auth_response(
    user_id: uuid.UUID,
    email: str,
    display_name: str,
    role: str,
    access_token: str | None = None,
    avatar_url: str | None = None,
    is_admin: bool = False,
    phone: str | None = None,
    notify_email_live: bool = True,
    notify_sms_live: bool = False,
    username: str | None = None,
    bio: str | None = None,
    cover_url: str | None = None,
    notification_prefs: dict[str, bool] | None = None,
) -> dict[str, object]:
    return {
        "access_token": access_token or create_access_token(str(user_id)),
        "token_type": "bearer",
        "user": {
            "id": str(user_id),
            "email": email,
            "display_name": display_name,
            "username": username or email.split("@", 1)[0],
            "bio": bio,
            "cover_url": cover_url,
            "role": role,
            "avatar_url": avatar_url,
            "is_admin": bool(is_admin),
            "phone": phone,
            "notify_email_live": bool(notify_email_live),
            "notify_sms_live": bool(notify_sms_live),
            "notification_prefs": notification_prefs or {},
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
async def login(body: LoginRequest, request: Request) -> dict[str, object]:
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
        # Re-arm Redis payment flag lost on Redis DB recreate.
        from app.payment_verified import ensure_payment_verified
        await ensure_payment_verified(
            user.id, getattr(request.app.state, "redis", None)
        )
        return _auth_response(
            user.id,
            user.email,
            user.display_name,
            _role_for(user, seller_profile is not None),
            avatar_url=user.avatar_url,
            is_admin=bool(user.is_admin),
            phone=user.phone,
            notify_email_live=bool(user.notify_email_live),
            notify_sms_live=bool(user.notify_sms_live),
            username=user.username,
            bio=user.bio,
            cover_url=user.cover_url,
            notification_prefs=parse_notification_prefs(user.notification_prefs),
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


# --- Google sign-in -------------------------------------------------
# The app sends a Google ID token; the backend verifies signature
# (Google JWKS), audience (GOOGLE_CLIENT_ID), issuer and expiry, then
# find-or-creates the ShopOn user and issues the normal ShopOn JWT.
# No Google secret is needed for ID-token verification, and none is
# ever accepted from the client.

_GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
_google_jwks_client = None


def _google_client_ids() -> list[str]:
    raw = os.getenv("GOOGLE_CLIENT_ID", "")
    return [part.strip() for part in raw.split(",") if part.strip()]


def _verify_google_id_token(id_token: str) -> dict:
    """Verify a Google ID token, returning its claims.

    Raises HTTPException: 503 when Google login is not configured on
    the backend, 401 for any invalid/expired/wrong-audience token.
    Split out so tests can mock Google without network calls.
    """
    global _google_jwks_client
    client_ids = _google_client_ids()
    if not client_ids:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google login setup pending. Use email login or the Demo tab for now.",
        )
    if not id_token or len(id_token) > 8192:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google sign-in failed. Please try again.",
        )
    try:
        if _google_jwks_client is None:
            _google_jwks_client = jwt.PyJWKClient(_GOOGLE_JWKS_URL)
        signing_key = _google_jwks_client.get_signing_key_from_jwt(id_token)
        claims = jwt.decode(
            id_token,
            signing_key.key,
            algorithms=["RS256"],
            audience=client_ids,
            issuer=["accounts.google.com", "https://accounts.google.com"],
            options={"require": ["sub", "aud", "iss", "exp"]},
        )
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - any verify failure is a 401
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google sign-in failed. Please try again.",
        ) from exc
    return claims


@router.post("/google")
async def google_login(body: GoogleLoginRequest, request: Request) -> dict[str, object]:
    claims = _verify_google_id_token(body.id_token.strip())
    email = str(claims.get("email") or "").strip().lower()
    email_verified = claims.get("email_verified")
    if not email or not _EMAIL_PATTERN.match(email):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account has no usable email address.",
        )
    if email_verified is not True and str(email_verified).lower() != "true":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google email is not verified. Verify it with Google, then try again.",
        )
    display_name = str(claims.get("name") or "").strip()[:120] or email.split("@", 1)[0]
    picture = str(claims.get("picture") or "").strip()
    avatar_url = picture if picture.startswith("https://") and len(picture) <= 2048 else None
    demo_mode = _payments_demo_mode()

    async with AsyncSessionLocal() as session:
        user = await session.scalar(select(User).where(User.email == email))
        if user is not None:
            # Existing account (email/password or earlier Google):
            # link by verified email, keep role/password untouched.
            if not user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="This account is not active.",
                )
            if avatar_url and not user.avatar_url:
                user.avatar_url = avatar_url
                await session.commit()
                await session.refresh(user)
            seller_profile = await session.scalar(
                select(SellerProfile.user_id).where(SellerProfile.user_id == user.id)
            )
            from app.payment_verified import ensure_payment_verified
            await ensure_payment_verified(
                user.id, getattr(request.app.state, "redis", None)
            )
            return _auth_response(
                user.id,
                user.email,
                user.display_name,
                _role_for(user, seller_profile is not None),
                avatar_url=user.avatar_url,
                is_admin=bool(user.is_admin),
                phone=user.phone,
                notify_email_live=bool(user.notify_email_live),
                notify_sms_live=bool(user.notify_sms_live),
                username=user.username,
                bio=user.bio,
                cover_url=user.cover_url,
                notification_prefs=parse_notification_prefs(user.notification_prefs),
            )

        # New Google account: no password (password_hash stays null,
        # so email/password login cannot be used until one is set).
        user_id = uuid.uuid4()
        access_token = create_access_token(str(user_id))
        for attempt in range(5):
            user = User(
                id=user_id,
                email=email,
                display_name=display_name,
                password_hash=None,
                avatar_url=avatar_url,
                is_active=True,
            )
            session.add(user)
            if body.role == "seller":
                session.add(
                    SellerProfile(
                        user_id=user_id,
                        store_name=await _unique_store_name(session, display_name, attempt),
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
                    select(User).where(User.email == email)
                )
                if duplicate is not None:
                    # Lost a create race: sign in as the winner.
                    seller_profile = await session.scalar(
                        select(SellerProfile.user_id).where(
                            SellerProfile.user_id == duplicate.id
                        )
                    )
                    return _auth_response(
                        duplicate.id,
                        duplicate.email,
                        duplicate.display_name,
                        _role_for(duplicate, seller_profile is not None),
                        avatar_url=duplicate.avatar_url,
                        is_admin=bool(duplicate.is_admin),
                    )
                if attempt == 4:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Could not create the account. Please try again.",
                    ) from None

    if body.role == "buyer" and demo_mode:
        redis = getattr(request.app.state, "redis", None)
        try:
            if redis is None:
                raise RuntimeError("Redis client is not configured")
            await redis.set(f"buyer:payment-verified:{user_id}", "1")
        except Exception as exc:  # noqa: BLE001 - best-effort, mirrors register
            logger.warning(
                "Google demo buyer %s created but Redis payment flag failed (%s)",
                user_id,
                exc,
            )
    return _auth_response(
        user_id, email, display_name, body.role, access_token, avatar_url=avatar_url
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


# --- Profile picture / profile -------------------------------------
# Uploaded avatars live under backend/uploads/avatars and are served
# by the StaticFiles mount in app.main at /uploads. The directory is
# runtime state (gitignored), never packaged in zips.

AVATAR_UPLOAD_DIR = (
    Path(__file__).resolve().parent.parent / "uploads" / "avatars"
)
AVATAR_MAX_BYTES = 2 * 1024 * 1024
# content_type -> (extension, magic-byte prefixes). Magic is checked
# against the decoded bytes so a renamed script cannot pose as an image.
_AVATAR_TYPES: dict[str, tuple[str, tuple[bytes, ...]]] = {
    "image/png": ("png", (b"\x89PNG\r\n\x1a\n",)),
    "image/jpeg": ("jpg", (b"\xff\xd8\xff",)),
    "image/gif": ("gif", (b"GIF87a", b"GIF89a")),
    "image/webp": ("webp", (b"RIFF",)),  # + WEBP tag checked below
}


async def _current_user(payload: dict) -> User:
    try:
        user_id = uuid.UUID(str(payload.get("sub") or ""))
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Invalid authenticated user") from exc
    async with AsyncSessionLocal() as session:
        user = await session.get(User, user_id)
        if user is None or not user.is_active:
            raise HTTPException(status_code=401, detail="Invalid authenticated user")
        session.expunge(user)
        return user


async def _profile_payload(user: User) -> dict[str, object]:
    async with AsyncSessionLocal() as session:
        seller_profile = await session.scalar(
            select(SellerProfile.user_id).where(SellerProfile.user_id == user.id)
        )
    return {"user": _user_payload(user, _role_for(user, seller_profile is not None))}


@router.get("/me")
async def get_me(payload: dict = Depends(get_authenticated_user)) -> dict[str, object]:
    return await _profile_payload(await _current_user(payload))


@router.post("/become-seller")
async def become_seller(
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    """Upgrade a buyer account to seller (idempotent).

    Role is derived from having a SellerProfile, so becoming a seller
    is creating that profile; email/password/role history are
    untouched and the same login keeps working. Sellers keep buyer
    abilities (bidding/buying in other sellers' shows — only bidding
    on their own item is blocked). Admin accounts are unchanged.
    """
    current = await _current_user(payload)
    if current.is_admin:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Admin accounts cannot become sellers.",
        )
    for attempt in range(5):
        async with AsyncSessionLocal() as session:
            existing = await session.scalar(
                select(SellerProfile.user_id).where(
                    SellerProfile.user_id == current.id
                )
            )
            if existing is not None:
                break
            session.add(
                SellerProfile(
                    user_id=current.id,
                    store_name=await _unique_store_name(
                        session, current.display_name, attempt
                    ),
                    kyc_status=KycStatus.PENDING,
                )
            )
            try:
                await session.commit()
                break
            except IntegrityError:
                # Store-name race (retry with next suffix) or a
                # concurrent become-seller created the profile first
                # (next loop sees it and returns seller).
                await session.rollback()
                if attempt == 4:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Could not set up your seller account. Please try again.",
                    ) from None
    return await _profile_payload(current)


@router.patch("/me")
async def update_me(
    body: UpdateProfileRequest,
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    current = await _current_user(payload)
    fields = body.model_fields_set
    async with AsyncSessionLocal() as session:
        user = await session.get(User, current.id)
        if "display_name" in fields and body.display_name is not None:
            user.display_name = body.display_name
        if "username" in fields:
            if body.username is not None and body.username != user.username:
                taken = await session.scalar(
                    select(User.id).where(
                        User.username == body.username, User.id != user.id
                    )
                )
                if taken is not None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="That username is already taken",
                    )
            user.username = body.username
        if "bio" in fields:
            user.bio = body.bio
        if "cover_url" in fields:
            user.cover_url = body.cover_url
        if "avatar_url" in fields:
            user.avatar_url = body.avatar_url
        if "phone" in fields:
            user.phone = body.phone
        if "notify_email_live" in fields and body.notify_email_live is not None:
            user.notify_email_live = body.notify_email_live
        if "notify_sms_live" in fields and body.notify_sms_live is not None:
            user.notify_sms_live = body.notify_sms_live
        if "notification_prefs" in fields:
            if body.notification_prefs is None:
                user.notification_prefs = None
            else:
                merged = parse_notification_prefs(user.notification_prefs)
                merged.update(body.notification_prefs)
                user.notification_prefs = json.dumps(merged, sort_keys=True)
        try:
            await session.commit()
        except IntegrityError as exc:
            # Username uniqueness race between the check above and
            # commit; the pre-check handles the normal conflict.
            await session.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="That username is already taken",
            ) from exc
        await session.refresh(user)
        session.expunge(user)
    return await _profile_payload(user)


@router.post("/me/avatar")
async def upload_avatar(
    body: AvatarUploadRequest,
    payload: dict = Depends(get_authenticated_user),
) -> dict[str, object]:
    current = await _current_user(payload)
    spec = _AVATAR_TYPES.get(body.content_type.strip().lower())
    if spec is None:
        raise HTTPException(
            status_code=422,
            detail="Profile picture must be a PNG, JPEG, GIF or WebP image",
        )
    extension, magics = spec
    raw = body.data_base64.strip()
    if raw.startswith("data:") and "," in raw:  # tolerate data URLs
        raw = raw.split(",", 1)[1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid image data") from exc
    if not data or len(data) > AVATAR_MAX_BYTES:
        raise HTTPException(
            status_code=422, detail="Profile picture must be 2 MB or smaller"
        )
    if not any(data.startswith(magic) for magic in magics) or (
        extension == "webp" and data[8:12] != b"WEBP"
    ):
        raise HTTPException(
            status_code=422, detail="File contents do not match an image"
        )
    AVATAR_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{current.id.hex}-{secrets.token_hex(6)}.{extension}"
    (AVATAR_UPLOAD_DIR / filename).write_bytes(data)
    avatar_url = f"/uploads/avatars/{filename}"
    async with AsyncSessionLocal() as session:
        user = await session.get(User, current.id)
        user.avatar_url = avatar_url
        await session.commit()
        await session.refresh(user)
        session.expunge(user)
    return await _profile_payload(user)

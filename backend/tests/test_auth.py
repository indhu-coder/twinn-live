import asyncio

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.auth as auth_module
from app.auth import (
    DEMO_PASSWORD,
    decode_access_token,
    hash_password,
    verify_password,
)
from app.main import app
from app.models import Base, KycStatus, SellerProfile, User


SELLER_EMAIL = "seller@twinn.live"
BUYER_EMAIL = "buyer@twinn.live"


async def _get_or_create_user(session, email: str, display_name: str) -> User:
    user = await session.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            email=email,
            display_name=display_name,
            password_hash=hash_password(DEMO_PASSWORD),
            is_active=True,
        )
        session.add(user)
        await session.flush()
    else:
        user.display_name = display_name
        user.password_hash = hash_password(DEMO_PASSWORD)
        user.is_active = True
    return user


@pytest_asyncio.fixture
async def auth_session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(auth_module, "AsyncSessionLocal", factory)
    yield factory
    await engine.dispose()


@pytest.mark.asyncio
async def test_seeded_demo_users_authenticate_and_support_concurrent_logins(
    auth_session_factory, monkeypatch
):
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    async with auth_session_factory() as session:
        seller = await _get_or_create_user(session, SELLER_EMAIL, "Demo Seller")
        buyer = await _get_or_create_user(session, BUYER_EMAIL, "Demo Buyer")
        session.add(
            SellerProfile(
                user_id=seller.id,
                store_name="Demo Seller Store",
                kyc_status=KycStatus.APPROVED,
            )
        )
        await session.commit()
        assert verify_password(DEMO_PASSWORD, seller.password_hash)
        assert verify_password(DEMO_PASSWORD, buyer.password_hash)
        assert not verify_password("wrong-password", seller.password_hash)
        seller_id = str(seller.id)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as client:
        responses = await asyncio.gather(
            *(
                client.post(
                    "/api/auth/login",
                    json={"email": SELLER_EMAIL, "password": DEMO_PASSWORD},
                )
                for _ in range(2)
            )
        )
        assert [response.status_code for response in responses] == [200, 200]
        for response in responses:
            result = response.json()
            assert result["token_type"] == "bearer"
            assert decode_access_token(result["access_token"])["sub"] == seller_id
            assert result["user"] == {
                "id": seller_id,
                "email": SELLER_EMAIL,
                "display_name": "Demo Seller",
                # Account sections (0008): email-prefix username
                # fallback until a handle is picked.
                "username": "seller",
                "bio": None,
                "cover_url": None,
                "role": "seller",
                "avatar_url": None,
                "is_admin": False,
                "phone": None,
                "notify_email_live": True,
                "notify_sms_live": False,
                "notification_prefs": {},
            }

        buyer_response = await client.post(
            "/api/auth/login",
            json={"email": BUYER_EMAIL, "password": DEMO_PASSWORD},
        )
        assert buyer_response.status_code == 200
        assert buyer_response.json()["user"]["role"] == "buyer"

        alias_response = await client.post(
            "/auth/login",
            json={"email": SELLER_EMAIL, "password": DEMO_PASSWORD},
        )
        assert alias_response.status_code == 200


@pytest.mark.asyncio
async def test_login_returns_clear_error_for_bad_password(
    auth_session_factory, monkeypatch
):
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    async with auth_session_factory() as session:
        await _get_or_create_user(session, SELLER_EMAIL, "Demo Seller")
        await session.commit()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as client:
        response = await client.post(
            "/api/auth/login",
            json={"email": SELLER_EMAIL, "password": "incorrect"},
        )

    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid email or password"

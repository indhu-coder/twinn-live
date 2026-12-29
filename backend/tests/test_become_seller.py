"""Become-a-seller (POST /api/auth/become-seller) tests.

Email/Google buyers must be able to upgrade to seller after login
without a new account; the upgrade is idempotent and admin accounts
are unchanged.
"""

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.auth as auth_module
from app.auth import create_access_token, hash_password
from app.main import app
from app.models import Base, SellerProfile, User


@pytest_asyncio.fixture
async def session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(auth_module, "AsyncSessionLocal", factory)
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    yield factory
    await engine.dispose()


def _client() -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


async def _make_user(factory, email="buyer@example.com", **kwargs) -> User:
    async with factory() as session:
        user = User(
            email=email,
            display_name=kwargs.pop("display_name", "Test Buyer"),
            password_hash=hash_password("Password123!"),
            is_active=True,
            **kwargs,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        session.expunge(user)
        return user


def _headers(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(str(user.id))}"}


@pytest.mark.asyncio
async def test_buyer_becomes_seller_with_profile(session_factory):
    user = await _make_user(session_factory)
    async with _client() as client:
        response = await client.post(
            "/api/auth/become-seller", headers=_headers(user)
        )
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "seller"
    assert response.json()["user"]["email"] == "buyer@example.com"
    async with session_factory() as session:
        profile = await session.get(SellerProfile, user.id)
        assert profile is not None
        assert profile.store_name == "Test Buyer Store"
        # Password untouched: same email login keeps working.
        stored = await session.get(User, user.id)
        assert stored.password_hash is not None


@pytest.mark.asyncio
async def test_become_seller_is_idempotent(session_factory):
    user = await _make_user(session_factory)
    async with _client() as client:
        first = await client.post(
            "/api/auth/become-seller", headers=_headers(user)
        )
        second = await client.post(
            "/api/auth/become-seller", headers=_headers(user)
        )
    assert first.status_code == second.status_code == 200
    assert second.json()["user"]["role"] == "seller"
    async with session_factory() as session:
        profiles = (await session.scalars(select(SellerProfile))).all()
        assert len(profiles) == 1


@pytest.mark.asyncio
async def test_existing_seller_stays_seller(session_factory):
    user = await _make_user(session_factory, email="seller@example.com")
    async with session_factory() as session:
        session.add(
            SellerProfile(user_id=user.id, store_name="Existing Store")
        )
        await session.commit()
    async with _client() as client:
        response = await client.post(
            "/api/auth/become-seller", headers=_headers(user)
        )
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "seller"
    async with session_factory() as session:
        profile = await session.get(SellerProfile, user.id)
        assert profile.store_name == "Existing Store"


@pytest.mark.asyncio
async def test_become_seller_requires_auth(session_factory):
    async with _client() as client:
        response = await client.post("/api/auth/become-seller")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_admin_cannot_become_seller(session_factory):
    admin = await _make_user(
        session_factory, email="admin@example.com", is_admin=True
    )
    async with _client() as client:
        response = await client.post(
            "/api/auth/become-seller", headers=_headers(admin)
        )
    assert response.status_code == 400
    async with session_factory() as session:
        assert await session.get(SellerProfile, admin.id) is None

"""Sign-up (POST /api/auth/register) tests.

Covers buyer/seller registration, duplicate-email 409, validation,
store-name collisions, and the prototype demo-mode behaviour: with
PAYMENTS_DEMO_MODE=true a new buyer gets a verified demo payment
method (pay_demo_*/cus_demo_*) plus the Redis payment-verified flag
so they can bid and settle locally; with demo mode off they get
neither. Seller KYC stays pending — scheduling a show only requires
a SellerProfile today, which the schedule-show test pins down.
"""

from decimal import Decimal

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.auth as auth_module
import app.shows as shows_module
from app.auth import decode_access_token, verify_password
from app.main import app
from app.models import Base, KycStatus, PaymentMethod, SellerProfile, User
from app.payments import PaymentGateway


class FakeRedis:
    def __init__(self, *, fail: bool = False):
        self.values: dict[str, str] = {}
        self.fail = fail

    async def set(self, key, value):
        if self.fail:
            raise ConnectionError("redis unavailable")
        self.values[key] = value
        return True


@pytest_asyncio.fixture
async def register_session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(auth_module, "AsyncSessionLocal", factory)
    monkeypatch.setattr(shows_module, "AsyncSessionLocal", factory)
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    monkeypatch.delenv("PAYMENTS_DEMO_MODE", raising=False)
    yield factory
    if hasattr(app.state, "redis"):
        delattr(app.state, "redis")
    await engine.dispose()


def _client() -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


async def _register(client, **overrides):
    payload = {
        "email": "new.buyer@example.com",
        "password": "Password123!",
        "display_name": "New Buyer",
        "role": "buyer",
    }
    payload.update(overrides)
    return await client.post("/api/auth/register", json=payload)


@pytest.mark.asyncio
async def test_register_buyer_returns_login_shape_and_normalizes(
    register_session_factory,
):
    async with _client() as client:
        response = await _register(
            client,
            email="  New.Buyer@Example.COM ",
            display_name="  New Buyer  ",
        )

    assert response.status_code == 201
    result = response.json()
    assert result["token_type"] == "bearer"
    assert result["user"]["email"] == "new.buyer@example.com"
    assert result["user"]["display_name"] == "New Buyer"
    assert result["user"]["role"] == "buyer"
    assert decode_access_token(result["access_token"])["sub"] == result["user"]["id"]

    async with register_session_factory() as session:
        user = await session.scalar(
            select(User).where(User.email == "new.buyer@example.com")
        )
        assert user is not None and user.is_active
        assert verify_password("Password123!", user.password_hash)
        assert await session.get(SellerProfile, user.id) is None
        # Demo mode off: no fake payment method is created.
        payment_method = await session.scalar(
            select(PaymentMethod).where(PaymentMethod.user_id == user.id)
        )
        assert payment_method is None


@pytest.mark.asyncio
async def test_register_seller_creates_profile_and_can_schedule_show(
    register_session_factory,
):
    async with _client() as client:
        response = await _register(
            client,
            email="new.seller@example.com",
            display_name="Indhu",
            role="seller",
        )
        assert response.status_code == 201
        result = response.json()
        assert result["user"]["role"] == "seller"
        token = result["access_token"]

        # The new credentials also log in as a seller.
        login = await client.post(
            "/api/auth/login",
            json={"email": "new.seller@example.com", "password": "Password123!"},
        )
        assert login.status_code == 200
        assert login.json()["user"]["role"] == "seller"

        # KYC is pending, but schedule_show only requires a
        # SellerProfile, so the new seller can schedule immediately.
        show = await client.post(
            "/api/shows",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "title": "First show",
                "currency": "INR",
                "items": [{"title": "Demo item", "starting_price": "499.00"}],
            },
        )
        assert show.status_code == 201

    async with register_session_factory() as session:
        profile = await session.scalar(select(SellerProfile))
        assert profile is not None
        assert profile.store_name == "Indhu Store"
        assert profile.kyc_status == KycStatus.PENDING


@pytest.mark.asyncio
async def test_register_seller_store_name_collisions_get_suffixes(
    register_session_factory,
):
    async with _client() as client:
        first = await _register(
            client, email="one@example.com", display_name="Indhu", role="seller"
        )
        # Also covers the /auth alias mount.
        second = await client.post(
            "/auth/register",
            json={
                "email": "two@example.com",
                "password": "Password123!",
                "display_name": "Indhu",
                "role": "seller",
            },
        )
    assert first.status_code == 201
    assert second.status_code == 201

    async with register_session_factory() as session:
        store_names = sorted(
            (await session.scalars(select(SellerProfile.store_name))).all()
        )
    assert store_names == ["Indhu Store", "Indhu Store 2"]


@pytest.mark.asyncio
async def test_register_duplicate_email_is_409(register_session_factory):
    async with _client() as client:
        first = await _register(client)
        assert first.status_code == 201
        duplicate = await _register(
            client, email="NEW.BUYER@example.com", role="seller"
        )

    assert duplicate.status_code == 409
    assert "already exists" in duplicate.json()["detail"]


@pytest.mark.asyncio
async def test_register_validation_failures_are_422(register_session_factory):
    bad_payloads = [
        {"email": "not-an-email"},
        {"email": "missing-dot@example"},
        {"password": "short"},
        {"display_name": "   "},
        {"display_name": "x" * 121},
        {"role": "admin"},
    ]
    async with _client() as client:
        for overrides in bad_payloads:
            response = await _register(client, **overrides)
            assert response.status_code == 422, overrides

    async with register_session_factory() as session:
        assert (await session.scalars(select(User))).all() == []


@pytest.mark.asyncio
async def test_demo_mode_buyer_gets_demo_payment_method_and_flag(
    register_session_factory, monkeypatch
):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    redis = FakeRedis()
    app.state.redis = redis

    async with _client() as client:
        first = await _register(client)
        second = await _register(client, email="second.buyer@example.com")
    assert first.status_code == 201
    assert second.status_code == 201
    first_id = first.json()["user"]["id"]
    second_id = second.json()["user"]["id"]

    # The bidding gate flag is set for both new buyers.
    assert redis.values[f"buyer:payment-verified:{first_id}"] == "1"
    assert redis.values[f"buyer:payment-verified:{second_id}"] == "1"

    async with register_session_factory() as session:
        methods = (await session.scalars(select(PaymentMethod))).all()
    assert len(methods) == 2
    # Unique placeholder IDs per user, in the demo pattern.
    assert len({m.provider_payment_method_id for m in methods}) == 2
    assert len({m.provider_customer_id for m in methods}) == 2
    for method in methods:
        assert method.provider == "razorpay"
        assert method.currency == "INR"
        assert method.verified and method.is_default
        assert method.verified_at is not None
        assert method.provider_payment_method_id.startswith("pay_demo_")
        assert method.provider_customer_id.startswith("cus_demo_")

    # Settlement lookup criteria (winner + INR + verified + default)
    # are met, and the gateway fake-captures these IDs in demo mode.
    method = methods[0]
    captured = await PaymentGateway().capture(
        provider="razorpay",
        payment_method_id=method.provider_payment_method_id,
        customer_id=method.provider_customer_id,
        amount=Decimal("499.00"),
        currency="INR",
        idempotency_key="register-test",
        seller_account_id=None,
        customer_email="new.buyer@example.com",
    )
    assert captured.payment_id == "demo_capture_register-test"


@pytest.mark.asyncio
async def test_demo_mode_seller_gets_no_payment_method(
    register_session_factory, monkeypatch
):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    redis = FakeRedis()
    app.state.redis = redis

    async with _client() as client:
        response = await _register(client, role="seller")
    assert response.status_code == 201
    assert redis.values == {}

    async with register_session_factory() as session:
        assert (await session.scalars(select(PaymentMethod))).all() == []
        profile = await session.scalar(select(SellerProfile))
        assert profile is not None
        assert profile.kyc_status == KycStatus.PENDING


@pytest.mark.asyncio
async def test_non_demo_buyer_gets_no_flag(register_session_factory):
    redis = FakeRedis()
    app.state.redis = redis

    async with _client() as client:
        response = await _register(client)
    assert response.status_code == 201
    assert redis.values == {}


@pytest.mark.asyncio
async def test_demo_mode_registration_survives_redis_outage(
    register_session_factory, monkeypatch
):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    app.state.redis = FakeRedis(fail=True)

    async with _client() as client:
        response = await _register(client)
    assert response.status_code == 201

    async with register_session_factory() as session:
        # Account and demo payment method still committed.
        assert await session.scalar(select(User)) is not None
        assert await session.scalar(select(PaymentMethod)) is not None

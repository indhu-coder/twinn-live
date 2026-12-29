"""Google sign-in (POST /api/auth/google) tests, fully mocked.

No real Google call: _verify_google_id_token is monkeypatched, except
the not-configured and bad-token cases which exercise the real
verifier's early exits.
"""

import httpx
import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.auth as auth_module
from app.auth import decode_access_token, hash_password
from app.main import app
from app.models import Base, SellerProfile, User


@pytest_asyncio.fixture
async def google_session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(auth_module, "AsyncSessionLocal", factory)
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.delenv("PAYMENTS_DEMO_MODE", raising=False)
    yield factory
    if hasattr(app.state, "redis"):
        delattr(app.state, "redis")
    await engine.dispose()


def _client() -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


def _claims(**overrides):
    claims = {
        "sub": "google-sub-1",
        "email": "Person@Example.com",
        "email_verified": True,
        "name": "Google Person",
        "picture": "https://example.com/avatar.png",
        "aud": "test-client-id.apps.googleusercontent.com",
        "iss": "https://accounts.google.com",
    }
    claims.update(overrides)
    return claims


def _mock_verify(monkeypatch, claims=None, error=None):
    def fake_verify(id_token):
        if error is not None:
            raise error
        return claims or _claims()

    monkeypatch.setattr(auth_module, "_verify_google_id_token", fake_verify)


@pytest.mark.asyncio
async def test_google_new_buyer_created_without_password(
    google_session_factory, monkeypatch
):
    _mock_verify(monkeypatch)
    async with _client() as client:
        response = await client.post(
            "/api/auth/google", json={"id_token": "fake", "role": "buyer"}
        )
    assert response.status_code == 200
    result = response.json()
    assert result["user"]["email"] == "person@example.com"
    assert result["user"]["display_name"] == "Google Person"
    assert result["user"]["role"] == "buyer"
    assert decode_access_token(result["access_token"])["sub"] == result["user"]["id"]
    async with google_session_factory() as session:
        user = await session.scalar(
            select(User).where(User.email == "person@example.com")
        )
        assert user is not None
        assert user.password_hash is None
        assert user.avatar_url == "https://example.com/avatar.png"
        assert await session.get(SellerProfile, user.id) is None


@pytest.mark.asyncio
async def test_google_new_seller_gets_seller_profile(
    google_session_factory, monkeypatch
):
    _mock_verify(monkeypatch)
    async with _client() as client:
        response = await client.post(
            "/api/auth/google", json={"id_token": "fake", "role": "seller"}
        )
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "seller"
    async with google_session_factory() as session:
        user = await session.scalar(
            select(User).where(User.email == "person@example.com")
        )
        assert await session.get(SellerProfile, user.id) is not None


@pytest.mark.asyncio
async def test_google_existing_user_keeps_role_and_password(
    google_session_factory, monkeypatch
):
    async with google_session_factory() as session:
        session.add(
            User(
                email="person@example.com",
                display_name="Existing Person",
                password_hash=hash_password("Password123!"),
                is_active=True,
            )
        )
        await session.commit()
    _mock_verify(monkeypatch)
    async with _client() as client:
        # Even asking for seller on sign-up must not change the role.
        response = await client.post(
            "/api/auth/google", json={"id_token": "fake", "role": "seller"}
        )
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "buyer"
    assert response.json()["user"]["display_name"] == "Existing Person"
    async with google_session_factory() as session:
        users = (await session.scalars(select(User))).all()
        assert len(users) == 1
        assert users[0].password_hash is not None
        assert await session.get(SellerProfile, users[0].id) is None


@pytest.mark.asyncio
async def test_google_unverified_email_rejected(google_session_factory, monkeypatch):
    _mock_verify(monkeypatch, claims=_claims(email_verified=False))
    async with _client() as client:
        response = await client.post("/api/auth/google", json={"id_token": "fake"})
    assert response.status_code == 401
    assert "not verified" in response.json()["detail"]


@pytest.mark.asyncio
async def test_google_bad_token_rejected(google_session_factory, monkeypatch):
    _mock_verify(
        monkeypatch,
        error=HTTPException(status_code=401, detail="Google sign-in failed."),
    )
    async with _client() as client:
        response = await client.post("/api/auth/google", json={"id_token": "bad"})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_google_not_configured_is_setup_pending(
    google_session_factory, monkeypatch
):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    async with _client() as client:
        response = await client.post("/api/auth/google", json={"id_token": "fake"})
    assert response.status_code == 503
    assert "setup pending" in response.json()["detail"]


def test_verify_rejects_wrong_audience(monkeypatch):
    # Real verifier, mocked JWKS signing key: a token minted for a
    # different audience must fail audience validation.
    import time

    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = int(time.time())
    token = pyjwt.encode(
        {
            "sub": "x",
            "email": "a@example.com",
            "email_verified": True,
            "aud": "someone-else.apps.googleusercontent.com",
            "iss": "https://accounts.google.com",
            "iat": now,
            "exp": now + 600,
        },
        private_key,
        algorithm="RS256",
    )

    class FakeKey:
        key = private_key.public_key()

    class FakeJwks:
        def get_signing_key_from_jwt(self, _token):
            return FakeKey()

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "mine.apps.googleusercontent.com")
    monkeypatch.setattr(auth_module, "_google_jwks_client", FakeJwks())
    with pytest.raises(HTTPException) as excinfo:
        auth_module._verify_google_id_token(token)
    assert excinfo.value.status_code == 401

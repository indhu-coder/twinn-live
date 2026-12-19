import jwt

from app.livekit import create_room_token


def test_host_and_viewer_tokens_have_expected_publish_permissions(monkeypatch):
    secret = "test-api-secret-with-enough-length"
    monkeypatch.setenv("LIVEKIT_API_KEY", "test-api-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", secret)

    host_token = create_room_token(
        show_id="show-123",
        user_id="seller-123",
        display_name="Host",
        is_host=True,
    )
    viewer_token = create_room_token(
        show_id="show-123",
        user_id="buyer-123",
        display_name="Buyer",
        is_host=False,
    )

    host_claims = jwt.decode(host_token, secret, algorithms=["HS256"])
    viewer_claims = jwt.decode(viewer_token, secret, algorithms=["HS256"])

    assert host_claims["video"]["roomJoin"] is True
    assert host_claims["video"]["canPublish"] is True
    assert host_claims["video"]["room"] == "show-123"
    assert viewer_claims["video"]["roomJoin"] is True
    assert viewer_claims["video"]["canPublish"] is False
    assert viewer_claims["video"]["canSubscribe"] is True
    # Host may publish camera+mic only; viewer publishes nothing.
    assert set(host_claims["video"]["canPublishSources"]) == {
        "camera",
        "microphone",
    }
    assert not viewer_claims["video"].get("canPublishSources")
    assert host_claims["video"]["canPublishData"] is True
    assert viewer_claims["video"].get("canPublishData") in (False, None)
    # Identity/name carried for participant labels; bounded TTL.
    # Identity = user id + role + per-token session nonce, so the
    # same account in two windows does not kick itself out.
    assert host_claims["sub"].startswith("seller-123-host-")
    assert viewer_claims["sub"].startswith("buyer-123-viewer-")
    assert 0 < host_claims["exp"] - host_claims["nbf"] <= 2 * 3600 + 60


def test_show_token_rooms_by_resolved_uuid_for_slug_and_uuid(monkeypatch):
    """Seller via demo-show slug and buyer via UUID share one room.

    Regression: the token endpoint roomed by the raw path value, so a
    slug join and a UUID join landed in different LiveKit rooms and
    buyers never saw the seller camera.
    """
    import asyncio

    import httpx
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    import app.shows as shows_module
    from app.auth import create_access_token
    from app.main import app
    from app.models import (
        Base,
        KycStatus,
        SellerProfile,
        Show,
        ShowStatus,
        User,
    )

    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-livekit-token-test-0123456789")
    monkeypatch.setenv("LIVEKIT_API_KEY", "test-api-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "test-livekit-secret")
    monkeypatch.setenv("LIVEKIT_URL", "ws://localhost:7880")

    async def run():
        engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        factory = async_sessionmaker(engine, expire_on_commit=False)
        monkeypatch.setattr(shows_module, "AsyncSessionLocal", factory)
        async with factory() as session:
            seller = User(
                email="seller@twinn.live",
                display_name="Demo Seller",
                is_active=True,
            )
            buyer = User(
                email="buyer@twinn.live",
                display_name="Demo Buyer",
                is_active=True,
            )
            session.add_all([seller, buyer])
            await session.flush()
            session.add(
                SellerProfile(
                    user_id=seller.id,
                    store_name="Twinn Demo Store",
                    kyc_status=KycStatus.APPROVED,
                )
            )
            show = Show(
                seller_id=seller.id,
                title=shows_module.DEMO_SHOW_TITLE,
                status=ShowStatus.LIVE,
                currency="INR",
            )
            session.add(show)
            await session.commit()
            seller_id, buyer_id, show_id = seller.id, buyer.id, show.id

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            host = await client.post(
                "/api/shows/demo-show/token",
                headers={
                    "Authorization": f"Bearer {create_access_token(str(seller_id))}"
                },
            )
            viewer = await client.post(
                f"/api/shows/{show_id}/token",
                headers={
                    "Authorization": f"Bearer {create_access_token(str(buyer_id))}"
                },
            )
        await engine.dispose()
        return host, viewer, show_id

    host, viewer, show_id = asyncio.run(run())
    assert host.status_code == 200, host.text
    assert viewer.status_code == 200, viewer.text
    host_body, viewer_body = host.json(), viewer.json()
    assert host_body["room"] == str(show_id) == viewer_body["room"]
    assert host_body["role"] == "host" and host_body["can_publish"] is True
    # Safe diagnostics ride along: issuer shape only, never the key.
    assert host_body["diagnostics"]["issuer_prefix"] == "tes"
    assert host_body["diagnostics"]["issuer_length"] == len("test-api-key")
    assert host_body["diagnostics"]["livekit_host_type"] == "localhost"
    assert "test-api-key" not in str(host_body["diagnostics"])
    assert viewer_body["role"] == "viewer" and viewer_body["can_publish"] is False
    assert viewer_body["can_subscribe"] is True
    host_claims = jwt.decode(
        host_body["token"], "test-livekit-secret", algorithms=["HS256"]
    )
    viewer_claims = jwt.decode(
        viewer_body["token"], "test-livekit-secret", algorithms=["HS256"]
    )
    assert host_claims["video"]["room"] == str(show_id)
    assert viewer_claims["video"]["room"] == str(show_id)
    assert host_claims["name"] == "Demo Seller"
    assert viewer_claims["name"] == "Demo Buyer"


def test_token_claims_exact_shape_and_signature(monkeypatch):
    """Decoded host/viewer tokens match LiveKit's documented shape:
    iss=api key, sub=identity, nbf/exp bounded, video grant camelCase.
    Signature verifies with the exact secret (HS256)."""
    secret = "test-api-secret-with-enough-length-0123456789"
    monkeypatch.setenv("LIVEKIT_API_KEY", "APItestkey123")
    monkeypatch.setenv("LIVEKIT_API_SECRET", secret)
    for is_host in (True, False):
        token = create_room_token(
            show_id="show-uuid",
            user_id="user-uuid",
            display_name="Demo Buyer",
            is_host=is_host,
        )
        assert jwt.get_unverified_header(token) == {
            "alg": "HS256",
            "typ": "JWT",
        }
        claims = jwt.decode(token, secret, algorithms=["HS256"])
        assert claims["iss"] == "APItestkey123"
        assert claims["sub"].startswith(
            f"user-uuid-{'host' if is_host else 'viewer'}-"
        )
        assert claims["name"] == "Demo Buyer"
        assert 0 < claims["exp"] - claims["nbf"] <= 2 * 3600 + 60
        video = claims["video"]
        assert video["roomJoin"] is True
        assert video["room"] == "show-uuid"
        assert video["canSubscribe"] is True
        assert video["canPublish"] is is_host
        assert video["canPublishData"] is is_host
        assert ":" not in claims["sub"]
        if is_host:
            assert video["canPublishSources"] == ["camera", "microphone"]
            assert video["hidden"] is False
            assert video["recorder"] is False
        else:
            # Exact documented subscribe-only grant, nothing else:
            # no sources (empty list would pair with canPublish=false,
            # contrary to docs), no hidden/recorder flags.
            assert video == {
                "roomJoin": True,
                "room": "show-uuid",
                "canPublish": False,
                "canSubscribe": True,
                "canPublishData": False,
            }


def test_env_quotes_and_whitespace_are_cleaned(monkeypatch):
    """Railway paste artefacts must not mint 'invalid token' tokens:
    quoted key would become iss='"API..."', secret with trailing
    newline would sign with the wrong secret."""
    secret = "test-api-secret-with-enough-length-0123456789"
    monkeypatch.setenv("LIVEKIT_API_KEY", '  "APItestkey123"\n')
    monkeypatch.setenv("LIVEKIT_API_SECRET", f" '{secret}' \n")
    token = create_room_token(
        show_id="show-uuid",
        user_id="user-uuid",
        display_name="Demo Buyer",
        is_host=False,
    )
    claims = jwt.decode(token, secret, algorithms=["HS256"])
    assert claims["iss"] == "APItestkey123"


def test_env_internal_whitespace_rejected(monkeypatch):
    import pytest

    monkeypatch.setenv("LIVEKIT_API_KEY", "API testkey")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "secret")
    with pytest.raises(RuntimeError, match="whitespace"):
        create_room_token(
            show_id="show-uuid",
            user_id="user-uuid",
            display_name="Demo Buyer",
            is_host=False,
        )


def test_server_url_cleaned_and_normalised(monkeypatch):
    from app.livekit import livekit_diagnostics, livekit_server_url

    monkeypatch.setenv("LIVEKIT_API_KEY", "APItestkey123")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "secret")
    monkeypatch.setenv(
        "LIVEKIT_URL", ' "https://shopon-abc.livekit.cloud/" \n'
    )
    assert livekit_server_url() == "wss://shopon-abc.livekit.cloud"
    diag = livekit_diagnostics()
    assert diag["livekit_host"] == "cloud"
    assert diag["livekit_config_valid"] is True
    assert diag["livekit_config_error"] is None

    monkeypatch.setenv("LIVEKIT_URL", "shopon-abc.livekit.cloud")
    diag = livekit_diagnostics()
    assert diag["livekit_config_valid"] is False
    assert diag["livekit_config_error"] == "invalid_url_scheme"


def test_same_user_tokens_have_unique_identities(monkeypatch):
    """Seller window + buyer window on one account must not share a
    LiveKit identity (second join would kick the first)."""
    monkeypatch.setenv("LIVEKIT_API_KEY", "APItestkey123")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "test-livekit-secret")
    identities = {
        jwt.decode(
            create_room_token(
                show_id="show-uuid",
                user_id="user-uuid",
                display_name="Demo",
                is_host=is_host,
            ),
            "test-livekit-secret",
            algorithms=["HS256"],
        )["sub"]
        for is_host in (True, False, True)
    }
    assert len(identities) == 3

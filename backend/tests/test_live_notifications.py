import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.admin as admin_module
import app.auth as auth_module
import app.notifications as notifications_module
import app.shows as shows_module
from app.auth import DEMO_PASSWORD, hash_password
from app.main import app
from app.models import (
    Base,
    KycStatus,
    NotificationLog,
    SellerFollow,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.notifications import dispatch_live_notifications


@pytest_asyncio.fixture
async def factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    for module in (auth_module, admin_module, shows_module, notifications_module):
        monkeypatch.setattr(module, "AsyncSessionLocal", maker)
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    for name in (
        "SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM",
        "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM",
        "SMS_WEBHOOK_URL",
    ):
        monkeypatch.delenv(name, raising=False)
    yield maker
    await engine.dispose()


async def _seed(factory):
    async with factory() as session:
        seller = User(email="seller@twinn.live", display_name="Demo Seller",
                      password_hash=hash_password(DEMO_PASSWORD), is_active=True)
        buyer = User(email="buyer@twinn.live", display_name="Demo Buyer",
                     password_hash=hash_password(DEMO_PASSWORD), is_active=True,
                     phone="+919876543210", notify_sms_live=True)
        quiet = User(email="quiet@example.com", display_name="Quiet Buyer",
                     password_hash=hash_password(DEMO_PASSWORD), is_active=True,
                     notify_email_live=False, notify_sms_live=False)
        admin = User(email="admin@twinn.live", display_name="Admin",
                     password_hash=hash_password(DEMO_PASSWORD),
                     is_admin=True, is_active=True)
        session.add_all([seller, buyer, quiet, admin])
        await session.flush()
        session.add(SellerProfile(user_id=seller.id, store_name="Demo Store",
                                  kyc_status=KycStatus.APPROVED))
        show = Show(seller_id=seller.id, title="Friday Collectibles Drop",
                    status=ShowStatus.LIVE, currency="INR")
        session.add(show)
        await session.commit()
        return {"seller": seller.id, "buyer": buyer.id, "quiet": quiet.id,
                "admin": admin.id, "show": show.id}


async def _login(client, email):
    response = await client.post(
        "/api/auth/login", json={"email": email, "password": DEMO_PASSWORD}
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.asyncio
async def test_follow_toggle_and_self_follow_blocked(factory):
    ids = await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        buyer = await _login(client, "buyer@twinn.live")
        headers = {"Authorization": f"Bearer {buyer['access_token']}"}
        state = (await client.get(
            f"/api/sellers/{ids['seller']}/follow", headers=headers)).json()
        assert state == {"seller_id": str(ids["seller"]), "following": False,
                         "follower_count": 0}
        state = (await client.post(
            f"/api/sellers/{ids['seller']}/follow", headers=headers)).json()
        assert state["following"] is True and state["follower_count"] == 1
        state = (await client.post(
            f"/api/sellers/{ids['seller']}/follow", headers=headers)).json()
        assert state["following"] is False and state["follower_count"] == 0

        seller = await _login(client, "seller@twinn.live")
        response = await client.post(
            f"/api/sellers/{ids['seller']}/follow",
            headers={"Authorization": f"Bearer {seller['access_token']}"},
        )
        assert response.status_code == 409


@pytest.mark.asyncio
async def test_go_live_dedupe_prefs_and_unconfigured_providers(factory):
    ids = await _seed(factory)
    async with factory() as session:
        session.add_all([
            SellerFollow(follower_id=ids["buyer"], seller_id=ids["seller"]),
            SellerFollow(follower_id=ids["quiet"], seller_id=ids["seller"]),
        ])
        await session.commit()

    first = await dispatch_live_notifications(ids["show"], session_factory=factory)
    assert first["claimed"] is True and first["followers"] == 2
    # Email+SMS for buyer, email confirmation for seller: all skipped
    # (providers unconfigured), quiet follower gets nothing (prefs off).
    assert first["skipped"] == 3 and first["sent"] == 0

    second = await dispatch_live_notifications(ids["show"], session_factory=factory)
    assert second == {"claimed": False, "reason": "already notified"}

    async with factory() as session:
        logs = (await session.scalars(select(NotificationLog))).all()
    assert len(logs) == 3
    by_kind = {(log.kind, log.channel): log for log in logs}
    assert by_kind[("follower_live", "email")].detail.startswith("email not configured")
    assert by_kind[("follower_live", "sms")].detail.startswith("sms not configured")
    assert by_kind[("seller_live", "email")].recipient_id == ids["seller"]
    assert all(log.recipient_id != ids["quiet"] for log in logs)
    # Destinations masked in the log.
    assert by_kind[("follower_live", "sms")].destination_masked == "***3210"


@pytest.mark.asyncio
async def test_notification_prefs_patch_and_admin_log(factory):
    ids = await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        buyer = await _login(client, "buyer@twinn.live")
        headers = {"Authorization": f"Bearer {buyer['access_token']}"}
        patched = await client.patch(
            "/api/auth/me", headers=headers,
            json={"phone": "98765 43210", "notify_email_live": True,
                  "notify_sms_live": True},
        )
        assert patched.status_code == 200, patched.text
        user = patched.json()["user"]
        assert user["phone"] == "+9876543210"
        assert user["notify_sms_live"] is True
        assert user["email_notifications_configured"] is False
        assert user["sms_notifications_configured"] is False
        bad = await client.patch(
            "/api/auth/me", headers=headers, json={"phone": "abc"})
        assert bad.status_code == 422

        # Admin log: buyer forbidden, admin sees providers + rows.
        assert (await client.get(
            "/api/admin/notifications", headers=headers)).status_code == 403
        async with factory() as session:
            session.add(SellerFollow(follower_id=ids["buyer"],
                                     seller_id=ids["seller"]))
            await session.commit()
        await dispatch_live_notifications(ids["show"], session_factory=factory)
        admin = await _login(client, "admin@twinn.live")
        payload = (await client.get(
            "/api/admin/notifications",
            headers={"Authorization": f"Bearer {admin['access_token']}"},
        )).json()
        assert payload["providers"]["email_configured"] is False
        assert payload["providers"]["sms_configured"] is False
        assert len(payload["notifications"]) == 3
        assert {n["status"] for n in payload["notifications"]} == {"skipped"}

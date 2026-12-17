import base64
from decimal import Decimal

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.admin as admin_module
import app.auth as auth_module
import app.shows as shows_module
from app.auth import DEMO_PASSWORD, hash_password
from app.main import app
from app.models import (
    AuctionItem,
    Base,
    KycStatus,
    Order,
    OrderStatus,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)

PNG_1PX = base64.b64encode(
    base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII="
    )
).decode()


@pytest_asyncio.fixture
async def factory(monkeypatch, tmp_path):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    for module in (auth_module, admin_module, shows_module):
        monkeypatch.setattr(module, "AsyncSessionLocal", maker)
    monkeypatch.setattr(auth_module, "AVATAR_UPLOAD_DIR", tmp_path / "avatars")
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    yield maker
    await engine.dispose()


async def _seed(factory):
    async with factory() as session:
        admin = User(email="admin@twinn.live", display_name="ShopOn Admin",
                     password_hash=hash_password(DEMO_PASSWORD), is_admin=True, is_active=True)
        seller = User(email="seller@twinn.live", display_name="Demo Seller",
                      password_hash=hash_password(DEMO_PASSWORD), is_active=True)
        buyer = User(email="buyer@twinn.live", display_name="Demo Buyer",
                     password_hash=hash_password(DEMO_PASSWORD), is_active=True)
        session.add_all([admin, seller, buyer])
        await session.flush()
        session.add(SellerProfile(user_id=seller.id, store_name="Demo Store",
                                  kyc_status=KycStatus.PENDING))
        show = Show(seller_id=seller.id, title="Friday Collectibles Drop",
                    status=ShowStatus.LIVE, currency="INR")
        session.add(show)
        await session.flush()
        session.add(AuctionItem(show_id=show.id, title="Card #1",
                                starting_price=Decimal("500"), min_increment=Decimal("50")))
        session.add(Order(buyer_id=buyer.id, show_id=show.id, status=OrderStatus.PAID,
                          total_amount=Decimal("550"), currency="INR"))
        await session.commit()
        return {"admin": admin.id, "seller": seller.id, "buyer": buyer.id, "show": show.id}


async def _login(client, email):
    response = await client.post("/api/auth/login", json={"email": email, "password": DEMO_PASSWORD})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.asyncio
async def test_admin_guard_and_panel_data(factory):
    ids = await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Logged out -> 401; buyer and seller -> 403 on every admin route.
        assert (await client.get("/api/admin/stats")).status_code == 401
        for email in ("buyer@twinn.live", "seller@twinn.live"):
            token = (await _login(client, email))["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            for method, path in [
                ("GET", "/api/admin/stats"), ("GET", "/api/admin/users"),
                ("GET", "/api/admin/shows"), ("GET", "/api/admin/orders"),
                ("POST", f"/api/admin/shows/{ids['show']}/end"),
                ("POST", "/api/admin/demo/reset"),
            ]:
                response = await client.request(method, path, headers=headers)
                assert response.status_code == 403, (email, path, response.text)

        admin = await _login(client, "admin@twinn.live")
        assert admin["user"]["role"] == "admin"
        assert admin["user"]["is_admin"] is True
        headers = {"Authorization": f"Bearer {admin['access_token']}"}

        stats = (await client.get("/api/admin/stats", headers=headers)).json()
        assert stats["users"] == 3 and stats["sellers"] == 1
        assert stats["buyers"] == 1 and stats["admins"] == 1
        assert stats["live_shows"] == 1 and stats["paid_orders"] == 1
        assert Decimal(stats["revenue_inr"]) == Decimal("550")

        users = (await client.get("/api/admin/users", headers=headers)).json()["users"]
        assert {u["role"] for u in users} == {"admin", "seller", "buyer"}

        shows = (await client.get("/api/admin/shows", headers=headers)).json()["shows"]
        assert shows[0]["title"] == "Friday Collectibles Drop"
        assert "seller_avatar_url" in shows[0]

        orders = (await client.get("/api/admin/orders", headers=headers)).json()["orders"]
        assert orders[0]["buyer_name"] == "Demo Buyer"
        assert orders[0]["total_amount"] == "550.00"

        # Toggle seller verification + buyer active; self-deactivate blocked.
        patched = await client.patch(
            f"/api/admin/users/{ids['seller']}", headers=headers,
            json={"kyc_status": "approved"},
        )
        assert patched.json()["user"]["kyc_status"] == "approved"
        patched = await client.patch(
            f"/api/admin/users/{ids['buyer']}", headers=headers,
            json={"is_active": False},
        )
        assert patched.json()["user"]["is_active"] is False
        blocked = await client.patch(
            f"/api/admin/users/{ids['admin']}", headers=headers,
            json={"is_active": False},
        )
        assert blocked.status_code == 409


@pytest.mark.asyncio
async def test_admin_can_end_any_show(factory):
    ids = await _seed(factory)

    class FakeEngine:
        redis = None
        def _channel(self, show_id):
            return f"auction:{show_id}:updates"
        async def get_state(self, show_id):
            return None
        async def expire_auction(self, show_id):
            return True

    app.state.auction_engine = FakeEngine()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        admin = await _login(client, "admin@twinn.live")
        headers = {"Authorization": f"Bearer {admin['access_token']}"}
        response = await client.post(f"/api/admin/shows/{ids['show']}/end", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "ended"


@pytest.mark.asyncio
async def test_profile_picture_url_upload_and_validation(factory):
    await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        buyer = await _login(client, "buyer@twinn.live")
        headers = {"Authorization": f"Bearer {buyer['access_token']}"}

        # URL option + display name via PATCH /me.
        patched = await client.patch(
            "/api/auth/me", headers=headers,
            json={"display_name": "Indhu Buyer",
                  "avatar_url": "https://example.com/me.png"},
        )
        assert patched.status_code == 200, patched.text
        assert patched.json()["user"]["avatar_url"] == "https://example.com/me.png"
        assert patched.json()["user"]["display_name"] == "Indhu Buyer"

        # Bad schemes rejected.
        for bad in ("javascript:alert(1)", "data:image/png;base64,AAAA", "me.png"):
            response = await client.patch(
                "/api/auth/me", headers=headers, json={"avatar_url": bad}
            )
            assert response.status_code == 422, bad

        # Upload option: real PNG bytes stored under /uploads/avatars.
        uploaded = await client.post(
            "/api/auth/me/avatar", headers=headers,
            json={"content_type": "image/png", "data_base64": PNG_1PX},
        )
        assert uploaded.status_code == 200, uploaded.text
        avatar_url = uploaded.json()["user"]["avatar_url"]
        assert avatar_url.startswith("/uploads/avatars/")
        assert avatar_url.endswith(".png")

        # Fake image (script bytes claiming PNG) rejected by magic check.
        fake = base64.b64encode(b"<script>alert(1)</script>").decode()
        response = await client.post(
            "/api/auth/me/avatar", headers=headers,
            json={"content_type": "image/png", "data_base64": fake},
        )
        assert response.status_code == 422

        # Oversized rejected; wrong type rejected.
        big = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * (2 * 1024 * 1024)).decode()
        response = await client.post(
            "/api/auth/me/avatar", headers=headers,
            json={"content_type": "image/png", "data_base64": big},
        )
        assert response.status_code == 422
        response = await client.post(
            "/api/auth/me/avatar", headers=headers,
            json={"content_type": "image/svg+xml", "data_base64": PNG_1PX},
        )
        assert response.status_code == 422

        # Clear picture -> initials fallback; GET /me reflects it.
        cleared = await client.patch(
            "/api/auth/me", headers=headers, json={"avatar_url": None}
        )
        assert cleared.json()["user"]["avatar_url"] is None
        me = await client.get("/api/auth/me", headers=headers)
        assert me.json()["user"]["email"] == "buyer@twinn.live"

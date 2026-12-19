"""Account sections: profile fields, notification prefs, addresses.

Covers PATCH /api/auth/me username/bio/cover/notification_prefs
(including the 409 username conflict), GET /api/account/profile
follow counts + own shows/shop items, and /api/account/addresses
CRUD with single-default-shipping handling.
"""
from datetime import datetime, timezone
from decimal import Decimal

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.account as account_module
import app.auth as auth_module
from app.auth import DEMO_PASSWORD, hash_password
from app.main import app
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    Bid,
    Order,
    OrderItem,
    OrderStatus,
    KycStatus,
    SellerFollow,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)


@pytest_asyncio.fixture
async def factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    # _current_user opens sessions through app.auth; the account
    # router through app.account. Both must hit the test database.
    for module in (auth_module, account_module):
        monkeypatch.setattr(module, "AsyncSessionLocal", maker)
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    yield maker
    await engine.dispose()


async def _seed(factory):
    async with factory() as session:
        seller = User(email="seller@twinn.live", display_name="Demo Seller",
                      password_hash=hash_password(DEMO_PASSWORD), is_active=True)
        seller2 = User(email="seller2@twinn.live", display_name="Second Seller",
                       password_hash=hash_password(DEMO_PASSWORD), is_active=True)
        buyer = User(email="buyer@twinn.live", display_name="Demo Buyer",
                     password_hash=hash_password(DEMO_PASSWORD), is_active=True)
        session.add_all([seller, seller2, buyer])
        await session.flush()
        session.add_all([
            SellerProfile(user_id=seller.id, store_name="Demo Store",
                          kyc_status=KycStatus.PENDING),
            SellerProfile(user_id=seller2.id, store_name="Second Store",
                          kyc_status=KycStatus.PENDING),
        ])
        show = Show(seller_id=seller.id, title="Friday Collectibles Drop",
                    status=ShowStatus.SCHEDULED, currency="INR",
                    starts_at=datetime(2026, 12, 20, 18, 0, tzinfo=timezone.utc))
        session.add(show)
        await session.flush()
        session.add_all([
            AuctionItem(show_id=show.id, title="Card #1",
                        image_url="https://example.com/card1.png",
                        starting_price=Decimal("500"),
                        min_increment=Decimal("50"),
                        status=AuctionItemStatus.DRAFT),
            AuctionItem(show_id=show.id, title="Card #2",
                        starting_price=Decimal("750.50"),
                        min_increment=Decimal("50"),
                        status=AuctionItemStatus.ACTIVE),
            # buyer + seller2 follow seller; seller follows seller2.
            SellerFollow(follower_id=buyer.id, seller_id=seller.id),
            SellerFollow(follower_id=seller2.id, seller_id=seller.id),
            SellerFollow(follower_id=seller.id, seller_id=seller2.id),
        ])
        await session.commit()
        return {"seller": seller.id, "seller2": seller2.id,
                "buyer": buyer.id, "show": show.id}


async def _headers(client, email):
    response = await client.post(
        "/api/auth/login", json={"email": email, "password": DEMO_PASSWORD}
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}, response.json()


@pytest.mark.asyncio
async def test_patch_profile_fields_and_username_conflict(factory):
    await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        seller_headers, login = await _headers(client, "seller@twinn.live")
        # No handle picked yet: email-prefix fallback, empty prefs.
        assert login["user"]["username"] == "seller"
        assert login["user"]["bio"] is None
        assert login["user"]["cover_url"] is None
        assert login["user"]["notification_prefs"] == {}

        patched = await client.patch(
            "/api/auth/me", headers=seller_headers,
            json={
                "username": "Demo_Seller",  # stored lowercase
                "bio": "Cards and collectibles, live every Friday.",
                "cover_url": "https://example.com/cover.png",
                "notification_prefs": {"push": False, "seller_shows": True},
            },
        )
        assert patched.status_code == 200, patched.text
        user = patched.json()["user"]
        assert user["username"] == "demo_seller"
        assert user["bio"] == "Cards and collectibles, live every Friday."
        assert user["cover_url"] == "https://example.com/cover.png"
        assert user["notification_prefs"] == {"push": False, "seller_shows": True}

        # Re-patching your own username is fine; another account
        # taking it is a 409 (case-insensitively, via lowercasing).
        again = await client.patch(
            "/api/auth/me", headers=seller_headers,
            json={"username": "demo_seller"},
        )
        assert again.status_code == 200, again.text
        buyer_headers, _ = await _headers(client, "buyer@twinn.live")
        conflict = await client.patch(
            "/api/auth/me", headers=buyer_headers,
            json={"username": "DEMO_SELLER"},
        )
        assert conflict.status_code == 409, conflict.text

        # Validation: bad handles, overlong bio, bad cover scheme,
        # unknown / non-bool prefs.
        for body in (
            {"username": "ab"},
            {"username": "bad name!"},
            {"username": "x" * 31},
            {"bio": "x" * 751},
            {"cover_url": "javascript:alert(1)"},
            {"cover_url": "cover.png"},
            {"notification_prefs": {"not_a_pref": True}},
            {"notification_prefs": {"push": "yes"}},
            {"notification_prefs": {"push": 1}},
        ):
            response = await client.patch(
                "/api/auth/me", headers=seller_headers, json=body
            )
            assert response.status_code == 422, (body, response.text)

        # Uploaded-avatar path is an allowed cover; clearing fields
        # restores the fallbacks.
        patched = await client.patch(
            "/api/auth/me", headers=seller_headers,
            json={"cover_url": "/uploads/avatars/cover.png"},
        )
        assert patched.json()["user"]["cover_url"] == "/uploads/avatars/cover.png"
        cleared = await client.patch(
            "/api/auth/me", headers=seller_headers,
            json={"username": None, "bio": None, "cover_url": None},
        )
        assert cleared.json()["user"]["username"] == "seller"
        assert cleared.json()["user"]["bio"] is None
        assert cleared.json()["user"]["cover_url"] is None

        # Login payload carries the saved fields too.
        await client.patch(
            "/api/auth/me", headers=seller_headers,
            json={"username": "demo_seller", "bio": "Back again."},
        )
        _, relogin = await _headers(client, "seller@twinn.live")
        assert relogin["user"]["username"] == "demo_seller"
        assert relogin["user"]["bio"] == "Back again."
        assert relogin["user"]["notification_prefs"] == {
            "push": False, "seller_shows": True,
        }


@pytest.mark.asyncio
async def test_notification_prefs_merge_and_clear(factory):
    await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        headers, _ = await _headers(client, "buyer@twinn.live")
        first = await client.patch(
            "/api/auth/me", headers=headers,
            json={"notification_prefs": {"push": False, "offers": True}},
        )
        assert first.json()["user"]["notification_prefs"] == {
            "push": False, "offers": True,
        }
        # Partial PATCH merges per toggle instead of wiping the rest.
        second = await client.patch(
            "/api/auth/me", headers=headers,
            json={"notification_prefs": {"offers": False, "pre_bids": True}},
        )
        assert second.json()["user"]["notification_prefs"] == {
            "push": False, "offers": False, "pre_bids": True,
        }
        # Every allowlisted key is accepted.
        all_keys = {
            key: True
            for key in (
                "push", "challenges", "followed_users", "offers", "pre_bids",
                "purchases", "recommendations", "referrals", "rewards",
                "saved_content", "social_activity", "seller_auctions",
                "seller_orders", "seller_promote", "seller_promotional",
                "seller_guidance", "seller_shows", "general_promotional",
            )
        }
        full = await client.patch(
            "/api/auth/me", headers=headers,
            json={"notification_prefs": all_keys},
        )
        assert full.status_code == 200, full.text
        assert full.json()["user"]["notification_prefs"] == all_keys
        # Null clears everything.
        cleared = await client.patch(
            "/api/auth/me", headers=headers,
            json={"notification_prefs": None},
        )
        assert cleared.json()["user"]["notification_prefs"] == {}


@pytest.mark.asyncio
async def test_account_profile_counts_shows_and_shop_items(factory):
    ids = await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        assert (await client.get("/api/account/profile")).status_code == 401

        seller_headers, _ = await _headers(client, "seller@twinn.live")
        profile = await client.get("/api/account/profile", headers=seller_headers)
        assert profile.status_code == 200, profile.text
        body = profile.json()
        assert body["followers_count"] == 2
        assert body["following_count"] == 1
        assert body["user"]["followers_count"] == 2
        assert body["user"]["following_count"] == 1
        assert body["user"]["role"] == "seller"
        assert body["user"]["username"] == "seller"

        assert len(body["shows"]) == 1
        show = body["shows"][0]
        assert show["id"] == str(ids["show"])
        assert show["title"] == "Friday Collectibles Drop"
        assert show["status"] == "scheduled"
        assert show["starts_at"].startswith("2026-12-20T18:00")

        items = {item["title"]: item for item in body["shop_items"]}
        assert set(items) == {"Card #1", "Card #2"}
        assert items["Card #1"]["image_url"] == "https://example.com/card1.png"
        assert items["Card #1"]["price"] == "500.00"
        assert items["Card #1"]["status"] == "draft"
        assert items["Card #2"]["price"] == "750.50"
        assert items["Card #2"]["status"] == "active"
        assert items["Card #2"]["show_id"] == str(ids["show"])

        # Buyer: follows one seller, no shows/items of their own.
        buyer_headers, _ = await _headers(client, "buyer@twinn.live")
        buyer_profile = (
            await client.get("/api/account/profile", headers=buyer_headers)
        ).json()
        assert buyer_profile["followers_count"] == 0
        assert buyer_profile["following_count"] == 1
        assert buyer_profile["shows"] == []
        assert buyer_profile["shop_items"] == []
        assert buyer_profile["user"]["role"] == "buyer"


def _address(**overrides):
    body = {
        "full_name": "Indhu Buyer",
        "country": "India",
        "line1": "12 Rose Street",
        "line2": "Near the park",
        "city": "Chennai",
        "state": "Tamil Nadu",
        "postal_code": "600001",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_addresses_crud_and_default_shipping(factory):
    await _seed(factory)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        assert (await client.get("/api/account/addresses")).status_code == 401
        assert (
            await client.post("/api/account/addresses", json=_address())
        ).status_code == 401

        headers, _ = await _headers(client, "buyer@twinn.live")
        assert (
            await client.get("/api/account/addresses", headers=headers)
        ).json() == {"addresses": []}

        # First address becomes the shipping default automatically.
        first = await client.post(
            "/api/account/addresses", headers=headers, json=_address()
        )
        assert first.status_code == 201, first.text
        first = first.json()["address"]
        assert first["is_default_shipping"] is True
        assert first["is_return"] is False
        assert first["line2"] == "Near the park"

        # A new explicit default clears the previous one.
        second = await client.post(
            "/api/account/addresses", headers=headers,
            json=_address(line1="9 Lake Road", line2=None,
                          is_default_shipping=True, is_return=True),
        )
        assert second.status_code == 201, second.text
        second = second.json()["address"]
        assert second["is_default_shipping"] is True
        assert second["is_return"] is True
        assert second["line2"] is None

        listed = (
            await client.get("/api/account/addresses", headers=headers)
        ).json()["addresses"]
        assert [a["id"] for a in listed] == [second["id"], first["id"]]
        assert [a["is_default_shipping"] for a in listed] == [True, False]

        # Non-default create leaves the default alone.
        third = await client.post(
            "/api/account/addresses", headers=headers,
            json=_address(line1="3 Hill View"),
        )
        third = third.json()["address"]
        assert third["is_default_shipping"] is False

        # Validation: blank/missing required fields rejected.
        for body in (_address(line1="  "), _address(postal_code=""),
                     {k: v for k, v in _address().items() if k != "city"}):
            response = await client.post(
                "/api/account/addresses", headers=headers, json=body
            )
            assert response.status_code == 422, (body, response.text)

        # Another account cannot see or delete these addresses.
        other_headers, _ = await _headers(client, "seller@twinn.live")
        assert (
            await client.get("/api/account/addresses", headers=other_headers)
        ).json() == {"addresses": []}
        assert (
            await client.delete(
                f"/api/account/addresses/{first['id']}", headers=other_headers
            )
        ).status_code == 404

        # Deleting the default promotes the oldest remaining address.
        deleted = await client.delete(
            f"/api/account/addresses/{second['id']}", headers=headers
        )
        assert deleted.status_code == 200, deleted.text
        assert deleted.json() == {"deleted": True, "id": second["id"]}
        listed = (
            await client.get("/api/account/addresses", headers=headers)
        ).json()["addresses"]
        assert [(a["id"], a["is_default_shipping"]) for a in listed] == [
            (first["id"], True), (third["id"], False),
        ]

        # Deleting a non-default keeps the default; repeats and bad
        # ids are 404.
        assert (
            await client.delete(
                f"/api/account/addresses/{third['id']}", headers=headers
            )
        ).status_code == 200
        assert (
            await client.delete(
                f"/api/account/addresses/{third['id']}", headers=headers
            )
        ).status_code == 404
        assert (
            await client.delete(
                "/api/account/addresses/not-a-uuid", headers=headers
            )
        ).status_code == 404
        listed = (
            await client.get("/api/account/addresses", headers=headers)
        ).json()["addresses"]
        assert [(a["id"], a["is_default_shipping"]) for a in listed] == [
            (first["id"], True)
        ]


@pytest.mark.asyncio
async def test_account_activity_purchases_and_bids(factory):
    ids = await _seed(factory)
    async with factory() as session:
        from sqlalchemy import select
        item = (await session.scalars(select(AuctionItem))).first()
        session.add(Bid(item_id=item.id, bidder_id=ids["buyer"], amount=Decimal("550")))
        order = Order(buyer_id=ids["buyer"], show_id=ids["show"],
                      status=OrderStatus.PAID, total_amount=Decimal("550"),
                      currency="INR")
        session.add(order)
        await session.flush()
        session.add(OrderItem(order_id=order.id, auction_item_id=item.id,
                              unit_price=Decimal("550"), quantity=1))
        await session.commit()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        assert (await client.get("/api/account/activity")).status_code == 401
        headers, _ = await _headers(client, "buyer@twinn.live")
        result = await client.get("/api/account/activity", headers=headers)
        assert result.status_code == 200, result.text
        body = result.json()
        assert len(body["purchases"]) == 1
        assert body["purchases"][0]["amount"] == "550.00"
        assert len(body["bids"]) == 1
        assert body["bids"][0]["amount"] == "550.00"
        assert body["offers"] == []

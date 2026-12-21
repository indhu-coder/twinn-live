"""Seller-studio listings + shipping (0009): listing types,
quantity, shipping profiles/settings, Buy It Now, giveaway from a
prepared listing, and order shipping status/snapshot.
"""
import os
import sqlite3
import subprocess
import sys
import uuid
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    EscrowLedger,
    Order,
    OrderItem,
    PaymentCapture,
    PaymentMethod,
    SellerFollow,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.shows import (
    AuctionItemInput,
    BuyNowRequest,
    GiveawayRunRequest,
    ListingReorderRequest,
    ListingUpdateRequest,
    MarkShippedRequest,
    ScheduleShowRequest,
    ShippingSettingsUpdateRequest,
    ShippingWebhookRequest,
    StartNextRequest,
    buy_now_listing,
    create_show_listing,
    delete_show_listing,
    generate_shipping_label,
    get_seller_shipping_settings,
    get_show,
    get_show_orders,
    mark_order_shipped,
    reorder_show_listings,
    run_giveaway_listing,
    schedule_show,
    shipping_webhook,
    start_next_auction_item,
    update_seller_shipping_settings,
    update_show_listing,
)


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


class FakeRedis:
    def __init__(self, members=None):
        self.members = members or set()
        self.published = []

    async def smembers(self, key):
        return self.members

    async def publish(self, channel, message):
        self.published.append((channel, message))

    async def scard(self, key):
        return len(self.members)


class FakeAuctionEngine:
    def __init__(self):
        self.configuration = None

    @staticmethod
    def _channel(show_id):
        return f"auction:{show_id}:updates"

    @staticmethod
    def decimal_to_cents(value):
        return int(value * 100)

    async def configure_auction(self, **configuration):
        self.configuration = configuration

    async def get_state(self, auction_id):
        return {"end_time_ms": 456, "next_minimum_bid_cents": 1350}


def _request(redis=None, engine=None):
    return SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(
                redis=redis or FakeRedis(),
                auction_engine=engine or FakeAuctionEngine(),
            )
        )
    )


async def _seed(session_factory, *, show_status=ShowStatus.LIVE):
    seller_id, buyer_id, show_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    id=seller_id,
                    email="seller@example.test",
                    display_name="Seller",
                    is_active=True,
                ),
                User(
                    id=buyer_id,
                    email="buyer@example.test",
                    display_name="Buyer",
                    is_active=True,
                ),
                SellerProfile(user_id=seller_id, store_name="Studio"),
                Show(
                    id=show_id,
                    seller_id=seller_id,
                    title="Live sale",
                    status=show_status,
                    currency="INR",
                ),
            ]
        )
        await session.commit()
    return seller_id, buyer_id, show_id


async def _add_demo_payment(session_factory, buyer_id):
    async with session_factory() as session:
        session.add(
            PaymentMethod(
                user_id=buyer_id,
                provider="razorpay",
                provider_customer_id=f"cus_demo_{buyer_id.hex[:8]}",
                provider_payment_method_id=f"pay_demo_{buyer_id.hex[:8]}",
                currency="INR",
                verified=True,
                is_default=True,
            )
        )
        await session.commit()


@pytest.mark.asyncio
async def test_shipping_settings_defaults_patch_and_guards(session_factory):
    seller_id, buyer_id, _show_id = await _seed(session_factory)
    async with session_factory() as session:
        settings = await get_seller_shipping_settings(
            {"sub": str(seller_id)}, session
        )
        assert settings["shipping_profile_name"] == "Standard"
        assert settings["shipping_weight_grams"] == 500
        assert settings["shipping_paid_by"] == "buyer"
        assert settings["dispatch_days"] == 2

        updated = await update_seller_shipping_settings(
            ShippingSettingsUpdateRequest(
                shipping_profile_name="Cards envelope",
                shipping_weight_grams=100,
                shipping_cost_cents=4900,
                dispatch_days=1,
                carrier="India Post",
            ),
            {"sub": str(seller_id)},
            session,
        )
        assert updated["shipping_cost"] == "49.00"
        assert updated["carrier"] == "India Post"

        # Switching to free zeroes the stored cost.
        freed = await update_seller_shipping_settings(
            ShippingSettingsUpdateRequest(shipping_paid_by="free"),
            {"sub": str(seller_id)},
            session,
        )
        assert freed["shipping_cost_cents"] == 0

        # A cost on its own while shipping is free is contradictory.
        with pytest.raises(HTTPException) as excinfo:
            await update_seller_shipping_settings(
                ShippingSettingsUpdateRequest(shipping_cost_cents=100),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 422

        with pytest.raises(HTTPException) as excinfo:
            await get_seller_shipping_settings(
                {"sub": str(buyer_id)}, session
            )
        assert excinfo.value.status_code == 403


@pytest.mark.asyncio
async def test_schedule_mixed_listings_inherit_shipping_defaults(
    session_factory,
):
    seller_id, _buyer_id, _show_id = await _seed(
        session_factory, show_status=ShowStatus.SCHEDULED
    )
    async with session_factory() as session:
        await update_seller_shipping_settings(
            ShippingSettingsUpdateRequest(
                shipping_profile_name="Parcel",
                shipping_weight_grams=800,
                shipping_cost_cents=9900,
                shipping_paid_by="seller",
            ),
            {"sub": str(seller_id)},
            session,
        )
        result = await schedule_show(
            ScheduleShowRequest(
                title="Mixed show",
                currency="INR",
                items=[
                    AuctionItemInput(
                        title="Auction card",
                        starting_price=Decimal("100.00"),
                        category="Cards",
                        condition="like_new",
                    ),
                    AuctionItemInput(
                        title="Buy now box",
                        listing_type="buy_now",
                        starting_price=Decimal("499.00"),
                        quantity=5,
                        shipping_paid_by="buyer",
                        shipping_cost_cents=4900,
                        weight_grams=1200,
                    ),
                    AuctionItemInput(
                        title="Giveaway pack",
                        listing_type="giveaway",
                        starting_price=Decimal("50.00"),
                        giveaway_followers_only=True,
                    ),
                ],
            ),
            {"sub": str(seller_id)},
            session,
        )
        auction, buy_now, giveaway = result["items"]
        # Inherited seller defaults.
        assert auction["shipping_profile_name"] == "Parcel"
        assert auction["weight_grams"] == 800
        assert auction["shipping_paid_by"] == "seller"
        assert auction["shipping"]["label"] == "Shipping paid by seller"
        assert auction["condition"] == "like_new"
        assert auction["sort_order"] == 0
        # Explicit overrides win; buyer shipping display data.
        assert buy_now["buy_now_price"] == "499.00"
        assert buy_now["quantity"] == 5
        assert buy_now["shipping"]["buyer_pays_cents"] == 4900
        assert buy_now["shipping"]["label"] == "+49.00 INR shipping"
        # Giveaways are always free.
        assert giveaway["starting_price"] == "0.00"
        assert giveaway["giveaway_followers_only"] is True

        payload = await get_show(result["show_id"], session, _request())
        assert payload["seller_shipping"]["shipping_profile_name"] == "Parcel"
        assert [i["listing_type"] for i in payload["items"]] == [
            "auction",
            "buy_now",
            "giveaway",
        ]

    with pytest.raises(ValidationError):
        AuctionItemInput(title="No price", listing_type="buy_now")


@pytest.mark.asyncio
async def test_listing_crud_reorder_and_guards(session_factory):
    seller_id, buyer_id, show_id = await _seed(
        session_factory, show_status=ShowStatus.SCHEDULED
    )
    async with session_factory() as session:
        first = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="First", starting_price=Decimal("10.00")
            ),
            {"sub": str(seller_id)},
            session,
        )
        second = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Second",
                listing_type="buy_now",
                starting_price=Decimal("20.00"),
                quantity=3,
            ),
            {"sub": str(seller_id)},
            session,
        )
        assert second["sort_order"] == first["sort_order"] + 1

        edited = await update_show_listing(
            str(show_id),
            second["item_id"],
            ListingUpdateRequest(
                title="Second (revised)",
                quantity=2,
                shipping_paid_by="free",
                shipping_cost_cents=0,
            ),
            {"sub": str(seller_id)},
            session,
        )
        assert edited["title"] == "Second (revised)"
        assert edited["quantity"] == 2
        assert edited["shipping"]["label"] == "Free shipping"

        reordered = await reorder_show_listings(
            str(show_id),
            ListingReorderRequest(
                item_ids=[
                    uuid.UUID(second["item_id"]),
                    uuid.UUID(first["item_id"]),
                ]
            ),
            {"sub": str(seller_id)},
            session,
        )
        assert [i["title"] for i in reordered["items"]] == [
            "Second (revised)",
            "First",
        ]
        assert reordered["items"][0]["queue_position"] == 0

        with pytest.raises(HTTPException) as excinfo:
            await reorder_show_listings(
                str(show_id),
                ListingReorderRequest(
                    item_ids=[uuid.UUID(first["item_id"])]
                ),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 422

        # Non-owner cannot see/edit the show's listings.
        with pytest.raises(HTTPException) as excinfo:
            await create_show_listing(
                str(show_id),
                AuctionItemInput(
                    title="Hijack", starting_price=Decimal("1.00")
                ),
                {"sub": str(buyer_id)},
                session,
            )
        assert excinfo.value.status_code == 404

        deleted = await delete_show_listing(
            str(show_id),
            first["item_id"],
            {"sub": str(seller_id)},
            session,
        )
        assert deleted["deleted_item_id"] == first["item_id"]
        assert [i["sort_order"] for i in deleted["items"]] == [0]

        # Sold listings are frozen for edit and delete.
        item = await session.get(
            AuctionItem, uuid.UUID(second["item_id"])
        )
        item.status = AuctionItemStatus.SOLD
        await session.commit()
        for call in (
            update_show_listing(
                str(show_id),
                second["item_id"],
                ListingUpdateRequest(title="Nope"),
                {"sub": str(seller_id)},
                session,
            ),
            delete_show_listing(
                str(show_id),
                second["item_id"],
                {"sub": str(seller_id)},
                session,
            ),
        ):
            with pytest.raises(HTTPException) as excinfo:
                await call
            assert excinfo.value.status_code == 409


@pytest.mark.asyncio
async def test_start_next_skips_buy_now_and_giveaway(session_factory):
    seller_id, _buyer_id, show_id = await _seed(
        session_factory, show_status=ShowStatus.SCHEDULED
    )
    async with session_factory() as session:
        buy_now = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="BIN first in queue",
                listing_type="buy_now",
                starting_price=Decimal("20.00"),
            ),
            {"sub": str(seller_id)},
            session,
        )
        await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Giveaway", listing_type="giveaway"
            ),
            {"sub": str(seller_id)},
            session,
        )
        auction = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Real auction", starting_price=Decimal("10.00")
            ),
            {"sub": str(seller_id)},
            session,
        )

        with pytest.raises(HTTPException) as excinfo:
            await start_next_auction_item(
                str(show_id),
                StartNextRequest(item_id=uuid.UUID(buy_now["item_id"])),
                _request(),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 409

        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(),
            _request(),
            {"sub": str(seller_id)},
            session,
        )
        assert result["item_id"] == auction["item_id"]
        assert result["listing_type"] == "auction"


@pytest.mark.asyncio
async def test_buy_now_demo_payment_decrements_and_snapshots(
    session_factory, monkeypatch
):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    seller_id, buyer_id, show_id = await _seed(session_factory)
    await _add_demo_payment(session_factory, buyer_id)
    async with session_factory() as session:
        listing = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Sealed box",
                listing_type="buy_now",
                starting_price=Decimal("499.00"),
                quantity=3,
                shipping_paid_by="buyer",
                shipping_cost_cents=4900,
            ),
            {"sub": str(seller_id)},
            session,
        )

        result = await buy_now_listing(
            str(show_id),
            listing["item_id"],
            BuyNowRequest(quantity=2, idempotency_key="tap-1"),
            _request(),
            {"sub": str(buyer_id)},
            session,
        )
        assert result["quantity_remaining"] == 1
        assert result["subtotal"] == "998.00"
        assert result["buyer_shipping_cents"] == 9800
        assert result["total_amount"] == "1096.00"
        assert result["payment"]["demo"] is True
        assert "no real money" in result["payment"]["note"]
        assert result["shipping_status"] == "pending"

        # Retried tap with the same key replays, never double-buys.
        replay = await buy_now_listing(
            str(show_id),
            listing["item_id"],
            BuyNowRequest(quantity=2, idempotency_key="tap-1"),
            _request(),
            {"sub": str(buyer_id)},
            session,
        )
        assert replay["idempotent_replay"] is True
        assert replay["order_id"] == result["order_id"]

        order = await session.get(Order, uuid.UUID(result["order_id"]))
        assert order.total_amount == Decimal("1096.00")
        assert order.shipping_cost_cents == 9800
        assert order.shipping_paid_by == "buyer"
        lines = list(
            (
                await session.scalars(
                    select(OrderItem).where(
                        OrderItem.order_id == order.id
                    )
                )
            ).all()
        )
        assert len(lines) == 1
        assert lines[0].quantity == 2
        assert lines[0].shipping_cost_cents == 9800
        escrow = await session.scalar(
            select(EscrowLedger).where(EscrowLedger.order_id == order.id)
        )
        assert escrow.amount == Decimal("998.00")
        capture = await session.scalar(
            select(PaymentCapture).where(
                PaymentCapture.auction_item_id
                == uuid.UUID(listing["item_id"])
            )
        )
        assert capture.amount == Decimal("1096.00")
        assert capture.status == "succeeded"

        # Last unit sells out the listing; the next buy is refused.
        last = await buy_now_listing(
            str(show_id),
            listing["item_id"],
            BuyNowRequest(quantity=1),
            _request(),
            {"sub": str(buyer_id)},
            session,
        )
        assert last["quantity_remaining"] == 0
        item = await session.get(
            AuctionItem, uuid.UUID(listing["item_id"])
        )
        assert item.status == AuctionItemStatus.SOLD
        with pytest.raises(HTTPException) as excinfo:
            await buy_now_listing(
                str(show_id),
                listing["item_id"],
                BuyNowRequest(quantity=1),
                _request(),
                {"sub": str(buyer_id)},
                session,
            )
        assert excinfo.value.status_code == 409


@pytest.mark.asyncio
async def test_buy_now_guards(session_factory, monkeypatch):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    seller_id, buyer_id, show_id = await _seed(
        session_factory, show_status=ShowStatus.SCHEDULED
    )
    async with session_factory() as session:
        listing = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Box",
                listing_type="buy_now",
                starting_price=Decimal("100.00"),
            ),
            {"sub": str(seller_id)},
            session,
        )
        auction = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Card", starting_price=Decimal("100.00")
            ),
            {"sub": str(seller_id)},
            session,
        )
        # Not live yet.
        with pytest.raises(HTTPException) as excinfo:
            await buy_now_listing(
                str(show_id),
                listing["item_id"],
                BuyNowRequest(),
                _request(),
                {"sub": str(buyer_id)},
                session,
            )
        assert excinfo.value.status_code == 409
        # Seller cannot buy their own listing.
        with pytest.raises(HTTPException) as excinfo:
            await buy_now_listing(
                str(show_id),
                listing["item_id"],
                BuyNowRequest(),
                _request(),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 409
        # Auction listings are not Buy It Now.
        show = await session.get(Show, show_id)
        show.status = ShowStatus.LIVE
        await session.commit()
        with pytest.raises(HTTPException) as excinfo:
            await buy_now_listing(
                str(show_id),
                auction["item_id"],
                BuyNowRequest(),
                _request(),
                {"sub": str(buyer_id)},
                session,
            )
        assert excinfo.value.status_code == 409
        # Demo mode: no payment verification at all — Buy Now succeeds
        # with no payment method on file.
        result = await buy_now_listing(
            str(show_id),
            listing["item_id"],
            BuyNowRequest(),
            _request(),
            {"sub": str(buyer_id)},
            session,
        )
        assert result["quantity_remaining"] == 0
        item = await session.get(
            AuctionItem, uuid.UUID(listing["item_id"])
        )
        assert item.quantity == 0


@pytest.mark.asyncio
async def test_giveaway_from_listing_followers_only(session_factory):
    seller_id, follower_id, show_id = await _seed(session_factory)
    stranger_id = uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    id=stranger_id,
                    email="stranger@example.test",
                    display_name="Stranger",
                    is_active=True,
                ),
                SellerFollow(
                    follower_id=follower_id, seller_id=seller_id
                ),
            ]
        )
        await session.commit()
        listing = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Follower pack",
                listing_type="giveaway",
                quantity=2,
                giveaway_followers_only=True,
                shipping_paid_by="buyer",
                shipping_cost_cents=4900,
            ),
            {"sub": str(seller_id)},
            session,
        )
        redis = FakeRedis(
            {str(seller_id), str(follower_id), str(stranger_id)}
        )
        result = await run_giveaway_listing(
            str(show_id),
            listing["item_id"],
            _request(redis=redis),
            None,
            {"sub": str(seller_id)},
            session,
        )
        # Only the follower can win, however the draw lands.
        assert result["winner_id"] == str(follower_id)
        assert result["followers_only"] is True
        assert result["quantity_remaining"] == 1
        assert result["shipping_due_cents"] == 4900
        order = await session.get(Order, uuid.UUID(result["order_id"]))
        assert order.total_amount == Decimal("0.00")
        assert order.shipping_cost_cents == 4900
        assert order.shipping_status == "pending"

        # No followers watching: refuse instead of picking anyone.
        with pytest.raises(HTTPException) as excinfo:
            await run_giveaway_listing(
                str(show_id),
                listing["item_id"],
                _request(redis=FakeRedis({str(stranger_id)})),
                GiveawayRunRequest(),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 409

        # Second unit can still be awarded (repeat line, same item).
        again = await run_giveaway_listing(
            str(show_id),
            listing["item_id"],
            _request(redis=FakeRedis({str(follower_id)})),
            None,
            {"sub": str(seller_id)},
            session,
        )
        assert again["quantity_remaining"] == 0
        item = await session.get(
            AuctionItem, uuid.UUID(listing["item_id"])
        )
        assert item.status == AuctionItemStatus.SOLD
        lines = list(
            (
                await session.scalars(
                    select(OrderItem).where(
                        OrderItem.auction_item_id == item.id
                    )
                )
            ).all()
        )
        assert len(lines) == 2


@pytest.mark.asyncio
async def test_orders_shipping_label_ship_and_delivered(
    session_factory, monkeypatch
):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    monkeypatch.setenv("SHIPPING_WEBHOOK_SECRET", "test-shipping-secret")
    seller_id, buyer_id, show_id = await _seed(session_factory)
    await _add_demo_payment(session_factory, buyer_id)
    async with session_factory() as session:
        listing = await create_show_listing(
            str(show_id),
            AuctionItemInput(
                title="Box",
                listing_type="buy_now",
                starting_price=Decimal("100.00"),
                shipping_paid_by="buyer",
                shipping_cost_cents=4900,
                weight_grams=600,
            ),
            {"sub": str(seller_id)},
            session,
        )
        bought = await buy_now_listing(
            str(show_id),
            listing["item_id"],
            BuyNowRequest(),
            _request(),
            {"sub": str(buyer_id)},
            session,
        )

        orders = await get_show_orders(
            str(show_id), {"sub": str(seller_id)}, session, _request()
        )
        [order_payload] = orders["orders"]
        assert order_payload["shipping_status"] == "pending"
        assert order_payload["shipping_cost_cents"] == 4900
        assert order_payload["shipping_cost"] == "49.00"
        assert order_payload["shipping_paid_by"] == "buyer"
        assert order_payload["combined_weight_grams"] == 600
        assert order_payload["items"][0]["listing_type"] == "buy_now"
        assert order_payload["items"][0]["quantity"] == 1

        # Mark shipped (prototype tracking generated).
        shipped = await mark_order_shipped(
            str(show_id),
            bought["order_id"],
            MarkShippedRequest(carrier="India Post"),
            {"sub": str(seller_id)},
            session,
        )
        assert shipped["shipping_status"] == "shipped"
        assert shipped["tracking_id"].startswith("SHIPPO-")
        assert shipped["shipped_at"]
        with pytest.raises(HTTPException) as excinfo:
            await mark_order_shipped(
                str(show_id),
                bought["order_id"],
                None,
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 409

        # Delivery webhook flips status and releases escrow.
        delivered = await shipping_webhook(
            ShippingWebhookRequest(
                tracking_id=shipped["tracking_id"], status="delivered"
            ),
            "test-shipping-secret",
            session,
        )
        assert delivered["shipping_status"] == "delivered"
        assert delivered["released_entries"] == 1

        # Label flow on a second order: pending -> label_created.
        other_buyer = uuid.uuid4()
        session.add(
            User(
                id=other_buyer,
                email="other@example.test",
                display_name="Other",
                is_active=True,
            )
        )
        show = await session.get(Show, show_id)
        show.status = ShowStatus.ENDED
        await session.commit()
        # Show ended: seed the second paid order directly.
        order2 = Order(
            buyer_id=other_buyer,
            show_id=show_id,
            status="paid",
            total_amount=Decimal("10.00"),
            currency="INR",
        )
        session.add(order2)
        await session.commit()
        label = await generate_shipping_label(
            str(show_id),
            str(order2.id),
            {"sub": str(seller_id)},
            session,
        )
        assert label["shipping_status"] == "label_created"
        assert label["prototype"] is True


def test_migration_0009_upgrades_0008_schema(tmp_path):
    """0009 alone against a 0008-shaped schema (the full chain is
    Postgres/MySQL-only: 0002 already cannot run on SQLite)."""
    db_path = tmp_path / "mig9.db"
    connection = sqlite3.connect(db_path)
    connection.executescript(
        """
        CREATE TABLE alembic_version (
            version_num VARCHAR(32) NOT NULL PRIMARY KEY
        );
        INSERT INTO alembic_version VALUES ('0008_account_sections');
        CREATE TABLE seller_profiles (
            user_id CHAR(36) PRIMARY KEY, store_name VARCHAR(160)
        );
        CREATE TABLE auction_items (
            id CHAR(36) PRIMARY KEY, show_id CHAR(36),
            title VARCHAR(200), weight NUMERIC(10,3) DEFAULT 0,
            queue_position INTEGER DEFAULT 0
        );
        INSERT INTO auction_items
            VALUES ('item-1', 'show-1', 'Camera', 0.750, 3);
        CREATE TABLE orders (
            id CHAR(36) PRIMARY KEY, buyer_id CHAR(36), show_id CHAR(36)
        );
        CREATE TABLE order_items (
            id CHAR(36) PRIMARY KEY, order_id CHAR(36),
            auction_item_id CHAR(36),
            CONSTRAINT uq_order_items_auction_item
                UNIQUE (auction_item_id)
        );
        CREATE TABLE escrow_ledger (
            id CHAR(36) PRIMARY KEY, auction_item_id CHAR(36),
            CONSTRAINT uq_escrow_ledger_auction_item
                UNIQUE (auction_item_id)
        );
        CREATE TABLE payment_captures (
            id CHAR(36) PRIMARY KEY, auction_item_id CHAR(36) UNIQUE
        );
        INSERT INTO order_items VALUES ('oi-1', 'o-1', 'item-1');
        """
    )
    connection.commit()
    connection.close()

    backend_dir = Path(__file__).resolve().parent.parent
    env = {
        **os.environ,
        "DATABASE_URL": f"sqlite+aiosqlite:///{db_path}",
    }
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr

    connection = sqlite3.connect(db_path)
    row = connection.execute(
        "SELECT listing_type, quantity, sort_order, weight_grams, "
        "shipping_paid_by, giveaway_followers_only FROM auction_items"
    ).fetchone()
    assert row == ("auction", 1, 3, 750, "buyer", 0)
    order_columns = {
        r[1] for r in connection.execute("PRAGMA table_info(orders)")
    }
    assert {
        "shipping_status",
        "shipping_cost_cents",
        "shipping_paid_by",
        "shipped_at",
    } <= order_columns
    seller_columns = {
        r[1]
        for r in connection.execute("PRAGMA table_info(seller_profiles)")
    }
    assert {
        "shipping_profile_name",
        "shipping_weight_grams",
        "shipping_cost_cents",
        "shipping_paid_by",
        "dispatch_days",
        "carrier",
    } <= seller_columns
    # Repeat order lines for one item are allowed after 0009.
    connection.execute(
        "INSERT INTO order_items (id, order_id, auction_item_id) "
        "VALUES ('oi-2', 'o-2', 'item-1')"
    )
    connection.commit()
    connection.close()


@pytest.mark.asyncio
async def test_go_live_without_selection_starts_first_queued_auction(session_factory):
    """Go Live tap only: no pin/select step, first queued product live."""
    seller_id, _buyer_id, show_id = await _seed(
        session_factory, show_status=ShowStatus.SCHEDULED
    )
    async with session_factory() as session:
        first = await create_show_listing(
            str(show_id),
            AuctionItemInput(title="First queued", starting_price=Decimal("10.00")),
            {"sub": str(seller_id)},
            session,
        )
        await create_show_listing(
            str(show_id),
            AuctionItemInput(title="Second queued", starting_price=Decimal("20.00")),
            {"sub": str(seller_id)},
            session,
        )
        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(),
            _request(),
            {"sub": str(seller_id)},
            session,
        )
        assert result["item_id"] == first["item_id"]
        assert result["title"] == "First queued"

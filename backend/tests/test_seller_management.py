from decimal import Decimal
from types import SimpleNamespace
import uuid

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    EscrowEntryType,
    EscrowLedger,
    EscrowStatus,
    Order,
    OrderItem,
    OrderStatus,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from fastapi import HTTPException

from app.shows import (
    GiveawayRequest,
    ShippingWebhookRequest,
    StartNextRequest,
    end_show,
    run_giveaway,
    shipping_webhook,
    start_next_auction_item,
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
    def __init__(self, members: set[str] | None = None):
        self.members = members or set()
        self.published: list[tuple[str, str]] = []

    async def smembers(self, key: str) -> set[str]:
        return self.members

    async def publish(self, channel: str, message: str) -> None:
        self.published.append((channel, message))


class FakeAuctionEngine:
    def __init__(self, configure_error: Exception | None = None):
        self.configuration: dict | None = None
        self.configure_error = configure_error
        self.expired_auction_ids: list[str] = []

    @staticmethod
    def _channel(show_id: str) -> str:
        return f"auction:{show_id}:updates"

    @staticmethod
    def decimal_to_cents(value: Decimal) -> int:
        return int(value * 100)

    async def configure_auction(self, **configuration) -> None:
        if self.configure_error is not None:
            raise self.configure_error
        self.configuration = configuration

    async def get_state(self, auction_id: str) -> dict:
        return {
            "auction_id": auction_id,
            "end_time_ms": 456,
            "next_minimum_bid_cents": 1350,
        }

    async def expire_auction(self, auction_id: str) -> bool:
        self.expired_auction_ids.append(auction_id)
        return True


@pytest.mark.asyncio
async def test_start_next_pins_item_and_initializes_redis_auction(session_factory):
    seller_id = uuid.uuid4()
    show_id = uuid.uuid4()
    item_id = uuid.uuid4()
    following_item_id = uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    id=seller_id,
                    email="seller@example.test",
                    display_name="Seller",
                    is_active=True,
                ),
                SellerProfile(user_id=seller_id, store_name="Seller Studio"),
                Show(id=show_id, seller_id=seller_id, title="Live sale"),
                AuctionItem(
                    id=item_id,
                    show_id=show_id,
                    title="Vintage camera",
                    starting_price=Decimal("12.50"),
                    min_increment=Decimal("1.00"),
                    weight=Decimal("0.750"),
                    status=AuctionItemStatus.DRAFT,
                ),
                AuctionItem(
                    id=following_item_id,
                    show_id=show_id,
                    title="Next queued item",
                    starting_price=Decimal("5.00"),
                    min_increment=Decimal("0.50"),
                    weight=Decimal("0.250"),
                    queue_position=1,
                    status=AuctionItemStatus.DRAFT,
                ),
            ]
        )
        await session.commit()

        redis = FakeRedis()
        auction_engine = FakeAuctionEngine()
        request = SimpleNamespace(
            app=SimpleNamespace(
                state=SimpleNamespace(redis=redis, auction_engine=auction_engine)
            )
        )
        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(),
            request,
            {"sub": str(seller_id)},
            session,
        )

        item = await session.get(AuctionItem, item_id)
        show = await session.get(Show, show_id)
        assert item.status == AuctionItemStatus.ACTIVE
        assert show.status == ShowStatus.LIVE
        assert result["item_id"] == str(item_id)
        assert auction_engine.configuration["current_price"] == Decimal("12.50")
        # Settlement must receive the item ID, not the show/auction ID.
        assert auction_engine.configuration["pinned_item_id"] == str(item_id)
        assert auction_engine.configuration["show_id"] == str(show_id)
        assert auction_engine.configuration["auction_id"] == str(show_id)
        assert len(redis.published) == 1
        assert '"type":"ITEM_PINNED"' in redis.published[0][1]


@pytest.mark.asyncio
async def test_giveaway_awards_active_viewer_and_bundles_zero_cost_item(session_factory):
    seller_id = uuid.uuid4()
    viewer_id = uuid.uuid4()
    show_id = uuid.uuid4()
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
                    id=viewer_id,
                    email="viewer@example.test",
                    display_name="Viewer",
                    is_active=True,
                ),
                SellerProfile(user_id=seller_id, store_name="Giveaway Studio"),
                Show(
                    id=show_id,
                    seller_id=seller_id,
                    title="Giveaway show",
                    status=ShowStatus.LIVE,
                ),
            ]
        )
        await session.commit()

        request = SimpleNamespace(
            app=SimpleNamespace(
                state=SimpleNamespace(redis=FakeRedis({str(seller_id), str(viewer_id)}))
            )
        )
        result = await run_giveaway(
            str(show_id),
            GiveawayRequest(title="Bonus collectible", weight=Decimal("0.250")),
            request,
            {"sub": str(seller_id)},
            session,
        )

        order = await session.scalar(select(Order).where(Order.id == uuid.UUID(result["order_id"])))
        bundled_item = await session.scalar(
            select(AuctionItem).where(AuctionItem.id == uuid.UUID(result["item_id"]))
        )
        order_item = await session.scalar(
            select(OrderItem).where(OrderItem.auction_item_id == bundled_item.id)
        )
        assert result["winner_id"] == str(viewer_id)
        assert order.buyer_id == viewer_id
        assert order.status == OrderStatus.PAID
        assert order.total_amount == Decimal("0.00")
        assert order_item.unit_price == Decimal("0.00")
        assert bundled_item.weight == Decimal("0.250")


@pytest.mark.asyncio
async def test_delivery_webhook_releases_held_escrow(session_factory, monkeypatch):
    seller_id = uuid.uuid4()
    buyer_id = uuid.uuid4()
    show_id = uuid.uuid4()
    item_id = uuid.uuid4()
    order_id = uuid.uuid4()
    monkeypatch.setenv("SHIPPING_WEBHOOK_SECRET", "test-shipping-secret")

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
                SellerProfile(user_id=seller_id, store_name="Shipping Studio"),
                Show(id=show_id, seller_id=seller_id, title="Shipped show"),
                AuctionItem(
                    id=item_id,
                    show_id=show_id,
                    title="Delivered item",
                    starting_price=Decimal("20.00"),
                ),
                Order(
                    id=order_id,
                    buyer_id=buyer_id,
                    show_id=show_id,
                    status=OrderStatus.PAID,
                    total_amount=Decimal("20.00"),
                    shipping_tracking_id="SHIPPO-DELIVERED",
                ),
                EscrowLedger(
                    order_id=order_id,
                    auction_item_id=item_id,
                    entry_type=EscrowEntryType.HOLD,
                    amount=Decimal("20.00"),
                    currency="USD",
                    platform_commission=Decimal("1.60"),
                    seller_net=Decimal("18.40"),
                    status=EscrowStatus.HELD,
                    idempotency_key=f"{item_id}:{buyer_id}",
                ),
            ]
        )
        await session.commit()

        response = await shipping_webhook(
            ShippingWebhookRequest(
                tracking_id="SHIPPO-DELIVERED",
                status="delivered",
            ),
            "test-shipping-secret",
            session,
        )

        ledger = await session.scalar(
            select(EscrowLedger).where(EscrowLedger.auction_item_id == item_id)
        )
        assert response["released_entries"] == 1
        assert ledger.status == EscrowStatus.RELEASED

        repeated_response = await shipping_webhook(
            ShippingWebhookRequest(
                tracking_id="SHIPPO-DELIVERED",
                status="delivered",
            ),
            "test-shipping-secret",
            session,
        )
        assert repeated_response["released_entries"] == 0


async def _seed_show_with_item(session_factory, *, show_status=ShowStatus.SCHEDULED):
    seller_id = uuid.uuid4()
    show_id = uuid.uuid4()
    item_id = uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    id=seller_id,
                    email="seller@example.test",
                    display_name="Seller",
                    is_active=True,
                ),
                SellerProfile(user_id=seller_id, store_name="Seller Studio"),
                Show(
                    id=show_id,
                    seller_id=seller_id,
                    title="Live sale",
                    status=show_status,
                ),
                AuctionItem(
                    id=item_id,
                    show_id=show_id,
                    title="Vintage camera",
                    starting_price=Decimal("12.50"),
                    min_increment=Decimal("1.00"),
                    weight=Decimal("0.750"),
                    status=AuctionItemStatus.DRAFT,
                ),
            ]
        )
        await session.commit()
    return seller_id, show_id, item_id


@pytest.mark.asyncio
async def test_start_next_rolls_back_when_redis_configure_fails(session_factory):
    seller_id, show_id, item_id = await _seed_show_with_item(session_factory)
    auction_engine = FakeAuctionEngine(
        configure_error=ConnectionError("redis unavailable")
    )
    request = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(redis=FakeRedis(), auction_engine=auction_engine)
        )
    )
    async with session_factory() as session:
        with pytest.raises(HTTPException) as excinfo:
            await start_next_auction_item(
                str(show_id),
                StartNextRequest(),
                request,
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 503

    async with session_factory() as session:
        item = await session.get(AuctionItem, item_id)
        show = await session.get(Show, show_id)
        # Not stuck ACTIVE/LIVE: the seller can retry start-next.
        assert item.status == AuctionItemStatus.DRAFT
        assert show.status == ShowStatus.SCHEDULED


@pytest.mark.asyncio
async def test_end_show_expires_redis_auction(session_factory):
    seller_id, show_id, _item_id = await _seed_show_with_item(
        session_factory, show_status=ShowStatus.LIVE
    )
    auction_engine = FakeAuctionEngine()
    request = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(redis=FakeRedis(), auction_engine=auction_engine)
        )
    )
    async with session_factory() as session:
        result = await end_show(
            str(show_id), request, {"sub": str(seller_id)}, session
        )
        show = await session.get(Show, show_id)
        assert show.status == ShowStatus.ENDED
    assert result["status"] == ShowStatus.ENDED.value
    assert result["auction_expired"] is True
    assert auction_engine.expired_auction_ids == [str(show_id)]

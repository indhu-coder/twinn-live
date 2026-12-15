"""Stale LIVE labels: feed summary + SHOW_ENDED broadcast.

Repro: some tab still showed LIVE after ending the live show. Causes:
home header pill was static, Home/Categories fetched once, and the
feed summary reported any ACTIVE item as live_item even for ended
shows / expired auctions. Ending between items also published no
event to connected live rooms.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.shows import _show_summary, end_show


def _show(status, item_status=AuctionItemStatus.ACTIVE):
    seller_id = uuid.uuid4()
    show = Show(
        id=uuid.uuid4(),
        seller_id=seller_id,
        title="Sneaker Night",
        status=status,
        currency="INR",
        created_at=datetime.now(timezone.utc),
    )
    item = AuctionItem(
        id=uuid.uuid4(),
        show_id=show.id,
        title="Nike Air Zoom Sneakers #6",
        image_url="https://example.com/nike.jpg",
        starting_price=Decimal("4999.00"),
        min_increment=Decimal("250.00"),
        queue_position=0,
        status=item_status,
        created_at=datetime.now(timezone.utc),
    )
    show.items = [item]
    show.seller = SellerProfile(user_id=seller_id, store_name="Twinn Demo Store")
    return show, item


def test_ended_show_is_never_live_even_with_active_item():
    show, _ = _show(ShowStatus.ENDED)
    summary = _show_summary(show, {"status": "LIVE", "is_ended": False})
    assert summary["status"] == "ended"
    assert summary["is_live"] is False
    assert summary["live_item"] is None
    assert "Nike Air Zoom Sneakers #6" in summary["item_titles"]


def test_expired_active_item_is_not_live_item():
    show, item = _show(ShowStatus.LIVE)
    past = (datetime.now(timezone.utc) - timedelta(seconds=5)).timestamp() * 1000
    summary = _show_summary(
        show,
        {
            "status": "LIVE",
            "is_ended": True,
            "pinned_item_id": str(item.id),
            "settlement_status": "pending",
            "end_time_ms": past,
        },
    )
    assert summary["status"] == "live"  # show open, between items
    assert summary["is_live"] is False
    assert summary["live_item"] is None


def test_between_items_show_has_no_live_item():
    show, _ = _show(ShowStatus.LIVE, AuctionItemStatus.SOLD)
    summary = _show_summary(show, {"status": "ENDED", "is_ended": True})
    assert summary["is_live"] is False
    assert summary["live_item"] is None


def test_running_auction_is_live():
    show, item = _show(ShowStatus.LIVE)
    future = (datetime.now(timezone.utc) + timedelta(seconds=30)).timestamp() * 1000
    summary = _show_summary(
        show,
        {
            "status": "LIVE",
            "is_ended": False,
            "pinned_item_id": str(item.id),
            "settlement_status": "live",
            "end_time_ms": future,
        },
    )
    assert summary["is_live"] is True
    assert summary["live_item"]["title"] == "Nike Air Zoom Sneakers #6"


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


class FakeRedis:
    def __init__(self):
        self.published = []

    async def publish(self, channel, payload):
        self.published.append((channel, payload))


class FakeEngine:
    """Between items: no live auction to expire."""

    def __init__(self, redis):
        self.redis = redis

    async def get_state(self, auction_id):
        return {"status": "ENDED", "is_ended": True}

    async def expire_auction(self, auction_id):
        return False

    @staticmethod
    def _channel(auction_id):
        return f"auction:{auction_id}:updates"


@pytest.mark.asyncio
async def test_end_show_between_items_publishes_show_ended(session_factory):
    seller_id, show_id = uuid.uuid4(), uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                User(id=seller_id, email="seller@twinn.live", display_name="Seller"),
                SellerProfile(user_id=seller_id, store_name="Store"),
                Show(
                    id=show_id,
                    seller_id=seller_id,
                    title="Friday Collectibles Drop",
                    currency="INR",
                    status=ShowStatus.LIVE,
                ),
                AuctionItem(
                    show_id=show_id,
                    title="Nike Air Zoom Sneakers #6",
                    starting_price=Decimal("4999.00"),
                    min_increment=Decimal("250.00"),
                    queue_position=0,
                    status=AuctionItemStatus.DRAFT,
                ),
            ]
        )
        await session.commit()

    redis = FakeRedis()
    request = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(
                auction_engine=FakeEngine(redis), redis=redis
            )
        )
    )
    async with session_factory() as session:
        result = await end_show(
            str(show_id), request, {"sub": str(seller_id)}, session
        )
    assert result["status"] == "ended"
    events = [json.loads(payload) for _, payload in redis.published]
    assert any(event["type"] == "SHOW_ENDED" for event in events)

"""Regression tests: auction end must freeze state for live clients.

Natural timer expiry previously published no AUCTION_ENDED (only manual
end-show did) and get_state kept reporting LIVE, so Buyer screens stayed
LIVE at 00:00 with an enabled bid button and an unfrozen amount.
"""

import json
import uuid
from contextlib import asynccontextmanager
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.auction.engine import AuctionEngine
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    Order,
    OrderItem,
    OrderStatus,
    SellerProfile,
    Show,
    User,
)
from app.shows import get_show
from app.tasks import _settle_auction


class FakeRedis:
    def __init__(self, *, finalize_result=None, pinned_item_id=None):
        self.hashes = {}
        self.sorted_sets = {}
        self.published = []
        self.values = {}
        self.finalize_result = finalize_result
        self.pinned_item_id = pinned_item_id

    async def time(self):
        return (1_700_000_000, 0)

    async def hset(self, key, mapping=None):
        self.hashes.setdefault(key, {}).update(mapping or {})
        return len(mapping or {})

    async def hgetall(self, key):
        return dict(self.hashes.get(key, {}))

    async def hget(self, key, field):
        if field == "pinned_item_id" and self.pinned_item_id is not None:
            return self.pinned_item_id
        return self.hashes.get(key, {}).get(field)

    async def zadd(self, key, mapping):
        self.sorted_sets.setdefault(key, {}).update(mapping)
        return len(mapping)

    async def zrem(self, key, member):
        return 1 if self.sorted_sets.get(key, {}).pop(member, None) is not None else 0

    async def publish(self, channel, message):
        self.published.append((channel, message))
        return 1

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.values:
            return None
        self.values[key] = value
        return True

    async def eval(self, script, numkeys, *args):
        return 1

    async def aclose(self):
        return None

    def register_script(self, script_text):
        result = self.finalize_result

        async def _run(keys=None, args=None):
            return result

        return _run

    def ended_payloads(self):
        return [
            json.loads(message)
            for _, message in self.published
            if json.loads(message).get("type") == "AUCTION_ENDED"
        ]


def _engine(redis):
    engine = AuctionEngine.__new__(AuctionEngine)
    engine.redis = redis
    engine._place_bid_script = None
    return engine


@pytest.mark.asyncio
async def test_get_state_reports_ended_frozen_after_timer_expiry():
    redis = FakeRedis()
    engine = _engine(redis)
    show_id, item_id, winner_id = (str(uuid.uuid4()) for _ in range(3))
    await engine.configure_auction(
        auction_id=show_id,
        status="LIVE",
        seller_id=str(uuid.uuid4()),
        current_price=Decimal("550.00"),
        min_increment=Decimal("50.00"),
        duration_ms=60_000,
        pinned_item="Vintage Trading Card #1",
        pinned_item_id=item_id,
        show_id=show_id,
    )
    # Timer ran out and a bid landed, but Celery has not finalized yet.
    key = AuctionEngine._auction_key(show_id)
    redis.hashes[key]["end_time_ms"] = 1_700_000_000_000 - 1
    redis.hashes[key]["highest_bidder_id"] = winner_id

    state = await engine.get_state(show_id)
    assert state["status"] == "ENDED"
    assert state["is_ended"] is True
    assert state["final_price_cents"] == 55000
    assert state["frozen_price_cents"] == 55000
    assert state["winner_id"] == winner_id
    assert state["has_winner"] is True
    # No next minimum once frozen.
    assert state["next_minimum_bid_cents"] == 55000


@pytest.mark.asyncio
async def test_expire_auction_payload_carries_frozen_final_amount():
    redis = FakeRedis()
    engine = _engine(redis)
    show_id, item_id = str(uuid.uuid4()), str(uuid.uuid4())
    await engine.configure_auction(
        auction_id=show_id,
        status="LIVE",
        seller_id=str(uuid.uuid4()),
        current_price=Decimal("500.00"),
        min_increment=Decimal("50.00"),
        duration_ms=60_000,
        pinned_item_id=item_id,
        show_id=show_id,
    )
    assert await engine.expire_auction(show_id) is True
    payload = redis.ended_payloads()[0]
    assert payload["is_ended"] is True
    assert payload["pinned_item_id"] == item_id
    assert payload["has_winner"] is False
    assert payload["final_price_cents"] is None
    assert payload["frozen_price_cents"] == 50000


@pytest.mark.asyncio
async def test_natural_expiry_with_winner_publishes_ended_pending_then_sold():
    show_id, item_id, winner_id = (str(uuid.uuid4()) for _ in range(3))
    redis = FakeRedis(
        finalize_result=[0, winner_id, "55000"], pinned_item_id=item_id
    )
    redis.hashes[AuctionEngine._auction_key(show_id)] = {
        "pinned_item_id": item_id,
        "pinned_item": "Vintage Trading Card #1",
        "show_id": show_id,
        "end_time_ms": "1700000060000",
    }

    async def fake_settle(**kwargs):
        assert kwargs["auction_id"] == item_id
        assert kwargs["amount"] == Decimal("550.00")

    result = await _settle_auction(
        show_id,
        redis=redis,
        session_factory=object(),
        gateway=object(),
        settle_fn=fake_settle,
    )
    assert result == "settled"
    payloads = redis.ended_payloads()
    assert [p["settlement_status"] for p in payloads] == ["pending", "sold"]
    for payload in payloads:
        assert payload["pinned_item_id"] == item_id
        assert payload["winner_id"] == winner_id
        assert payload["final_price_cents"] == 55000
        assert payload["frozen_price_cents"] == 55000
        assert payload["is_ended"] is True


@pytest.mark.asyncio
async def test_natural_expiry_no_winner_publishes_ended_unsold():
    show_id, item_id = str(uuid.uuid4()), str(uuid.uuid4())
    redis = FakeRedis(finalize_result=[0, "", "50000"], pinned_item_id=item_id)
    redis.hashes[AuctionEngine._auction_key(show_id)] = {
        "pinned_item_id": item_id,
        "show_id": show_id,
    }
    item = type("Item", (), {"status": AuctionItemStatus.ACTIVE})()

    class FakeSession:
        @asynccontextmanager
        async def begin(self):
            yield

        async def get(self, model, item_uuid):
            return item

    @asynccontextmanager
    async def session_factory():
        yield FakeSession()

    result = await _settle_auction(
        show_id, redis=redis, session_factory=session_factory
    )
    assert result == "no_winner"
    assert item.status == AuctionItemStatus.UNSOLD
    payload = redis.ended_payloads()[0]
    assert payload["settlement_status"] == "unsold"
    assert payload["has_winner"] is False
    assert payload["winner_id"] is None
    assert payload["final_price_cents"] is None
    assert payload["frozen_price_cents"] == 50000
    assert payload["pinned_item_id"] == item_id


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


@pytest.mark.asyncio
async def test_get_show_items_include_frozen_final_price(session_factory):
    seller_id, buyer_id, show_id, item_id, order_id = (
        uuid.uuid4() for _ in range(5)
    )
    async with session_factory() as session:
        session.add_all(
            [
                User(id=seller_id, email="seller@example.test", display_name="S"),
                User(id=buyer_id, email="buyer@example.test", display_name="B"),
                SellerProfile(user_id=seller_id, store_name="Studio"),
                Show(id=show_id, seller_id=seller_id, title="Drop", currency="INR"),
                AuctionItem(
                    id=item_id,
                    show_id=show_id,
                    title="Vintage Trading Card #1",
                    starting_price=Decimal("500.00"),
                    min_increment=Decimal("50.00"),
                    status=AuctionItemStatus.SOLD,
                ),
                Order(
                    id=order_id,
                    buyer_id=buyer_id,
                    show_id=show_id,
                    status=OrderStatus.PAID,
                    total_amount=Decimal("550.00"),
                    currency="INR",
                ),
                OrderItem(
                    order_id=order_id,
                    auction_item_id=item_id,
                    unit_price=Decimal("550.00"),
                ),
            ]
        )
        await session.commit()

        show = await get_show(str(show_id), session)
        item = show["items"][0]
        assert item["status"] == "sold"
        assert item["final_price"] == "550.00"
        assert item["sold_price"] == "550.00"
        assert item["winner_id"] == str(buyer_id)

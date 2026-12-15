"""Winner name on sold items + 5-item demo seed.

Sold cards previously showed only the amount ("Sold for $X") with no
buyer, and the demo seed had only 2 items.
"""

import json
import uuid
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.auction.engine import AuctionEngine
from app.display_names import safe_winner_name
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
from scripts.seed_demo import DEMO_ITEM_SPECS


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


def test_safe_winner_name_never_returns_full_email():
    assert safe_winner_name("Twinn Demo Buyer", "buyer@twinn.live") == (
        "Twinn Demo Buyer"
    )
    assert safe_winner_name("", "buyer@twinn.live") == "Buyer b***"
    assert safe_winner_name(None, "buyer@twinn.live") == "Buyer b***"
    assert safe_winner_name("buyer@twinn.live", None) == "Buyer b***"
    assert safe_winner_name("", "") == "Buyer"
    assert "@" not in safe_winner_name("", "someone@example.test")


def test_demo_seed_has_ten_distinct_items():
    assert len(DEMO_ITEM_SPECS) == 10
    titles = [spec[0] for spec in DEMO_ITEM_SPECS]
    images = [spec[3] for spec in DEMO_ITEM_SPECS]
    assert len(set(titles)) == 10
    assert len(set(images)) == 10
    assert all(image.startswith("https://") for image in images)
    assert all("placehold.co" not in image for image in images)
    assert all(spec[4] for spec in DEMO_ITEM_SPECS)  # descriptions
    # Original two items unchanged so re-seeding updates them in place.
    assert DEMO_ITEM_SPECS[0][0] == "Vintage Trading Card #1"
    assert DEMO_ITEM_SPECS[0][1] == Decimal("500.00")
    assert DEMO_ITEM_SPECS[1][0] == "Limited Edition Figure #2"
    assert DEMO_ITEM_SPECS[1][1] == Decimal("1000.00")
    assert all(spec[1] > 0 and spec[2] > 0 for spec in DEMO_ITEM_SPECS)


@pytest.mark.asyncio
async def test_get_show_items_include_winner_name(session_factory):
    seller_id, buyer_id, anon_id, show_id = (uuid.uuid4() for _ in range(4))
    sold_id, anon_sold_id, draft_id = (uuid.uuid4() for _ in range(3))
    order1, order2 = (uuid.uuid4() for _ in range(2))
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    id=seller_id,
                    email="seller@example.test",
                    display_name="Seller",
                ),
                User(
                    id=buyer_id,
                    email="buyer@twinn.live",
                    display_name="Twinn Demo Buyer",
                ),
                User(id=anon_id, email="anon@example.test", display_name=""),
                SellerProfile(user_id=seller_id, store_name="Studio"),
                Show(id=show_id, seller_id=seller_id, title="Drop", currency="INR"),
                AuctionItem(
                    id=sold_id,
                    show_id=show_id,
                    title="Vintage Trading Card #1",
                    starting_price=Decimal("500.00"),
                    min_increment=Decimal("50.00"),
                    queue_position=0,
                    status=AuctionItemStatus.SOLD,
                ),
                AuctionItem(
                    id=anon_sold_id,
                    show_id=show_id,
                    title="Limited Edition Figure #2",
                    starting_price=Decimal("1000.00"),
                    min_increment=Decimal("100.00"),
                    queue_position=1,
                    status=AuctionItemStatus.SOLD,
                ),
                # Draft again after a demo re-seed, with a stale order from
                # the previous run: must not claim the old winner/amount.
                AuctionItem(
                    id=draft_id,
                    show_id=show_id,
                    title="Signed Baseball Glove #3",
                    starting_price=Decimal("1500.00"),
                    min_increment=Decimal("100.00"),
                    queue_position=2,
                    status=AuctionItemStatus.DRAFT,
                ),
                Order(
                    id=order1,
                    buyer_id=buyer_id,
                    show_id=show_id,
                    status=OrderStatus.PAID,
                    total_amount=Decimal("550.00"),
                    currency="INR",
                ),
                Order(
                    id=order2,
                    buyer_id=anon_id,
                    show_id=show_id,
                    status=OrderStatus.PAID,
                    total_amount=Decimal("1100.00"),
                    currency="INR",
                ),
                OrderItem(
                    order_id=order1,
                    auction_item_id=sold_id,
                    unit_price=Decimal("550.00"),
                ),
                OrderItem(
                    order_id=order2,
                    auction_item_id=anon_sold_id,
                    unit_price=Decimal("1100.00"),
                ),
                OrderItem(
                    order_id=order1,
                    auction_item_id=draft_id,
                    unit_price=Decimal("1600.00"),
                ),
            ]
        )
        await session.commit()

        show = await get_show(str(show_id), session)
        sold, anon_sold, draft = show["items"]
        assert sold["winner_id"] == str(buyer_id)
        assert sold["winner_name"] == "Twinn Demo Buyer"
        assert sold["final_price"] == "550.00"
        # No display name: masked label, never the full email.
        assert anon_sold["winner_name"] == "Buyer a***"
        assert "anon@example.test" not in json.dumps(show)
        # Re-seeded draft: no stale winner/amount.
        assert draft["status"] == "draft"
        assert draft["winner_id"] is None
        assert draft["winner_name"] is None
        assert draft["final_price"] is None


class FakeRedis:
    def __init__(self, *, finalize_result=None, pinned_item_id=None):
        self.hashes = {}
        self.published = []
        self.values = {}
        self.finalize_result = finalize_result
        self.pinned_item_id = pinned_item_id

    async def hset(self, key, mapping=None):
        self.hashes.setdefault(key, {}).update(mapping or {})
        return len(mapping or {})

    async def hgetall(self, key):
        return dict(self.hashes.get(key, {}))

    async def hget(self, key, field):
        if field == "pinned_item_id" and self.pinned_item_id is not None:
            return self.pinned_item_id
        return self.hashes.get(key, {}).get(field)

    async def zrem(self, key, member):
        return 1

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


@pytest.mark.asyncio
async def test_sold_event_carries_winner_name(session_factory):
    show_id, item_id, buyer_id = (uuid.uuid4() for _ in range(3))
    async with session_factory() as session:
        session.add(
            User(
                id=buyer_id,
                email="buyer@twinn.live",
                display_name="Twinn Demo Buyer",
            )
        )
        await session.commit()

    redis = FakeRedis(
        finalize_result=[0, str(buyer_id), "55000"],
        pinned_item_id=str(item_id),
    )
    redis.hashes[AuctionEngine._auction_key(str(show_id))] = {
        "pinned_item_id": str(item_id),
        "pinned_item": "Vintage Trading Card #1",
        "show_id": str(show_id),
        "end_time_ms": "1700000060000",
    }

    async def fake_settle(**kwargs):
        assert kwargs["winner_id"] == str(buyer_id)

    result = await _settle_auction(
        str(show_id),
        redis=redis,
        session_factory=session_factory,
        gateway=object(),
        settle_fn=fake_settle,
    )
    assert result == "settled"
    payloads = redis.ended_payloads()
    assert [p["settlement_status"] for p in payloads] == ["pending", "sold"]
    # Pending freezes immediately (id only); sold carries the name.
    assert payloads[1]["winner_name"] == "Twinn Demo Buyer"
    assert payloads[1]["winner_id"] == str(buyer_id)
    # Persisted on the auction hash so get_state can report it too.
    state = redis.hashes[AuctionEngine._auction_key(str(show_id))]
    assert state["winner_name"] == "Twinn Demo Buyer"

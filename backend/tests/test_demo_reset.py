"""Full demo refresh: DB + Redis ghosts cleared, demo-seller only.

User report: every demo item was sold / settlement-pending, so the
demo could not be seen or re-run. Reset must clear orders, escrow,
captures, bids, giveaway items and Redis auction/settlement records
— scoped strictly to the seeded demo show.
"""

import json
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.demo_reset import DEMO_ITEM_SPECS
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    Bid,
    EscrowEntryType,
    EscrowLedger,
    EscrowStatus,
    Order,
    OrderItem,
    OrderStatus,
    PaymentCapture,
    PaymentMethod,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.shows import get_show, reset_demo_show_endpoint


class FakeRedis:
    def __init__(self):
        self.keys: dict[str, object] = {}
        self.sorted_sets: dict[str, dict] = {}
        self.published: list[tuple[str, str]] = []

    async def delete(self, *keys):
        removed = 0
        for key in keys:
            if self.keys.pop(key, None) is not None:
                removed += 1
        return removed

    async def zrem(self, key, member):
        return 1 if self.sorted_sets.get(key, {}).pop(member, None) is not None else 0

    async def set(self, key, value):
        self.keys[key] = value
        return True

    async def publish(self, channel, message):
        self.published.append((channel, message))
        return 1

    async def hgetall(self, key):
        value = self.keys.get(key)
        return dict(value) if isinstance(value, dict) else {}


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


def _request(redis):
    return SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(redis=redis))
    )


async def _seed_dirty_demo(session_factory):
    """Demo show fully sold/settled + a giveaway + an unrelated show."""
    ids = {name: uuid.uuid4() for name in (
        "seller", "buyer", "other_seller", "show", "other_show",
        "order", "other_order", "giveaway", "other_item", "method",
    )}
    item_ids = [uuid.uuid4() for _ in DEMO_ITEM_SPECS]
    async with session_factory() as session:
        session.add_all([
            User(id=ids["seller"], email="seller@twinn.live",
                 display_name="Twinn Demo Seller"),
            User(id=ids["buyer"], email="buyer@twinn.live",
                 display_name="Twinn Demo Buyer"),
            User(id=ids["other_seller"], email="other@example.test",
                 display_name="Other Seller"),
            SellerProfile(user_id=ids["seller"], store_name="Twinn Demo Store"),
            SellerProfile(user_id=ids["other_seller"], store_name="Other Store"),
            PaymentMethod(
                id=ids["method"], user_id=ids["buyer"], provider="razorpay",
                provider_customer_id="cus_demo_twinn_buyer",
                provider_payment_method_id="pay_demo_twinn_buyer",
                currency="INR", verified=True, is_default=True,
            ),
            Show(
                id=ids["show"], seller_id=ids["seller"],
                title="Friday Collectibles Drop", currency="INR",
                status=ShowStatus.ENDED,
                ended_at=datetime.now(timezone.utc),
            ),
            Show(
                id=ids["other_show"], seller_id=ids["other_seller"],
                title="Someone Else's Show", currency="INR",
                status=ShowStatus.ENDED,
                ended_at=datetime.now(timezone.utc),
            ),
        ])
        for position, (spec, item_id) in enumerate(
            zip(DEMO_ITEM_SPECS, item_ids)
        ):
            session.add(AuctionItem(
                id=item_id, show_id=ids["show"], title=spec[0],
                starting_price=spec[1], min_increment=spec[2],
                queue_position=position,
                status=(AuctionItemStatus.SOLD if position % 2 == 0
                        else AuctionItemStatus.UNSOLD),
            ))
            session.add(Bid(
                item_id=item_id, bidder_id=ids["buyer"],
                amount=spec[1] + spec[2],
            ))
        session.add_all([
            AuctionItem(
                id=ids["giveaway"], show_id=ids["show"],
                title="Show giveaway", starting_price=Decimal("0.00"),
                min_increment=Decimal("0.01"), queue_position=99,
                status=AuctionItemStatus.SOLD,
            ),
            AuctionItem(
                id=ids["other_item"], show_id=ids["other_show"],
                title="Keep Me", starting_price=Decimal("10.00"),
                min_increment=Decimal("1.00"), queue_position=0,
                status=AuctionItemStatus.SOLD,
            ),
            Bid(item_id=ids["other_item"], bidder_id=ids["buyer"],
                amount=Decimal("11.00")),
            Order(
                id=ids["order"], buyer_id=ids["buyer"], show_id=ids["show"],
                status=OrderStatus.PAID, total_amount=Decimal("550.00"),
                currency="INR",
            ),
            Order(
                id=ids["other_order"], buyer_id=ids["buyer"],
                show_id=ids["other_show"], status=OrderStatus.PAID,
                total_amount=Decimal("11.00"), currency="INR",
            ),
            OrderItem(order_id=ids["order"], auction_item_id=item_ids[0],
                      unit_price=Decimal("550.00")),
            OrderItem(order_id=ids["giveaway"] and ids["order"],
                      auction_item_id=ids["giveaway"],
                      unit_price=Decimal("0.00")),
            OrderItem(order_id=ids["other_order"],
                      auction_item_id=ids["other_item"],
                      unit_price=Decimal("11.00")),
            EscrowLedger(
                order_id=ids["order"], auction_item_id=item_ids[0],
                entry_type=EscrowEntryType.HOLD, amount=Decimal("550.00"),
                currency="INR", status=EscrowStatus.HELD,
                idempotency_key=f"{item_ids[0]}:{ids['buyer']}",
            ),
            PaymentCapture(
                auction_item_id=item_ids[0], winner_id=ids["buyer"],
                payment_method_id=ids["method"],
                idempotency_key=f"{item_ids[0]}:{ids['buyer']}",
                provider="razorpay", amount=Decimal("550.00"),
                currency="INR", status="captured",
            ),
        ])
        await session.commit()
    redis = FakeRedis()
    redis.keys[f"auction:{ids['show']}"] = {"status": "ENDED"}
    redis.keys[f"show:{ids['show']}:presence"] = {"someone"}
    redis.keys[f"auction:settlement-lock:{ids['show']}"] = "token"
    for item_id in item_ids + [ids["giveaway"]]:
        redis.keys[f"settlement:{item_id}"] = {"status": "failed"}
        redis.keys[f"auction:settlement-lock:item:{item_id}"] = "token"
    redis.keys[f"settlement:{ids['other_item']}"] = {"status": "sold"}
    redis.sorted_sets["auction:expirations"] = {
        str(ids["show"]): 1, str(ids["other_show"]): 2,
    }
    return ids, item_ids, redis


def test_demo_specs_have_images_and_descriptions():
    assert len(DEMO_ITEM_SPECS) == 16
    for title, price, increment, image_url, description, category in DEMO_ITEM_SPECS:
        assert title and price > 0 and increment > 0
        assert image_url.startswith("https://")
        assert "placehold.co" not in image_url
        assert len(description) >= 60
        assert category
    # Every displayed category has at least three products, so
    # category tiles and the vertical feed have next items.
    from collections import Counter

    counts = Counter(spec[5] for spec in DEMO_ITEM_SPECS)
    for displayed in (
        "Collectibles",
        "Sneakers",
        "Watches",
        "Fashion",
        "Electronics",
    ):
        assert counts[displayed] >= 3, (displayed, counts)
    # Nike image regression: the old auto=format URL served WebP and
    # did not render on the user's machine. Pin the verified JPEG URL
    # (HTTP 200 image/jpeg, checked 2026-12-15) so a revert is caught
    # here instead of being masked by the ItemImage placeholder.
    nike = next(spec for spec in DEMO_ITEM_SPECS if "Nike" in spec[0])
    assert nike[3] == (
        "https://images.unsplash.com/photo-1542291026-7eec264c27ff"
        "?fit=crop&w=800&q=80&fm=jpg"
    )
    assert "auto=format" not in nike[3]


@pytest.mark.asyncio
async def test_demo_seller_reset_refreshes_everything(session_factory):
    ids, item_ids, redis = await _seed_dirty_demo(session_factory)
    async with session_factory() as session:
        summary = await reset_demo_show_endpoint(
            _request(redis),
            user={"sub": str(ids["seller"])},
            db=session,
        )
    assert summary["items_reset"] == 16
    assert summary["orders_deleted"] == 1
    assert summary["bids_deleted"] == 16
    assert summary["extra_items_deleted"] == 1
    assert summary["escrow_deleted"] == 1
    assert summary["captures_deleted"] == 1
    assert summary["redis_cleared"] is True

    async with session_factory() as session:
        show = await session.get(Show, ids["show"])
        assert show.status == ShowStatus.SCHEDULED
        assert show.ended_at is None
        assert show.currency == "INR"
        items = list((await session.scalars(
            select(AuctionItem).where(AuctionItem.show_id == ids["show"])
            .order_by(AuctionItem.queue_position)
        )).all())
        assert [item.title for item in items] == [
            spec[0] for spec in DEMO_ITEM_SPECS
        ]
        assert all(item.status == AuctionItemStatus.DRAFT for item in items)
        assert all(item.description for item in items)
        assert all(item.image_url.startswith("https://") for item in items)
        for model, where in (
            (Order, Order.show_id == ids["show"]),
            (Bid, Bid.item_id.in_(item_ids)),
        ):
            count = await session.scalar(
                select(func.count()).select_from(model).where(where)
            )
            assert count == 0
        # The unrelated show is untouched.
        other_item = await session.get(AuctionItem, ids["other_item"])
        assert other_item.status == AuctionItemStatus.SOLD
        assert await session.get(Order, ids["other_order"]) is not None
        other_bids = await session.scalar(
            select(func.count()).select_from(Bid)
            .where(Bid.item_id == ids["other_item"])
        )
        assert other_bids == 1

    # Redis: demo records gone, other show's records kept, buyer armed.
    assert f"auction:{ids['show']}" not in redis.keys
    assert f"show:{ids['show']}:presence" not in redis.keys
    for item_id in item_ids + [ids["giveaway"]]:
        assert f"settlement:{item_id}" not in redis.keys
        assert f"auction:settlement-lock:item:{item_id}" not in redis.keys
    assert f"settlement:{ids['other_item']}" in redis.keys
    assert str(ids["show"]) not in redis.sorted_sets["auction:expirations"]
    assert str(ids["other_show"]) in redis.sorted_sets["auction:expirations"]
    assert redis.keys[f"buyer:payment-verified:{ids['buyer']}"] == "1"
    assert any(
        json.loads(message)["type"] == "DEMO_RESET"
        for _, message in redis.published
    )

    # Idempotent: a second reset is a clean no-op refresh.
    async with session_factory() as session:
        again = await reset_demo_show_endpoint(
            _request(redis), user={"sub": str(ids["seller"])}, db=session
        )
    assert again["items_reset"] == 16
    assert again["orders_deleted"] == 0
    assert again["redis_cleared"] is True

    # Buyer gallery data: sixteen upcoming items with descriptions.
    async with session_factory() as session:
        payload = await get_show("demo-show", db=session, request=None)
    assert payload["status"] == "scheduled"
    assert len(payload["items"]) == 16
    assert all(item["status"] == "draft" for item in payload["items"])
    assert all(item["description"] for item in payload["items"])
    assert all(item["winner_name"] is None for item in payload["items"])
    assert all(item["settlement_status"] is None for item in payload["items"])


@pytest.mark.asyncio
async def test_reset_is_seller_only_but_any_seller_may_reset(session_factory):
    ids, _, redis = await _seed_dirty_demo(session_factory)
    # Buyer: rejected, nothing wiped.
    async with session_factory() as session:
        with pytest.raises(HTTPException) as excinfo:
            await reset_demo_show_endpoint(
                _request(redis), user={"sub": str(ids["buyer"])}, db=session
            )
    assert excinfo.value.status_code == 403
    async with session_factory() as session:
        assert await session.get(Order, ids["order"]) is not None

    # A newly signed-up (non-demo) seller may reset the shared demo
    # for the prototype; scope stays the demo show only.
    async with session_factory() as session:
        summary = await reset_demo_show_endpoint(
            _request(redis), user={"sub": str(ids["other_seller"])}, db=session
        )
    assert summary["items_reset"] == 16
    async with session_factory() as session:
        assert await session.get(Order, ids["order"]) is None
        # The other seller's own show/order/item survive untouched.
        assert await session.get(Order, ids["other_order"]) is not None
        other_item = await session.get(AuctionItem, ids["other_item"])
        assert other_item.status == AuctionItemStatus.SOLD

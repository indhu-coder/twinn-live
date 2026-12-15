"""Seller can auction the next item once the previous auction ended.

Repro: item 1 sold but settlement was pending/failed, so it stayed
ACTIVE in the DB; Seller Studio disabled Start and start-next 409'd,
blocking items 2-5 of the demo show until Celery landed the order.

Fix: ended item is SOLD immediately with settlement pending tracked
per item; settlement carries an explicit snapshot and never reads or
clobbers the next item's live Redis state.
"""

import json
import uuid
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.shows as shows_module
from app.auction.engine import AuctionEngine
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    Bid,
    Order,
    PaymentCapture,
    PaymentMethod,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.payments import CapturedPayment
from app.settlement import settle_winning_bid
from app.shows import (
    StartNextRequest,
    get_show,
    get_show_orders,
    retry_settlement,
    start_next_auction_item,
)
from app.tasks import SettlementRetry, _settle_auction


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


class FakeRedis:
    def __init__(self, *, finalize_result=None):
        self.hashes = {}
        self.sorted_sets = {}
        self.published = []
        self.values = {}
        self.finalize_result = finalize_result

    async def time(self):
        return (1_700_000_000, 0)

    async def hset(self, key, mapping=None):
        self.hashes.setdefault(key, {}).update(mapping or {})
        return len(mapping or {})

    async def hgetall(self, key):
        return dict(self.hashes.get(key, {}))

    async def hget(self, key, field):
        return self.hashes.get(key, {}).get(field)

    async def expire(self, key, seconds):
        return True

    async def delete(self, key):
        return 1 if self.hashes.pop(key, None) is not None else 0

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
        # Release-lock script: only delete if token matches.
        key, token = args[0], args[1]
        if self.values.get(key) == token:
            del self.values[key]
            return 1
        return 0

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


class FakeEngine:
    def __init__(self, redis, state=None, get_state_error=None):
        self.redis = redis
        self.state = state
        self.get_state_error = get_state_error
        self.configuration = None

    @staticmethod
    def _channel(show_id):
        return f"auction:{show_id}:updates"

    @staticmethod
    def decimal_to_cents(value):
        return int(Decimal(value) * 100)

    async def get_state(self, auction_id):
        if self.get_state_error is not None:
            raise self.get_state_error
        return self.state

    async def configure_auction(self, **configuration):
        self.configuration = configuration
        self.state = {
            "pinned_item_id": configuration["pinned_item_id"],
            "pinned_item": configuration["pinned_item"],
            "is_ended": False,
            "status": "LIVE",
            "settlement_status": "live",
            "end_time_ms": 1_700_000_060_000,
            "next_minimum_bid_cents": 110000,
            "current_price_cents": 100000,
        }


def fake_request(engine, redis):
    return SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(redis=redis, auction_engine=engine))
    )


async def seed_show(session_factory, *, first_status=AuctionItemStatus.ACTIVE):
    seller_id, buyer_id, show_id = (uuid.uuid4() for _ in range(3))
    item_ids = [uuid.uuid4() for _ in range(3)]
    async with session_factory() as session:
        session.add_all(
            [
                User(id=seller_id, email="seller@twinn.live", display_name="Seller"),
                User(
                    id=buyer_id,
                    email="buyer@twinn.live",
                    display_name="Twinn Demo Buyer",
                ),
                SellerProfile(user_id=seller_id, store_name="Twinn Demo Store"),
                Show(
                    id=show_id,
                    seller_id=seller_id,
                    title="Friday Collectibles Drop",
                    currency="INR",
                    status=ShowStatus.LIVE,
                ),
                AuctionItem(
                    id=item_ids[0],
                    show_id=show_id,
                    title="Vintage Trading Card #1",
                    starting_price=Decimal("500.00"),
                    min_increment=Decimal("50.00"),
                    queue_position=0,
                    status=first_status,
                ),
                AuctionItem(
                    id=item_ids[1],
                    show_id=show_id,
                    title="Limited Edition Figure #2",
                    starting_price=Decimal("1000.00"),
                    min_increment=Decimal("100.00"),
                    queue_position=1,
                    status=AuctionItemStatus.DRAFT,
                ),
                AuctionItem(
                    id=item_ids[2],
                    show_id=show_id,
                    title="Signed Baseball Glove #3",
                    starting_price=Decimal("1500.00"),
                    min_increment=Decimal("100.00"),
                    queue_position=2,
                    status=AuctionItemStatus.DRAFT,
                ),
                Bid(
                    item_id=item_ids[0],
                    bidder_id=buyer_id,
                    amount=Decimal("550.00"),
                ),
            ]
        )
        await session.commit()
    return seller_id, buyer_id, show_id, item_ids


def ended_state(item_id, buyer_id):
    return {
        "pinned_item_id": str(item_id),
        "pinned_item": "Vintage Trading Card #1",
        "is_ended": True,
        "status": "ENDED",
        "settlement_status": "pending",
        "winner_id": str(buyer_id),
        "highest_bidder_id": str(buyer_id),
        "final_price_cents": 55000,
        "frozen_price_cents": 55000,
        "current_price_cents": 55000,
        "end_time_ms": 1_700_000_000_000,
    }


@pytest.mark.asyncio
async def test_start_selected_next_item_after_previous_sold_pending(
    session_factory, monkeypatch
):
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    redis = FakeRedis()
    engine = FakeEngine(redis, state=ended_state(item_ids[0], buyer_id))
    enqueued = []
    monkeypatch.setattr(
        shows_module,
        "_enqueue_settlement",
        lambda sid, snapshot=None: enqueued.append((str(sid), snapshot))
        or "task-1",
    )
    async with session_factory() as session:
        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(item_id=item_ids[1]),
            fake_request(engine, redis),
            {"sub": str(seller_id)},
            session,
        )
    assert result["item_id"] == str(item_ids[1])
    assert result["previous_settlements"][0]["settlement_status"] == "pending"
    assert result["previous_settlements"][0]["settlement_enqueued"] is True
    # Snapshot settles item 1 in the background, whatever is pinned now.
    snapshot = enqueued[0][1]
    assert snapshot["item_id"] == str(item_ids[0])
    assert snapshot["winner_id"] == str(buyer_id)
    assert snapshot["amount_cents"] == 55000
    async with session_factory() as session:
        first = await session.get(AuctionItem, item_ids[0])
        second = await session.get(AuctionItem, item_ids[1])
        assert first.status == AuctionItemStatus.SOLD
        assert second.status == AuctionItemStatus.ACTIVE
    assert redis.hashes[f"settlement:{item_ids[0]}"]["status"] == "pending"


@pytest.mark.asyncio
async def test_start_next_queue_after_sold_pending_item(session_factory, monkeypatch):
    seller_id, buyer_id, show_id, item_ids = await seed_show(
        session_factory, first_status=AuctionItemStatus.SOLD
    )
    redis = FakeRedis()
    redis.hashes[f"settlement:{item_ids[0]}"] = {
        "status": "failed",
        "winner_id": str(buyer_id),
        "amount_cents": "55000",
    }
    engine = FakeEngine(redis, state=ended_state(item_ids[0], buyer_id))
    monkeypatch.setattr(
        shows_module,
        "_enqueue_settlement",
        lambda sid, snapshot=None: "task-x",
    )
    async with session_factory() as session:
        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(),
            fake_request(engine, redis),
            {"sub": str(seller_id)},
            session,
        )
        show = await get_show(
            str(show_id), session, fake_request(engine, redis)
        )
    assert result["item_id"] == str(item_ids[1])
    first, second, _third = show["items"]
    # Previous card: sold, settlement failed, buyer name — not live.
    assert first["status"] == "sold"
    assert first["settlement_status"] == "failed"
    assert first["winner_name"] == "Twinn Demo Buyer"
    assert first["final_price"] == "550.00"
    # New card: live.
    assert second["status"] == "active"
    assert second["settlement_status"] == "live"
    assert second["is_auction_ended"] is False


@pytest.mark.asyncio
async def test_start_next_still_409_while_genuinely_live(
    session_factory, monkeypatch
):
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    redis = FakeRedis()
    live_state = ended_state(item_ids[0], buyer_id)
    live_state.update({"is_ended": False, "status": "LIVE"})
    engine = FakeEngine(redis, state=live_state)
    enqueued = []
    monkeypatch.setattr(
        shows_module,
        "_enqueue_settlement",
        lambda sid, snapshot=None: enqueued.append(snapshot) or "task-1",
    )
    async with session_factory() as session:
        with pytest.raises(HTTPException) as excinfo:
            await start_next_auction_item(
                str(show_id),
                StartNextRequest(item_id=item_ids[1]),
                fake_request(engine, redis),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 409
        second = await session.get(AuctionItem, item_ids[1])
        assert second.status == AuctionItemStatus.DRAFT
    assert enqueued == []


@pytest.mark.asyncio
async def test_start_next_503_when_redis_unverifiable(session_factory):
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    redis = FakeRedis()
    engine = FakeEngine(
        redis, get_state_error=ConnectionError("redis unavailable")
    )
    async with session_factory() as session:
        with pytest.raises(HTTPException) as excinfo:
            await start_next_auction_item(
                str(show_id),
                StartNextRequest(item_id=item_ids[1]),
                fake_request(engine, redis),
                {"sub": str(seller_id)},
                session,
            )
        assert excinfo.value.status_code == 503
        first = await session.get(AuctionItem, item_ids[0])
        second = await session.get(AuctionItem, item_ids[1])
        # Nothing moved: never pin over a possibly-live auction.
        assert first.status == AuctionItemStatus.ACTIVE
        assert second.status == AuctionItemStatus.DRAFT


@pytest.mark.asyncio
async def test_start_next_after_unsold_previous_item(session_factory, monkeypatch):
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    async with session_factory() as session:
        from sqlalchemy import delete

        await session.execute(delete(Bid))
        await session.commit()
    redis = FakeRedis()
    state = ended_state(item_ids[0], buyer_id)
    state.update(
        {"winner_id": None, "highest_bidder_id": None, "settlement_status": "unsold"}
    )
    engine = FakeEngine(redis, state=state)
    monkeypatch.setattr(
        shows_module, "_enqueue_settlement", lambda sid, snapshot=None: "t"
    )
    async with session_factory() as session:
        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(),
            fake_request(engine, redis),
            {"sub": str(seller_id)},
            session,
        )
        first = await session.get(AuctionItem, item_ids[0])
        assert first.status == AuctionItemStatus.UNSOLD
    assert result["item_id"] == str(item_ids[1])
    assert result["previous_settlements"][0]["settlement_status"] == "unsold"


@pytest.mark.asyncio
async def test_snapshot_settles_old_item_after_new_pin_without_clobbering(
    session_factory,
):
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    redis = FakeRedis()
    # Item 2 is live now; its hash must survive item 1's settlement.
    redis.hashes[AuctionEngine._auction_key(str(show_id))] = {
        "pinned_item_id": str(item_ids[1]),
        "pinned_item": "Limited Edition Figure #2",
        "status": "LIVE",
        "settlement_status": "live",
        "highest_bidder_id": "",
        "winner_name": "",
        "current_price_cents": "100000",
        "end_time_ms": "1700000060000",
    }
    redis.sorted_sets[AuctionEngine._expiration_key()] = {
        str(show_id): 1_700_000_060_000
    }
    settled = []

    async def fake_settle(**kwargs):
        settled.append(kwargs)

    snapshot = {
        "show_id": str(show_id),
        "item_id": str(item_ids[0]),
        "winner_id": str(buyer_id),
        "amount_cents": 55000,
        "pinned_item": "Vintage Trading Card #1",
        "pinned_item_image_url": None,
        "end_time_ms": 1_700_000_000_000,
    }
    result = await _settle_auction(
        str(show_id),
        snapshot=snapshot,
        redis=redis,
        session_factory=session_factory,
        gateway=object(),
        settle_fn=fake_settle,
    )
    assert result == "settled"
    assert settled[0]["auction_id"] == str(item_ids[0])
    assert settled[0]["amount"] == Decimal("550.00")
    # New live auction untouched, including its expiration entry.
    live_hash = redis.hashes[AuctionEngine._auction_key(str(show_id))]
    assert live_hash["pinned_item_id"] == str(item_ids[1])
    assert live_hash["settlement_status"] == "live"
    assert live_hash["winner_name"] == ""
    assert str(show_id) in redis.sorted_sets[AuctionEngine._expiration_key()]
    # Events name the old item only; per-item status landed as sold.
    payloads = redis.ended_payloads()
    assert [p["settlement_status"] for p in payloads] == ["pending", "sold"]
    assert all(p["pinned_item_id"] == str(item_ids[0]) for p in payloads)
    assert payloads[-1]["winner_name"] == "Twinn Demo Buyer"
    assert redis.hashes[f"settlement:{item_ids[0]}"]["status"] == "sold"
    async with session_factory() as session:
        first = await session.get(AuctionItem, item_ids[0])
        assert first.status == AuctionItemStatus.SOLD


@pytest.mark.asyncio
async def test_legacy_finalize_snapshot_survives_repin(session_factory):
    """Beat task queued for item 1 runs after item 2 was pinned.

    The finalize script returns item 1's snapshot atomically; here the
    hash already describes item 2, and settlement must still hit
    item 1 with item 1's winner/amount.
    """
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    redis = FakeRedis(
        finalize_result=[
            0,
            str(buyer_id),
            "55000",
            str(item_ids[0]),
            "Vintage Trading Card #1",
            "",
            str(show_id),
            "1700000000000",
        ]
    )
    redis.hashes[AuctionEngine._auction_key(str(show_id))] = {
        "pinned_item_id": str(item_ids[1]),
        "status": "LIVE",
        "settlement_status": "live",
    }
    settled = []

    async def fake_settle(**kwargs):
        settled.append(kwargs)

    result = await _settle_auction(
        str(show_id),
        redis=redis,
        session_factory=session_factory,
        gateway=object(),
        settle_fn=fake_settle,
    )
    assert result == "settled"
    assert settled[0]["auction_id"] == str(item_ids[0])
    assert (
        redis.hashes[AuctionEngine._auction_key(str(show_id))][
            "settlement_status"
        ]
        == "live"
    )


@pytest.mark.asyncio
async def test_transient_failure_retries_with_snapshot(session_factory):
    seller_id, buyer_id, show_id, item_ids = await seed_show(session_factory)
    redis = FakeRedis()
    snapshot = {
        "show_id": str(show_id),
        "item_id": str(item_ids[0]),
        "winner_id": str(buyer_id),
        "amount_cents": 55000,
        "pinned_item": "Vintage Trading Card #1",
    }

    async def flaky_settle(**kwargs):
        raise RuntimeError("provider temporarily unavailable")

    with pytest.raises(SettlementRetry) as excinfo:
        await _settle_auction(
            str(show_id),
            snapshot=snapshot,
            redis=redis,
            session_factory=session_factory,
            gateway=object(),
            settle_fn=flaky_settle,
        )
    assert excinfo.value.snapshot == snapshot
    # Item is SOLD (seller already moved on), status still pending.
    async with session_factory() as session:
        first = await session.get(AuctionItem, item_ids[0])
        assert first.status == AuctionItemStatus.SOLD
    assert redis.hashes[f"settlement:{item_ids[0]}"]["status"] == "pending"

    async def ok_settle(**kwargs):
        return None

    result = await _settle_auction(
        str(show_id),
        snapshot=excinfo.value.snapshot,
        redis=redis,
        session_factory=session_factory,
        gateway=object(),
        settle_fn=ok_settle,
    )
    assert result == "settled"
    assert redis.hashes[f"settlement:{item_ids[0]}"]["status"] == "sold"


@pytest.mark.asyncio
async def test_retry_after_moving_on_enqueues_old_item_snapshot(
    session_factory, monkeypatch
):
    seller_id, buyer_id, show_id, item_ids = await seed_show(
        session_factory, first_status=AuctionItemStatus.SOLD
    )
    async with session_factory() as session:
        second = await session.get(AuctionItem, item_ids[1])
        second.status = AuctionItemStatus.ACTIVE
        await session.commit()
    redis = FakeRedis()
    redis.hashes[f"settlement:{item_ids[0]}"] = {
        "status": "failed",
        "winner_id": str(buyer_id),
        "amount_cents": "55000",
    }
    live_state = {
        "pinned_item_id": str(item_ids[1]),
        "is_ended": False,
        "status": "LIVE",
        "settlement_status": "live",
        "end_time_ms": 1_700_000_060_000,
    }
    engine = FakeEngine(redis, state=live_state)
    enqueued = []
    monkeypatch.setattr(
        shows_module,
        "_enqueue_settlement",
        lambda sid, snapshot=None: enqueued.append(snapshot) or "task-retry",
    )
    async with session_factory() as session:
        result = await retry_settlement(
            str(show_id),
            fake_request(engine, redis),
            {"sub": str(seller_id)},
            session,
        )
    assert result["settlement_enqueued"] is True
    assert len(enqueued) == 1
    assert enqueued[0]["item_id"] == str(item_ids[0])
    assert enqueued[0]["winner_id"] == str(buyer_id)
    assert enqueued[0]["amount_cents"] == 55000
    assert result["pending_items"][0]["item_id"] == str(item_ids[0])


@pytest.mark.asyncio
async def test_multiple_pending_settlements_in_show_and_orders(session_factory):
    seller_id, buyer_id, show_id, item_ids = await seed_show(
        session_factory, first_status=AuctionItemStatus.SOLD
    )
    async with session_factory() as session:
        second = await session.get(AuctionItem, item_ids[1])
        second.status = AuctionItemStatus.SOLD
        third = await session.get(AuctionItem, item_ids[2])
        third.status = AuctionItemStatus.ACTIVE
        session.add(
            Bid(item_id=item_ids[1], bidder_id=buyer_id, amount=Decimal("1100.00"))
        )
        await session.commit()
    redis = FakeRedis()
    redis.hashes[f"settlement:{item_ids[0]}"] = {"status": "pending"}
    redis.hashes[f"settlement:{item_ids[1]}"] = {"status": "failed"}
    engine = FakeEngine(
        redis,
        state={
            "pinned_item_id": str(item_ids[2]),
            "is_ended": False,
            "status": "LIVE",
            "settlement_status": "live",
        },
    )
    async with session_factory() as session:
        show = await get_show(str(show_id), session, fake_request(engine, redis))
        orders = await get_show_orders(
            str(show_id),
            {"sub": str(seller_id)},
            session,
            fake_request(engine, redis),
        )
    statuses = [item["settlement_status"] for item in show["items"]]
    assert statuses == ["pending", "failed", "live"]
    pending = orders["pending_settlements"]
    assert [entry["item_id"] for entry in pending] == [
        str(item_ids[0]),
        str(item_ids[1]),
    ]
    assert [entry["amount"] for entry in pending] == ["550.00", "1100.00"]
    assert all(entry["buyer_name"] == "Twinn Demo Buyer" for entry in pending)


@pytest.mark.asyncio
async def test_settle_winning_bid_idempotent_for_already_sold_item(
    session_factory,
):
    seller_id, buyer_id, show_id, item_ids = await seed_show(
        session_factory, first_status=AuctionItemStatus.SOLD
    )
    async with session_factory() as session:
        session.add(
            PaymentMethod(
                user_id=buyer_id,
                provider="razorpay",
                provider_customer_id="cus_demo",
                provider_payment_method_id="pay_demo",
                currency="INR",
                verified=True,
                is_default=True,
            )
        )
        await session.commit()
    gateway = AsyncMock()
    gateway.capture.return_value = CapturedPayment(payment_id="pay_1")
    for _ in range(2):
        await settle_winning_bid(
            auction_id=str(item_ids[0]),
            winner_id=str(buyer_id),
            amount=Decimal("550.00"),
            session_factory=session_factory,
            gateway=gateway,
        )
    async with session_factory() as session:
        orders = list((await session.scalars(select(Order))).all())
        captures = list((await session.scalars(select(PaymentCapture))).all())
        item = await session.get(AuctionItem, item_ids[0])
    assert len(orders) == 1
    assert orders[0].total_amount == Decimal("550.00")
    assert len(captures) == 1
    assert item.status == AuctionItemStatus.SOLD
    assert gateway.capture.await_count == 1

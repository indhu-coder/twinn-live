"""Regression tests for the critical live-loop fixes.

Covers: pinned item ID stored in Redis state, expiry settlement using the
item ID (not the show ID), permanent settlement failures not looping,
removal of the unauthenticated configure endpoint, and the seed script
setting the Redis payment-verified flag.
"""

from decimal import Decimal
import uuid

import httpx
import pytest

from app.auction.engine import AuctionEngine
from app.main import app
from app.tasks import _settle_auction
from scripts.seed_demo import set_payment_verified_flag


class FakeRedis:
    """Minimal async Redis double for engine/task unit tests."""

    def __init__(self, *, finalize_result=None, pinned_item_id=None):
        self.hashes: dict[str, dict] = {}
        self.sorted_sets: dict[str, dict] = {}
        self.published: list[tuple[str, str]] = []
        self.values: dict[str, str] = {}
        self.finalize_result = finalize_result
        self.pinned_item_id = pinned_item_id
        self.events: list[str] = []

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
        self.events.append(f"zrem:{member}")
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


def _engine(redis: FakeRedis) -> AuctionEngine:
    engine = AuctionEngine.__new__(AuctionEngine)
    engine.redis = redis
    engine._place_bid_script = None
    return engine


@pytest.mark.asyncio
async def test_configure_stores_pinned_item_id_and_next_minimum():
    redis = FakeRedis()
    engine = _engine(redis)
    show_id = str(uuid.uuid4())
    item_id = str(uuid.uuid4())

    await engine.configure_auction(
        auction_id=show_id,
        status="LIVE",
        seller_id=str(uuid.uuid4()),
        current_price=Decimal("500.00"),
        min_increment=Decimal("50.00"),
        duration_ms=60_000,
        pinned_item="Vintage Trading Card #1",
        pinned_item_id=item_id,
        show_id=show_id,
    )

    state = await engine.get_state(show_id)
    assert state["pinned_item_id"] == item_id
    assert state["show_id"] == show_id
    assert state["pinned_item"] == "Vintage Trading Card #1"
    assert state["min_increment_cents"] == 5000
    assert state["next_minimum_bid_cents"] == 55000


@pytest.mark.asyncio
async def test_expire_auction_stops_bidding_and_queues_settlement():
    redis = FakeRedis()
    engine = _engine(redis)
    show_id = str(uuid.uuid4())
    await engine.configure_auction(
        auction_id=show_id,
        status="LIVE",
        seller_id=str(uuid.uuid4()),
        current_price=Decimal("10.00"),
        min_increment=Decimal("1.00"),
        duration_ms=60_000,
        pinned_item_id=str(uuid.uuid4()),
        show_id=show_id,
    )

    assert await engine.expire_auction(show_id) is True
    state = await engine.get_state(show_id)
    assert state["status"] == "ENDED"
    # Expiration entry remains, due now, so Celery settles the winner once.
    assert show_id in redis.sorted_sets[AuctionEngine._expiration_key()]
    assert any("AUCTION_ENDED" in message for _, message in redis.published)
    # Second call is a no-op.
    assert await engine.expire_auction(show_id) is False


@pytest.mark.asyncio
async def test_expiry_settlement_uses_pinned_item_id_not_show_id():
    show_id = str(uuid.uuid4())
    item_id = str(uuid.uuid4())
    winner_id = str(uuid.uuid4())
    redis = FakeRedis(
        finalize_result=[0, winner_id, "55000"],
        pinned_item_id=item_id,
    )
    calls = []

    async def fake_settle(**kwargs):
        calls.append(kwargs)
        redis.events.append("settle")

    result = await _settle_auction(
        show_id,
        redis=redis,
        session_factory=object(),
        gateway=object(),
        settle_fn=fake_settle,
    )

    assert result == "settled"
    assert calls[0]["auction_id"] == item_id
    assert calls[0]["auction_id"] != show_id
    assert calls[0]["winner_id"] == winner_id
    assert calls[0]["amount"] == Decimal("550.00")
    # Dispatcher entry removed before settling, so Beat cannot redispatch.
    assert redis.events.index(f"zrem:{show_id}") < redis.events.index("settle")


@pytest.mark.asyncio
async def test_permanent_settlement_failure_does_not_raise_or_loop():
    show_id = str(uuid.uuid4())
    redis = FakeRedis(
        finalize_result=[0, str(uuid.uuid4()), "1000"],
        pinned_item_id=str(uuid.uuid4()),
    )

    async def failing_settle(**kwargs):
        raise ValueError("Auction item or buyer does not exist")

    result = await _settle_auction(
        show_id,
        redis=redis,
        session_factory=object(),
        gateway=object(),
        settle_fn=failing_settle,
    )

    assert result == "permanent_failure"
    assert f"zrem:{show_id}" in redis.events


@pytest.mark.asyncio
async def test_transient_settlement_failure_still_raises_for_celery_retry():
    show_id = str(uuid.uuid4())
    redis = FakeRedis(
        finalize_result=[0, str(uuid.uuid4()), "1000"],
        pinned_item_id=str(uuid.uuid4()),
    )

    async def failing_settle(**kwargs):
        raise RuntimeError("provider temporarily unavailable")

    with pytest.raises(RuntimeError):
        await _settle_auction(
            show_id,
            redis=redis,
            session_factory=object(),
            gateway=object(),
            settle_fn=failing_settle,
        )
    # Expiration entry already removed: Celery autoretry owns further
    # attempts, the every-second dispatcher will not loop this forever.
    assert f"zrem:{show_id}" in redis.events


@pytest.mark.asyncio
async def test_unauthenticated_configure_endpoint_is_gone():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as client:
        response = await client.post(
            f"/auctions/{uuid.uuid4()}/configure",
            json={
                "seller_id": str(uuid.uuid4()),
                "current_price": "1.00",
                "min_increment": "1.00",
            },
        )
    assert response.status_code in (404, 405)


@pytest.mark.asyncio
async def test_seed_sets_payment_verified_flag():
    redis = FakeRedis()
    buyer_id = uuid.uuid4()
    assert await set_payment_verified_flag(buyer_id, redis=redis) is True
    assert redis.values[f"buyer:payment-verified:{buyer_id}"] == "1"


@pytest.mark.asyncio
async def test_seed_payment_flag_warns_instead_of_failing_without_redis(capsys):
    class BrokenRedis:
        async def set(self, *args, **kwargs):
            raise ConnectionError("redis unavailable")

    assert await set_payment_verified_flag(uuid.uuid4(), redis=BrokenRedis()) is False
    assert "WARNING" in capsys.readouterr().out

"""In-process Redis substitute: bidding, presence, pub/sub, settlement."""

import asyncio
import time
from decimal import Decimal

import pytest

from app import free_mode
from app.auction.engine import AuctionEngine
from app.memory_redis import MemoryRedis
from app.tasks import _settle_auction


@pytest.mark.asyncio
async def test_memory_auction_bid_presence_pubsub_giveaway_pool():
    redis = MemoryRedis()
    engine = AuctionEngine(redis)
    await engine.configure_auction(
        auction_id="show-1", status="LIVE", seller_id="seller",
        current_price=Decimal("500"), min_increment=Decimal("50"),
        duration_ms=60_000, pinned_item="Card", pinned_item_id="item-1",
        show_id="show-1",
    )
    await engine.set_payment_verified("buyer-1")
    await redis.sadd("show:show-1:presence", "buyer-1", "buyer-2")
    assert await redis.scard("show:show-1:presence") == 2
    assert await redis.smembers("show:show-1:presence") == {"buyer-1", "buyer-2"}

    pubsub = redis.pubsub()
    await pubsub.subscribe(engine._channel("show-1"))
    result = await engine.place_bid(
        auction_id="show-1", bidder_id="buyer-1", bid_amount=Decimal("550")
    )
    assert result.accepted and result.current_price_cents == 55000
    low = await engine.place_bid(
        auction_id="show-1", bidder_id="buyer-2", bid_amount=Decimal("560")
    )
    assert not low.accepted and low.reason in (
        "bid_too_low", "verified_payment_method_required"
    )
    state = await engine.get_state("show-1")
    assert state["highest_bidder_id"] == "buyer-1"
    assert state["pinned_item_id"] == "item-1"

    messages = []
    async def collect():
        async for message in pubsub.listen():
            if message["type"] == "message":
                messages.append(message["data"])
                if len(messages) >= 1:
                    break
    await asyncio.wait_for(collect(), timeout=2)
    assert "bid_accepted" in messages[0]
    await pubsub.close()
    await redis.srem("show:show-1:presence", "buyer-2")
    assert await redis.scard("show:show-1:presence") == 1


@pytest.mark.asyncio
async def test_memory_concurrent_bids_single_winner_price():
    redis = MemoryRedis()
    engine = AuctionEngine(redis)
    await engine.configure_auction(
        auction_id="show-c", status="LIVE", seller_id="seller",
        current_price=Decimal("100"), min_increment=Decimal("10"),
        duration_ms=60_000, pinned_item_id="item-c", show_id="show-c",
    )
    for i in range(10):
        await engine.set_payment_verified(f"buyer-{i}")
    results = await asyncio.gather(*[
        engine.place_bid(
            auction_id="show-c", bidder_id=f"buyer-{i}",
            bid_amount=Decimal(110 + i * 10),
        )
        for i in range(10)
    ])
    state = await engine.get_state("show-c")
    accepted = [r for r in results if r.accepted]
    assert accepted
    assert state["current_price_cents"] == max(
        r.current_price_cents for r in accepted
    )


@pytest.mark.asyncio
async def test_memory_finalize_and_settlement_snapshot():
    redis = MemoryRedis()
    engine = AuctionEngine(redis)
    await engine.configure_auction(
        auction_id="show-2", status="LIVE", seller_id="seller",
        current_price=Decimal("100"), min_increment=Decimal("10"),
        duration_ms=1, pinned_item="Thing", pinned_item_id="item-2",
        show_id="show-2",
    )
    await asyncio.sleep(0.01)
    # No winner path through finalize script + settlement publish.
    result = await _settle_auction("show-2", redis=redis)
    assert result == "no_winner"
    state = await engine.get_state("show-2")
    assert state["is_ended"] is True


@pytest.mark.asyncio
async def test_memory_lock_and_expiry_and_keys():
    redis = MemoryRedis()
    assert await redis.set("lock", "token", nx=True, ex=300)
    assert await redis.set("lock", "other", nx=True, ex=300) is None
    assert await redis.eval(
        'if redis.call("GET", KEYS[1]) == ARGV[1] then '
        'return redis.call("DEL", KEYS[1]) end return 0',
        1, "lock", "wrong",
    ) == 0
    assert await redis.eval(
        'if redis.call("GET", KEYS[1]) == ARGV[1] then '
        'return redis.call("DEL", KEYS[1]) end return 0',
        1, "lock", "token",
    ) == 1
    await redis.hset("settlement:item-9", mapping={"status": "pending"})
    assert await redis.keys("settlement:*") == ["settlement:item-9"]
    await redis.set("short", "1", px=1)
    await asyncio.sleep(0.01)
    assert await redis.get("short") is None


@pytest.mark.asyncio
async def test_adaptive_dispatch_delay_idle_and_active():
    redis = MemoryRedis()
    assert await free_mode.next_dispatch_delay(redis, idle=30.0) == 30.0
    await redis.zadd(
        "auction:expirations", {"show-x": time.time() * 1000 + 5000}
    )
    delay = await free_mode.next_dispatch_delay(redis, idle=30.0)
    assert 4.0 < delay <= 5.0
    await redis.zadd(
        "auction:expirations", {"show-x": time.time() * 1000 - 1000}
    )
    assert await free_mode.next_dispatch_delay(redis, idle=30.0) == 0.25


@pytest.mark.asyncio
async def test_dispatch_once_memory_expired(monkeypatch):
    redis = MemoryRedis()
    engine = AuctionEngine(redis)
    await engine.configure_auction(
        auction_id="show-d", status="LIVE", seller_id="seller",
        current_price=Decimal("100"), min_increment=Decimal("10"),
        duration_ms=1, pinned_item_id="item-d", show_id="show-d",
    )
    await asyncio.sleep(0.01)
    calls = []

    async def fake_settle(auction_id, snapshot=None, redis=None):
        calls.append(auction_id)
        return "settled"

    monkeypatch.setattr(free_mode, "_settle_with_retries", fake_settle)
    assert await free_mode.dispatch_once(redis) == 1
    await asyncio.sleep(0.05)
    assert calls == ["show-d"]


@pytest.mark.asyncio
async def test_demo_mode_bid_without_payment_verification(monkeypatch):
    """PAYMENTS_DEMO_MODE: no flag/method needed to bid."""
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    redis = MemoryRedis()
    engine = AuctionEngine(redis)
    await engine.configure_auction(
        auction_id="show-demo", status="LIVE", seller_id="seller",
        current_price=Decimal("500"), min_increment=Decimal("50"),
        duration_ms=60_000, pinned_item_id="item-demo", show_id="show-demo",
    )
    result = await engine.place_bid(
        auction_id="show-demo", bidder_id="buyer-no-payment",
        bid_amount=Decimal("550"),
    )
    assert result.accepted


@pytest.mark.asyncio
async def test_real_mode_bid_still_requires_verified_payment(monkeypatch):
    monkeypatch.delenv("PAYMENTS_DEMO_MODE", raising=False)
    redis = MemoryRedis()
    engine = AuctionEngine(redis)
    await engine.configure_auction(
        auction_id="show-real", status="LIVE", seller_id="seller",
        current_price=Decimal("500"), min_increment=Decimal("50"),
        duration_ms=60_000, pinned_item_id="item-real", show_id="show-real",
    )
    result = await engine.place_bid(
        auction_id="show-real", bidder_id="buyer-no-payment",
        bid_amount=Decimal("550"),
    )
    assert not result.accepted
    assert result.reason == "verified_payment_method_required"

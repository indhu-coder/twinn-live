import asyncio
import os
import time

import pytest
import pytest_asyncio
from redis.asyncio import Redis

from app.auction.engine import AuctionEngine


@pytest_asyncio.fixture
async def auction_engine():
    redis = Redis.from_url(
        os.getenv("REDIS_TEST_URL", "redis://localhost:6379/15"),
        decode_responses=True,
        max_connections=500,
    )
    try:
        await redis.flushdb()
        yield AuctionEngine(redis)
    finally:
        try:
            await redis.flushdb()
        finally:
            await redis.aclose()


@pytest.mark.asyncio
async def test_200_simultaneous_bids_update_one_atomic_winner(auction_engine):
    auction_id = "concurrency-200"
    await auction_engine.configure_auction(
        auction_id=auction_id,
        status="LIVE",
        seller_id="seller-1",
        current_price="100.00",
        min_increment="1.00",
        duration_ms=60_000,
    )
    await asyncio.gather(
        *(auction_engine.set_payment_verified(f"bidder-{index}") for index in range(200))
    )

    async def bid(index: int):
        return await auction_engine.place_bid(
            auction_id=auction_id,
            bidder_id=f"bidder-{index}",
            bid_amount=f"{101 + index // 100}.{index % 100:02d}",
        )

    results = await asyncio.gather(*(bid(index) for index in range(200)))

    state = await auction_engine.get_state(auction_id)
    accepted = [result for result in results if result.accepted]
    winning_result = max(accepted, key=lambda result: result.current_price_cents)

    assert len(accepted) > 0
    assert state["highest_bidder_id"] == winning_result.highest_bidder_id
    assert state["current_price_cents"] == winning_result.current_price_cents


@pytest.mark.asyncio
async def test_seller_bid_is_rejected(auction_engine):
    auction_id = "seller-blocked"
    await auction_engine.configure_auction(
        auction_id=auction_id,
        status="LIVE",
        seller_id="seller-1",
        current_price="100.00",
        min_increment="1.00",
        duration_ms=60_000,
    )

    result = await auction_engine.place_bid(
        auction_id=auction_id,
        bidder_id="seller-1",
        bid_amount="101.00",
    )

    assert not result.accepted
    assert result.reason == "seller_cannot_bid"


@pytest.mark.asyncio
async def test_bid_in_final_seconds_does_not_extend_fixed_timer(auction_engine):
    """Fixed timer: a late bid must not move end_time_ms at all.

    Regression: anti-snipe added 10s when <10s remained, so a bid at 3s
    remaining jumped the countdown to 13s. The 60s pin timer now counts
    straight down to zero regardless of bids.
    """
    auction_id = "fixed-timer"
    await auction_engine.configure_auction(
        auction_id=auction_id,
        status="LIVE",
        seller_id="seller-1",
        current_price="100.00",
        min_increment="1.00",
        duration_ms=5_000,
    )
    await auction_engine.set_payment_verified("bidder-1")
    before = await auction_engine.get_state(auction_id)
    original_end_time_ms = before["end_time_ms"]

    result = await auction_engine.place_bid(
        auction_id=auction_id,
        bidder_id="bidder-1",
        bid_amount="101.00",
    )

    assert result.accepted
    assert result.end_time_ms == original_end_time_ms
    after = await auction_engine.get_state(auction_id)
    assert after["end_time_ms"] == original_end_time_ms
    expiration_score = await auction_engine.redis.zscore(
        auction_engine._expiration_key(), auction_id
    )
    assert int(expiration_score) == original_end_time_ms


@pytest.mark.asyncio
async def test_bid_at_or_after_expiry_is_rejected(auction_engine):
    auction_id = "fixed-timer-expired"
    await auction_engine.configure_auction(
        auction_id=auction_id,
        status="LIVE",
        seller_id="seller-1",
        current_price="100.00",
        min_increment="1.00",
        duration_ms=60_000,
    )
    await auction_engine.set_payment_verified("bidder-1")
    # Move the end time into the past, as the fixed timer reaching zero does.
    past_ms = int(time.time() * 1000) - 1_000
    await auction_engine.redis.hset(
        auction_engine._auction_key(auction_id), "end_time_ms", past_ms
    )

    result = await auction_engine.place_bid(
        auction_id=auction_id,
        bidder_id="bidder-1",
        bid_amount="101.00",
    )

    assert not result.accepted
    assert result.reason == "auction_expired"


@pytest.mark.asyncio
async def test_bid_without_verified_payment_method_is_rejected(auction_engine):
    auction_id = "payment-required"
    await auction_engine.configure_auction(
        auction_id=auction_id,
        status="LIVE",
        seller_id="seller-1",
        current_price="100.00",
        min_increment="1.00",
        duration_ms=60_000,
    )

    result = await auction_engine.place_bid(
        auction_id=auction_id,
        bidder_id="buyer-without-method",
        bid_amount="101.00",
    )

    assert not result.accepted
    assert result.reason == "verified_payment_method_required"

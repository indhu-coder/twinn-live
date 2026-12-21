"""Chat/bid/winner realtime payloads: names must ride every event."""
import asyncio, json
from decimal import Decimal
import pytest
from app.auction.engine import AuctionEngine
from app.memory_redis import MemoryRedis

@pytest.mark.asyncio
async def test_bid_accepted_carries_bidder_name_and_ids():
    redis = MemoryRedis(); engine = AuctionEngine(redis)
    await engine.configure_auction(auction_id="s1", status="LIVE", seller_id="seller",
        current_price=Decimal("500"), min_increment=Decimal("50"), duration_ms=60_000,
        pinned_item="Card", pinned_item_id="i1", show_id="s1")
    await engine.set_payment_verified("buyer-1")
    pubsub = redis.pubsub(); await pubsub.subscribe(engine._channel("s1"))
    result = await engine.place_bid(auction_id="s1", bidder_id="buyer-1",
        bid_amount=Decimal("550"), bidder_name="Demo Buyer", bidder_avatar_url="https://x/a.png")
    assert result.accepted
    msgs=[]
    async def collect():
        async for m in pubsub.listen():
            if m["type"]=="message":
                msgs.append(json.loads(m["data"])); break
    await asyncio.wait_for(collect(), timeout=2)
    assert msgs[0]["type"]=="bid_accepted"
    assert msgs[0]["highest_bidder_id"]=="buyer-1"
    assert msgs[0]["highest_bidder_name"]=="Demo Buyer"
    assert msgs[0]["winner_name"]=="Demo Buyer"
    await pubsub.close()

@pytest.mark.asyncio
async def test_expire_auction_winner_payload():
    redis = MemoryRedis(); engine = AuctionEngine(redis)
    await engine.configure_auction(auction_id="s2", status="LIVE", seller_id="seller",
        current_price=Decimal("500"), min_increment=Decimal("50"), duration_ms=60_000,
        pinned_item="Card", pinned_item_id="i2", show_id="s2")
    await engine.set_payment_verified("buyer-1")
    await engine.place_bid(auction_id="s2", bidder_id="buyer-1", bid_amount=Decimal("550"), bidder_name="Demo Buyer")
    await redis.hset(engine._auction_key("s2"), mapping={"highest_bidder_name":"Demo Buyer"})
    pubsub = redis.pubsub(); await pubsub.subscribe(engine._channel("s2"))
    assert await engine.expire_auction("s2")
    msgs=[]
    async def collect():
        async for m in pubsub.listen():
            if m["type"]=="message":
                msgs.append(json.loads(m["data"])); break
    await asyncio.wait_for(collect(), timeout=2)
    assert msgs[0]["type"]=="AUCTION_ENDED" and msgs[0]["winner_name"]=="Demo Buyer"
    assert msgs[0]["final_price_cents"]==55000 and msgs[0]["has_winner"] is True
    await pubsub.close()

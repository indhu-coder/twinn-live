"""Seller Studio / buyer-name / post-show orders rectification.

Repro: live room showed SOLD (Redis frozen state) while Seller Studio
still showed LIVE and post-show orders were empty with no buyer name.
Cause: the item row stays ACTIVE and no order exists until Celery
settlement succeeds; get_show only exposed winner data for SOLD items
with settled orders, and orders only returned PAID orders of ended
shows.
"""

import uuid
from decimal import Decimal
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.shows as shows_module
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    Bid,
    Order,
    OrderItem,
    OrderStatus,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.shows import end_show, get_show, get_show_orders, retry_settlement


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


class FakeEngine:
    def __init__(self, state=None):
        self.state = state
        self.expired = []

    async def get_state(self, auction_id):
        return self.state

    async def expire_auction(self, auction_id):
        self.expired.append(auction_id)
        return True


def fake_request(state=None):
    return SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(auction_engine=FakeEngine(state))
        )
    )


async def seed_pending_show(session_factory, *, show_status=ShowStatus.ENDED):
    """Ended show, item still ACTIVE, winning bid persisted, no order."""
    seller_id, buyer_id, show_id, item_id, draft_id = (
        uuid.uuid4() for _ in range(5)
    )
    async with session_factory() as session:
        session.add_all(
            [
                User(id=seller_id, email="seller@example.test", display_name="Seller"),
                User(
                    id=buyer_id,
                    email="buyer@twinn.live",
                    display_name="Twinn Demo Buyer",
                ),
                SellerProfile(user_id=seller_id, store_name="Studio"),
                Show(
                    id=show_id,
                    seller_id=seller_id,
                    title="Friday Collectibles Drop",
                    currency="INR",
                    status=show_status,
                ),
                AuctionItem(
                    id=item_id,
                    show_id=show_id,
                    title="Vintage Trading Card #1",
                    image_url="https://placehold.co/800x600/png?text=Card",
                    starting_price=Decimal("500.00"),
                    min_increment=Decimal("50.00"),
                    queue_position=0,
                    status=AuctionItemStatus.ACTIVE,
                ),
                AuctionItem(
                    id=draft_id,
                    show_id=show_id,
                    title="Limited Edition Figure #2",
                    starting_price=Decimal("1000.00"),
                    min_increment=Decimal("100.00"),
                    queue_position=1,
                    status=AuctionItemStatus.DRAFT,
                ),
                Bid(item_id=item_id, bidder_id=buyer_id, amount=Decimal("550.00")),
                # Stale bid on the draft from a previous run: must not surface.
                Bid(item_id=draft_id, bidder_id=buyer_id, amount=Decimal("1100.00")),
            ]
        )
        await session.commit()
    return seller_id, buyer_id, show_id, item_id, draft_id


@pytest.mark.asyncio
async def test_get_show_pending_settlement_carries_buyer_name(session_factory):
    seller_id, buyer_id, show_id, item_id, _ = await seed_pending_show(
        session_factory
    )
    state = {
        "pinned_item_id": str(item_id),
        "is_ended": True,
        "settlement_status": "permanent_failure",
        "winner_id": str(buyer_id),
        "final_price_cents": 55000,
        "end_time_ms": 1700000060000,
    }
    async with session_factory() as session:
        show = await get_show(str(show_id), session, fake_request(state))
    item, draft = show["items"]
    # Still ACTIVE in DB, but truthfully ended + failed, with buyer name.
    assert item["status"] == "active"
    assert item["is_auction_ended"] is True
    assert item["settlement_status"] == "failed"
    assert item["winner_id"] == str(buyer_id)
    assert item["winner_name"] == "Twinn Demo Buyer"
    assert item["highest_bid"] == "550.00"
    assert item["final_price"] == "550.00"
    assert item["sold_price"] is None
    # Draft never claims a stale winner.
    assert draft["winner_name"] is None
    assert draft["highest_bid"] is None
    assert draft["settlement_status"] is None


@pytest.mark.asyncio
async def test_get_show_winner_from_redis_when_no_db_bid(session_factory):
    """Celery never ran and bid predates persistence: Redis is truth."""
    seller_id, buyer_id, show_id, item_id, _ = await seed_pending_show(
        session_factory, show_status=ShowStatus.LIVE
    )
    async with session_factory() as session:
        from sqlalchemy import delete

        await session.execute(delete(Bid))
        await session.commit()
    state = {
        "pinned_item_id": str(item_id),
        "is_ended": True,
        "settlement_status": "pending",
        "highest_bidder_id": str(buyer_id),
        "current_price_cents": 55000,
        "end_time_ms": 1700000060000,
    }
    async with session_factory() as session:
        show = await get_show(str(show_id), session, fake_request(state))
    item = show["items"][0]
    assert item["settlement_status"] == "pending"
    assert item["winner_name"] == "Twinn Demo Buyer"
    assert item["highest_bid"] == "550.00"


@pytest.mark.asyncio
async def test_orders_include_pending_and_non_paid(session_factory):
    seller_id, buyer_id, show_id, item_id, draft_id = await seed_pending_show(
        session_factory
    )
    # A non-PAID order for another item must also be visible.
    async with session_factory() as session:
        order = Order(
            buyer_id=buyer_id,
            show_id=show_id,
            status=OrderStatus.PENDING,
            total_amount=Decimal("1100.00"),
            currency="INR",
        )
        session.add(order)
        await session.flush()
        session.add(
            OrderItem(
                order_id=order.id,
                auction_item_id=draft_id,
                unit_price=Decimal("1100.00"),
            )
        )
        await session.commit()

    async with session_factory() as session:
        result = await get_show_orders(
            str(show_id), {"sub": str(seller_id)}, session, fake_request()
        )
    assert len(result["orders"]) == 1
    assert result["orders"][0]["status"] == "pending"
    assert result["orders"][0]["status_label"] == "Pending"
    assert result["orders"][0]["buyer_name"] == "Twinn Demo Buyer"
    assert len(result["pending_settlements"]) == 1
    pending = result["pending_settlements"][0]
    assert pending["item_id"] == str(item_id)
    assert pending["buyer_name"] == "Twinn Demo Buyer"
    assert pending["amount"] == "550.00"
    assert pending["settlement_status"] == "pending"
    assert pending["retryable"] is True


@pytest.mark.asyncio
async def test_retry_settlement_enqueues_and_checks_ownership(
    session_factory, monkeypatch
):
    seller_id, buyer_id, show_id, item_id, _ = await seed_pending_show(
        session_factory
    )
    enqueued = []
    monkeypatch.setattr(
        shows_module,
        "_enqueue_settlement",
        lambda sid, snapshot=None: enqueued.append((str(sid), snapshot))
        or "task-123",
    )
    async with session_factory() as session:
        result = await retry_settlement(
            str(show_id), fake_request(), {"sub": str(seller_id)}, session
        )
    assert result["settlement_enqueued"] is True
    assert result["settlement_task_id"] == "task-123"
    assert [sid for sid, _ in enqueued] == [str(show_id)]
    # Retry carries an explicit snapshot so it settles this item even
    # after the seller pinned the next one.
    snapshot = enqueued[0][1]
    assert snapshot["item_id"] == str(item_id)
    assert snapshot["winner_id"] == str(buyer_id)
    assert snapshot["amount_cents"] == 55000
    assert result["pending_items"][0]["winner_name"] == "Twinn Demo Buyer"

    # Another seller cannot retry someone else's show.
    async with session_factory() as session:
        with pytest.raises(HTTPException) as excinfo:
            await retry_settlement(
                str(show_id),
                fake_request(),
                {"sub": str(uuid.uuid4())},
                session,
            )
        assert excinfo.value.status_code == 404
    assert [sid for sid, _ in enqueued] == [str(show_id)]


@pytest.mark.asyncio
async def test_end_show_enqueues_settlement(session_factory, monkeypatch):
    seller_id, buyer_id, show_id, item_id, _ = await seed_pending_show(
        session_factory, show_status=ShowStatus.LIVE
    )
    enqueued = []
    monkeypatch.setattr(
        shows_module,
        "_enqueue_settlement",
        lambda sid, snapshot=None: enqueued.append((str(sid), snapshot))
        or "task-456",
    )
    request = fake_request()
    async with session_factory() as session:
        result = await end_show(
            str(show_id), request, {"sub": str(seller_id)}, session
        )
    assert result["status"] == "ended"
    assert result["auction_expired"] is True
    assert result["settlement_enqueued"] is True
    assert result["settlement_task_id"] == "task-456"
    assert [sid for sid, _ in enqueued] == [str(show_id)]
    assert enqueued[0][1]["item_id"] == str(item_id)
    assert enqueued[0][1]["amount_cents"] == 55000
    assert request.app.state.auction_engine.expired == [str(show_id)]
    # Ended item is SOLD immediately; settlement pending is separate.
    async with session_factory() as session:
        item = await session.get(AuctionItem, item_id)
        assert item.status == AuctionItemStatus.SOLD


@pytest.mark.asyncio
async def test_end_show_survives_enqueue_failure(session_factory, monkeypatch):
    seller_id, buyer_id, show_id, item_id, _ = await seed_pending_show(
        session_factory, show_status=ShowStatus.LIVE
    )

    def boom(sid, snapshot=None):
        raise ConnectionError("broker down")

    monkeypatch.setattr(shows_module, "_enqueue_settlement", boom)
    async with session_factory() as session:
        result = await end_show(
            str(show_id), fake_request(), {"sub": str(seller_id)}, session
        )
    # Show still ends; failure is visible in the response, Beat/retry
    # remain as fallbacks.
    assert result["status"] == "ended"
    assert result["settlement_enqueued"] is False

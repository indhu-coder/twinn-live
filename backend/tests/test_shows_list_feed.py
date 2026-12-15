"""GET /api/shows — home live-feed list endpoint.

Covers: route ordering vs GET /{show_id} (the list must not be parsed
as a show id), live-first ordering, cover-image choice (live item
first), seller label without raw emails, cancelled shows hidden, and
the empty feed.
"""

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.shows as shows_module
from app.main import app
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    KycStatus,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)


@pytest_asyncio.fixture
async def feed_session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(shows_module, "AsyncSessionLocal", factory)
    yield factory
    await engine.dispose()


async def _make_seller(session, email="seller@twinn.live", store="Twinn Demo Store"):
    seller = User(email=email, display_name="Demo Seller", is_active=True)
    session.add(seller)
    await session.flush()
    session.add(
        SellerProfile(
            user_id=seller.id,
            store_name=store,
            kyc_status=KycStatus.APPROVED,
        )
    )
    return seller


async def _get(path):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as client:
        return await client.get(path)


@pytest.mark.asyncio
async def test_list_shows_empty_feed(feed_session_factory):
    response = await _get("/api/shows")
    assert response.status_code == 200
    assert response.json() == {"shows": []}
    # Trailing-slash form works too (no redirect dance for the feed).
    response = await _get("/api/shows/")
    assert response.status_code == 200
    assert response.json() == {"shows": []}


@pytest.mark.asyncio
async def test_list_shows_live_first_with_cover_and_seller(feed_session_factory):
    async with feed_session_factory() as session:
        seller = await _make_seller(session)
        scheduled = Show(
            seller_id=seller.id,
            title="Friday Collectibles Drop",
            status=ShowStatus.SCHEDULED,
            currency="INR",
        )
        live = Show(
            seller_id=seller.id,
            title="Sneaker Night Live",
            description="Category: Sneakers",
            status=ShowStatus.LIVE,
            currency="INR",
        )
        ended = Show(
            seller_id=seller.id,
            title="Old Watch Sale",
            status=ShowStatus.ENDED,
            currency="INR",
        )
        cancelled = Show(
            seller_id=seller.id,
            title="Cancelled Show",
            status=ShowStatus.CANCELLED,
            currency="INR",
        )
        session.add_all([scheduled, live, ended, cancelled])
        await session.flush()
        session.add_all(
            [
                AuctionItem(
                    show_id=scheduled.id,
                    title="Vintage Trading Card #1",
                    image_url="https://example.com/card.jpg",
                    starting_price="500.00",
                    min_increment="50.00",
                    queue_position=0,
                    status=AuctionItemStatus.DRAFT,
                ),
                # Live show: draft item queued first, active item second.
                # The cover must be the ACTIVE item, not queue position 0.
                AuctionItem(
                    show_id=live.id,
                    title="Queued Runner",
                    image_url="https://example.com/queued.jpg",
                    starting_price="999.00",
                    min_increment="50.00",
                    queue_position=0,
                    status=AuctionItemStatus.DRAFT,
                ),
                AuctionItem(
                    show_id=live.id,
                    title="Live Runner",
                    image_url="https://example.com/live.jpg",
                    starting_price="1499.00",
                    min_increment="50.00",
                    queue_position=1,
                    status=AuctionItemStatus.ACTIVE,
                ),
            ]
        )
        await session.commit()
        live_id = str(live.id)

    response = await _get("/api/shows")
    assert response.status_code == 200
    shows = response.json()["shows"]
    titles = [show["title"] for show in shows]
    # Live first, then scheduled, then ended; cancelled hidden.
    assert titles == [
        "Sneaker Night Live",
        "Friday Collectibles Drop",
        "Old Watch Sale",
    ]

    live_card = shows[0]
    assert live_card["show_id"] == live_id
    assert live_card["status"] == "live"
    assert live_card["currency"] == "INR"
    assert live_card["seller_name"] == "Twinn Demo Store"
    assert "@" not in live_card["seller_name"]
    assert live_card["item_count"] == 2
    assert live_card["cover_image_url"] == "https://example.com/live.jpg"
    assert live_card["live_item"]["title"] == "Live Runner"

    scheduled_card = shows[1]
    assert scheduled_card["status"] == "scheduled"
    assert scheduled_card["cover_image_url"] == "https://example.com/card.jpg"
    assert scheduled_card["live_item"] is None
    assert scheduled_card["item_count"] == 1

    # The detail route still resolves real ids and the demo slug
    # (list route did not shadow /{show_id}).
    detail = await _get(f"/api/shows/{live_id}")
    assert detail.status_code == 200
    assert detail.json()["title"] == "Sneaker Night Live"
    demo = await _get("/api/shows/demo-show")
    assert demo.status_code == 200
    assert demo.json()["title"] == "Friday Collectibles Drop"

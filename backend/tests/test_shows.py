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
async def show_session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(shows_module, "AsyncSessionLocal", factory)
    yield factory
    await engine.dispose()


@pytest.mark.asyncio
async def test_demo_show_slug_returns_seeded_show_without_uuid_parsing(
    show_session_factory,
):
    async with show_session_factory() as session:
        seller = User(
            email="seller@twinn.live",
            display_name="Twinn Demo Seller",
            is_active=True,
        )
        session.add(seller)
        await session.flush()
        session.add(
            SellerProfile(
                user_id=seller.id,
                store_name="Twinn Demo Store",
                kyc_status=KycStatus.APPROVED,
            )
        )
        show = Show(
            seller_id=seller.id,
            title="Friday Collectibles Drop",
            status=ShowStatus.SCHEDULED,
            currency="INR",
        )
        session.add(show)
        await session.flush()
        session.add(
            AuctionItem(
                show_id=show.id,
                title="Vintage Trading Card #1",
                starting_price="500.00",
                min_increment="50.00",
                queue_position=0,
                status=AuctionItemStatus.DRAFT,
            )
        )
        await session.commit()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as client:
        response = await client.get("/api/shows/demo-show")

    assert response.status_code == 200
    result = response.json()
    assert result["title"] == "Friday Collectibles Drop"
    assert result["show_id"]
    assert result["items"][0]["title"] == "Vintage Trading Card #1"

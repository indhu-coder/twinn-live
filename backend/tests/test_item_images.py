import json
import uuid
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Base,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)
from app.shows import (
    AuctionItemInput,
    ScheduleShowRequest,
    StartNextRequest,
    get_show,
    schedule_show,
    start_next_auction_item,
)


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


class FakeRedis:
    def __init__(self):
        self.published = []

    async def publish(self, channel, message):
        self.published.append((channel, message))


class FakeAuctionEngine:
    def __init__(self):
        self.configuration = None

    @staticmethod
    def _channel(show_id):
        return f"auction:{show_id}:updates"

    @staticmethod
    def decimal_to_cents(value):
        return int(value * 100)

    async def configure_auction(self, **configuration):
        self.configuration = configuration

    async def get_state(self, auction_id):
        return {
            "auction_id": auction_id,
            "end_time_ms": 456,
            "next_minimum_bid_cents": 1350,
            "pinned_item_image_url": self.configuration.get(
                "pinned_item_image_url"
            ),
        }


def _request(engine, redis):
    return SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(redis=redis, auction_engine=engine))
    )


async def _seed_seller(session, seller_id):
    session.add_all(
        [
            User(
                id=seller_id,
                email="seller@example.test",
                display_name="Seller",
                is_active=True,
            ),
            SellerProfile(user_id=seller_id, store_name="Seller Studio"),
        ]
    )
    await session.commit()


@pytest.mark.asyncio
async def test_schedule_and_get_show_round_trip_image_url(session_factory):
    seller_id = uuid.uuid4()
    async with session_factory() as session:
        await _seed_seller(session, seller_id)
        result = await schedule_show(
            ScheduleShowRequest(
                title="Image drop",
                currency="INR",
                items=[
                    AuctionItemInput(
                        title="Card with photo",
                        description="Near mint",
                        image_url="https://example.com/card.png",
                        starting_price=Decimal("500.00"),
                        min_increment=Decimal("50.00"),
                    ),
                    AuctionItemInput(
                        title="No photo yet",
                        image_url="  ",
                        starting_price=Decimal("100.00"),
                    ),
                ],
            ),
            {"sub": str(seller_id)},
            session,
        )

        show = await get_show(result["show_id"], session)
        assert show["items"][0]["image_url"] == "https://example.com/card.png"
        assert show["items"][0]["description"] == "Near mint"
        assert show["items"][1]["image_url"] is None


def test_image_url_must_be_http_or_https():
    with pytest.raises(ValidationError):
        AuctionItemInput(
            title="Bad image",
            image_url="ftp://example.com/card.png",
            starting_price=Decimal("10.00"),
        )
    with pytest.raises(ValidationError):
        AuctionItemInput(
            title="Bad image",
            image_url="javascript:alert(1)",
            starting_price=Decimal("10.00"),
        )


async def _seed_show_with_two_items(session_factory):
    seller_id, show_id = uuid.uuid4(), uuid.uuid4()
    first_id, second_id = uuid.uuid4(), uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    id=seller_id,
                    email="seller@example.test",
                    display_name="Seller",
                    is_active=True,
                ),
                SellerProfile(user_id=seller_id, store_name="Seller Studio"),
                Show(id=show_id, seller_id=seller_id, title="Live sale"),
                AuctionItem(
                    id=first_id,
                    show_id=show_id,
                    title="First queued",
                    image_url="https://example.com/first.png",
                    starting_price=Decimal("10.00"),
                    queue_position=0,
                    status=AuctionItemStatus.DRAFT,
                ),
                AuctionItem(
                    id=second_id,
                    show_id=show_id,
                    title="Selected second",
                    image_url="https://example.com/second.png",
                    starting_price=Decimal("20.00"),
                    queue_position=1,
                    status=AuctionItemStatus.DRAFT,
                ),
            ]
        )
        await session.commit()
    return seller_id, show_id, first_id, second_id


@pytest.mark.asyncio
async def test_start_next_can_start_selected_item(session_factory):
    seller_id, show_id, first_id, second_id = await _seed_show_with_two_items(
        session_factory
    )
    async with session_factory() as session:
        redis, engine = FakeRedis(), FakeAuctionEngine()
        result = await start_next_auction_item(
            str(show_id),
            StartNextRequest(item_id=second_id),
            _request(engine, redis),
            {"sub": str(seller_id)},
            session,
        )

        assert result["item_id"] == str(second_id)
        assert result["image_url"] == "https://example.com/second.png"
        assert engine.configuration["pinned_item_id"] == str(second_id)
        assert (
            engine.configuration["pinned_item_image_url"]
            == "https://example.com/second.png"
        )
        payload = json.loads(redis.published[0][1])
        assert payload["type"] == "ITEM_PINNED"
        assert payload["pinned_item_image_url"] == "https://example.com/second.png"

        first = await session.get(AuctionItem, first_id)
        second = await session.get(AuctionItem, second_id)
        assert first.status == AuctionItemStatus.DRAFT
        assert second.status == AuctionItemStatus.ACTIVE


@pytest.mark.asyncio
async def test_start_selected_item_rejects_wrong_show_and_non_draft(session_factory):
    seller_id, show_id, first_id, second_id = await _seed_show_with_two_items(
        session_factory
    )
    other_show_id, foreign_item_id = uuid.uuid4(), uuid.uuid4()
    async with session_factory() as session:
        session.add_all(
            [
                Show(id=other_show_id, seller_id=seller_id, title="Other show"),
                AuctionItem(
                    id=foreign_item_id,
                    show_id=other_show_id,
                    title="Foreign item",
                    starting_price=Decimal("5.00"),
                    status=AuctionItemStatus.DRAFT,
                ),
            ]
        )
        await session.commit()

        with pytest.raises(HTTPException) as wrong_show:
            await start_next_auction_item(
                str(show_id),
                StartNextRequest(item_id=foreign_item_id),
                _request(FakeAuctionEngine(), FakeRedis()),
                {"sub": str(seller_id)},
                session,
            )
        assert wrong_show.value.status_code == 404

        second = await session.get(AuctionItem, second_id)
        second.status = AuctionItemStatus.SOLD
        await session.commit()
        with pytest.raises(HTTPException) as non_draft:
            await start_next_auction_item(
                str(show_id),
                StartNextRequest(item_id=second_id),
                _request(FakeAuctionEngine(), FakeRedis()),
                {"sub": str(seller_id)},
                session,
            )
        assert non_draft.value.status_code == 409


def test_image_url_migration_chains_from_previous_head():
    migration = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "0005_auction_item_image_url.py"
    ).read_text()
    assert 'revision: str = "0005_auction_item_image_url"' in migration
    assert 'down_revision: Union[str, None] = "0004_user_password_hash"' in migration
    assert '"auction_items"' in migration
    assert '"image_url"' in migration
    assert "op.drop_column" in migration

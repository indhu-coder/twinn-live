from decimal import Decimal
from unittest.mock import AsyncMock
import uuid

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import (
    AuctionItem,
    Base,
    Bid,
    EscrowLedger,
    Order,
    OrderItem,
    PaymentCapture,
    PaymentMethod,
    SellerProfile,
    Show,
    User,
)
from app.settlement import settle_winning_bid
from app.payments import CapturedPayment


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


@pytest.mark.asyncio
async def test_settlement_captures_once_and_bundles_wins_by_buyer_and_show(session_factory):
    buyer_id = uuid.uuid4()
    seller_id = uuid.uuid4()
    show_id = uuid.uuid4()
    auction_ids = [uuid.uuid4(), uuid.uuid4()]

    async with session_factory() as session:
        session.add_all(
            [
                User(id=buyer_id, email="buyer@example.test", display_name="Buyer", is_active=True),
                User(id=seller_id, email="seller@example.test", display_name="Seller", is_active=True),
                SellerProfile(user_id=seller_id, store_name="Seller Store", payout_account_id="acct_test"),
                Show(id=show_id, seller_id=seller_id, title="Test show", currency="USD"),
                PaymentMethod(
                    user_id=buyer_id,
                    provider="stripe",
                    provider_customer_id="cus_test",
                    provider_payment_method_id="pm_test",
                    currency="USD",
                    verified=True,
                    is_default=True,
                ),
                *[
                    AuctionItem(
                        id=auction_id,
                        show_id=show_id,
                        title=f"Item {index}",
                        starting_price=Decimal("1.00"),
                    )
                    for index, auction_id in enumerate(auction_ids)
                ],
            ]
        )
        await session.commit()

    gateway = AsyncMock()
    gateway.capture.return_value = CapturedPayment(payment_id="pi_test")
    for auction_id, amount in zip(auction_ids, (Decimal("10.00"), Decimal("20.00"))):
        await settle_winning_bid(
            auction_id=str(auction_id),
            winner_id=str(buyer_id),
            amount=amount,
            session_factory=session_factory,
            gateway=gateway,
        )

    await settle_winning_bid(
        auction_id=str(auction_ids[0]),
        winner_id=str(buyer_id),
        amount=Decimal("10.00"),
        session_factory=session_factory,
        gateway=gateway,
    )

    async with session_factory() as session:
        orders = list((await session.scalars(select(Order))).all())
        assert len(orders) == 1
        assert orders[0].total_amount == Decimal("30.00")
        assert len((await session.scalars(select(OrderItem))).all()) == 2
        assert len((await session.scalars(select(Bid))).all()) == 2
        captures = list((await session.scalars(select(PaymentCapture))).all())
        assert len(captures) == 2
        assert all(capture.status == "succeeded" for capture in captures)
        assert all(capture.provider_payment_id == "pi_test" for capture in captures)
        assert {capture.idempotency_key for capture in captures} == {
            f"{auction_id}:{buyer_id}" for auction_id in auction_ids
        }
        escrow_entries = list((await session.scalars(select(EscrowLedger))).all())
        assert len(escrow_entries) == 2
        assert all(entry.status.value == "held" for entry in escrow_entries)
        assert sum(entry.platform_commission for entry in escrow_entries) == Decimal("2.40")

    assert gateway.capture.await_count == 2

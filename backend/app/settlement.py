import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Bid,
    EscrowEntryType,
    EscrowLedger,
    EscrowStatus,
    Order,
    OrderItem,
    OrderStatus,
    PaymentCapture,
    PaymentMethod,
    SellerProfile,
    Show,
    User,
)
from app.payments import CapturedPayment, PaymentGateway, Provider


COMMISSION_RATE = Decimal("0.08")


def calculate_commission(amount: Decimal) -> tuple[Decimal, Decimal]:
    commission = (amount * COMMISSION_RATE).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return commission, amount - commission


async def settle_winning_bid(
    *,
    auction_id: str,
    winner_id: str,
    amount: Decimal,
    session_factory: async_sessionmaker[AsyncSession],
    gateway: PaymentGateway,
) -> None:
    item_uuid = uuid.UUID(auction_id)
    winner_uuid = uuid.UUID(winner_id)
    idempotency_key = f"{auction_id}:{winner_id}"

    async with session_factory() as session:
        details = (
            await session.execute(
                select(
                    AuctionItem.show_id,
                    Show.currency,
                    SellerProfile.payout_account_id,
                    User.email,
                )
                .join(Show, Show.id == AuctionItem.show_id)
                .join(SellerProfile, SellerProfile.user_id == Show.seller_id)
                .join(User, User.id == winner_uuid)
                .where(AuctionItem.id == item_uuid)
            )
        ).one_or_none()
        if details is None:
            raise ValueError(f"Auction item or buyer does not exist: {auction_id}")
        show_id, currency, seller_account_id, customer_email = details

        payment_method = await session.scalar(
            select(PaymentMethod)
            .where(
                PaymentMethod.user_id == winner_uuid,
                PaymentMethod.currency == currency,
                PaymentMethod.verified.is_(True),
            )
            .order_by(PaymentMethod.is_default.desc(), PaymentMethod.verified_at.desc())
        )
        if payment_method is None:
            if os.getenv("PAYMENTS_DEMO_MODE", "").strip().lower() != "true":
                raise ValueError(
                    f"Winner {winner_id} has no verified {currency} payment method"
                )
            # Demo: no payment verification; internal placeholder so
            # capture/order rows settle with the fake demo capture.
            payment_method = PaymentMethod(
                user_id=winner_uuid,
                provider="razorpay",
                provider_customer_id=f"cus_demo_{winner_uuid.hex}",
                provider_payment_method_id=f"pay_demo_{winner_uuid.hex}",
                currency=currency,
                verified=True,
                is_default=True,
                verified_at=datetime.now(timezone.utc),
            )
            session.add(payment_method)
            await session.flush()

        capture = await session.scalar(
            select(PaymentCapture)
            .where(PaymentCapture.auction_item_id == item_uuid)
            .order_by(PaymentCapture.created_at, PaymentCapture.id)
            .limit(1)
        )
        if capture is None:
            capture = PaymentCapture(
                auction_item_id=item_uuid,
                winner_id=winner_uuid,
                payment_method_id=payment_method.id,
                idempotency_key=idempotency_key,
                provider=payment_method.provider,
                amount=amount,
                currency=currency,
                status="processing",
            )
            session.add(capture)
            await session.commit()
        elif (
            capture.winner_id != winner_uuid
            or capture.amount != amount
            or capture.idempotency_key != idempotency_key
            or capture.currency != currency
        ):
            raise ValueError("Auction settlement conflicts with its existing capture")

        winning_bid = await session.scalar(
            select(Bid).where(
                Bid.item_id == item_uuid,
                Bid.bidder_id == winner_uuid,
                Bid.amount == amount,
            )
        )
        if winning_bid is None:
            session.add(Bid(item_id=item_uuid, bidder_id=winner_uuid, amount=amount))
        await session.commit()

        if capture.status != "succeeded":
            # A retry after a provider timeout safely repeats with the same idempotency key.
            async with session_factory() as capture_session:
                payment_method = await capture_session.get(PaymentMethod, capture.payment_method_id)
                if payment_method is None or not payment_method.verified:
                    raise ValueError("The winner's verified payment method is unavailable")
                if payment_method.provider not in ("razorpay", "stripe"):
                    raise ValueError("Unsupported payment provider on verified method")
                provider: Provider = payment_method.provider
                result = await gateway.capture(
                    provider=provider,
                    payment_method_id=payment_method.provider_payment_method_id,
                    customer_id=payment_method.provider_customer_id,
                    amount=amount,
                    currency=currency,
                    idempotency_key=idempotency_key,
                    seller_account_id=seller_account_id,
                    customer_email=customer_email,
                )
        else:
            result = CapturedPayment(payment_id=capture.provider_payment_id or "")

    async with session_factory() as session:
        async with session.begin():
            capture = await session.scalar(
                select(PaymentCapture)
                .where(PaymentCapture.auction_item_id == item_uuid)
                .with_for_update()
            )
            if capture is None:
                raise RuntimeError("Payment capture record disappeared during settlement")
            if capture.status != "succeeded":
                capture.status = "succeeded"
                capture.provider_payment_id = result.payment_id

            order = await session.scalar(
                select(Order)
                .where(Order.buyer_id == winner_uuid, Order.show_id == show_id)
                .with_for_update()
            )
            if order is None:
                order = Order(
                    buyer_id=winner_uuid,
                    show_id=show_id,
                    status=OrderStatus.PAID,
                    total_amount=Decimal("0.00"),
                    currency=currency,
                )
                session.add(order)
                await session.flush()
            elif order.currency != currency:
                raise ValueError("Cannot bundle auctions with different currencies into one order")

            item = await session.get(AuctionItem, item_uuid)
            if item is None:
                raise ValueError(f"Auction item does not exist: {auction_id}")
            order_item = await session.scalar(
                select(OrderItem)
                .where(OrderItem.auction_item_id == item_uuid)
                .order_by(OrderItem.created_at, OrderItem.id)
                .limit(1)
            )
            if order_item is None:
                # Snapshot the listing's shipping onto the order.
                # The capture above was the winning bid only, so
                # buyer-paid shipping is recorded as the order's
                # shipping snapshot, not added to the charged
                # total here.
                session.add(
                    OrderItem(
                        order_id=order.id,
                        auction_item_id=item_uuid,
                        unit_price=amount,
                        quantity=1,
                        shipping_cost_cents=item.shipping_cost_cents,
                    )
                )
                order.total_amount += amount
                order.shipping_cost_cents = (
                    order.shipping_cost_cents or 0
                ) + item.shipping_cost_cents
                if order.shipping_paid_by is None:
                    order.shipping_paid_by = item.shipping_paid_by
                if item.quantity > 0:
                    item.quantity -= 1
            order.status = OrderStatus.PAID

            ledger = await session.scalar(
                select(EscrowLedger).where(EscrowLedger.idempotency_key == idempotency_key)
            )
            if ledger is None:
                commission, seller_net = calculate_commission(amount)
                session.add(
                    EscrowLedger(
                        order_id=order.id,
                        auction_item_id=item_uuid,
                        entry_type=EscrowEntryType.HOLD,
                        amount=amount,
                        currency=currency,
                        platform_commission=commission,
                        seller_net=seller_net,
                        status=EscrowStatus.HELD,
                        idempotency_key=idempotency_key,
                    )
                )

            item.status = AuctionItemStatus.SOLD

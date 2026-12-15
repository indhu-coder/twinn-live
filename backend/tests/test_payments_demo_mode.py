from decimal import Decimal

import pytest

from app.payments import PaymentGateway, PaymentGatewayConfigurationError


async def _capture(**overrides):
    kwargs = dict(
        provider="razorpay",
        payment_method_id="pay_demo_twinn_buyer",
        customer_id="cus_demo_twinn_buyer",
        amount=Decimal("100.00"),
        currency="INR",
        idempotency_key="item1:buyer1",
        seller_account_id=None,
        customer_email="buyer@twinn.live",
    )
    kwargs.update(overrides)
    return await PaymentGateway().capture(**kwargs)


@pytest.mark.asyncio
async def test_demo_capture_when_explicitly_enabled(monkeypatch):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    result = await _capture()
    assert result.payment_id == "demo_capture_item1:buyer1"


@pytest.mark.asyncio
async def test_demo_ids_still_fail_without_opt_in(monkeypatch):
    monkeypatch.delenv("PAYMENTS_DEMO_MODE", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    with pytest.raises(PaymentGatewayConfigurationError):
        await _capture()


@pytest.mark.asyncio
async def test_real_ids_never_take_demo_path(monkeypatch):
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    with pytest.raises(PaymentGatewayConfigurationError):
        await _capture(
            payment_method_id="pay_real123", customer_id="cus_real123"
        )

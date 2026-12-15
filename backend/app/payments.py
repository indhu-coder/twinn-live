import os
import time
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal
from urllib.parse import quote

import httpx


Provider = Literal["razorpay", "stripe"]
PROVIDER_CURRENCY = {"razorpay": "INR", "stripe": "USD"}


@dataclass(frozen=True)
class VerifiedPaymentMethod:
    customer_id: str
    payment_method_id: str


@dataclass(frozen=True)
class CapturedPayment:
    payment_id: str


class PaymentGatewayError(RuntimeError):
    pass


class PaymentGatewayConfigurationError(PaymentGatewayError):
    pass


class PaymentGateway:
    async def verify_setup_reference(
        self, provider: Provider, setup_reference: str
    ) -> VerifiedPaymentMethod:
        if provider == "stripe":
            secret = os.getenv("STRIPE_SECRET_KEY", "")
            if not secret.startswith("sk_test_"):
                raise PaymentGatewayConfigurationError("Stripe test-mode credentials are not configured")
            async with httpx.AsyncClient(
                auth=(secret, ""), base_url="https://api.stripe.com", timeout=15
            ) as client:
                response = await client.get(
                    f"/v1/setup_intents/{quote(setup_reference, safe='')}"
                )
                response.raise_for_status()
            intent = response.json()
            if intent.get("status") != "succeeded" or not intent.get("customer") or not intent.get("payment_method"):
                raise PaymentGatewayError("Stripe setup intent is not a completed customer setup")
            return VerifiedPaymentMethod(
                customer_id=str(intent["customer"]),
                payment_method_id=str(intent["payment_method"]),
            )

        key_id = os.getenv("RAZORPAY_KEY_ID", "")
        key_secret = os.getenv("RAZORPAY_KEY_SECRET", "")
        if not key_id.startswith("rzp_test_") or not key_secret:
            raise PaymentGatewayConfigurationError("Razorpay test-mode credentials are not configured")
        async with httpx.AsyncClient(
            auth=(key_id, key_secret),
            base_url="https://api.razorpay.com",
            timeout=15,
        ) as client:
            response = await client.get(f"/v1/tokens/{quote(setup_reference, safe='')}")
            response.raise_for_status()
        token = response.json()
        expired_at = token.get("expired_at")
        if not token.get("customer_id") or (
            expired_at is not None and int(expired_at) <= time.time()
        ):
            raise PaymentGatewayError("Razorpay token is not an active customer mandate")
        return VerifiedPaymentMethod(
            customer_id=str(token["customer_id"]),
            payment_method_id=str(token.get("id") or setup_reference),
        )

    async def capture(
        self,
        *,
        provider: Provider,
        payment_method_id: str,
        customer_id: str,
        amount: Decimal,
        currency: str,
        idempotency_key: str,
        seller_account_id: str | None,
        customer_email: str,
    ) -> CapturedPayment:
        amount_minor = int(amount * 100)
        if Decimal(amount_minor) / 100 != amount:
            raise ValueError("Payment amount must have no fractional minor units")

        # Local walkthrough only: the seeded demo buyer has placeholder
        # provider IDs (pay_demo_*/cus_demo_*) that no real gateway can
        # capture. Allow a fake capture ONLY when explicitly opted in via
        # PAYMENTS_DEMO_MODE=true AND both IDs are demo placeholders, so
        # real payment methods can never take this path. Never enable
        # this outside a local/demo environment.
        if (
            os.getenv("PAYMENTS_DEMO_MODE", "").strip().lower() == "true"
            and payment_method_id.startswith("pay_demo_")
            and customer_id.startswith("cus_demo_")
        ):
            return CapturedPayment(payment_id=f"demo_capture_{idempotency_key}")

        if provider == "stripe":
            if currency != "USD" or not seller_account_id:
                raise PaymentGatewayError("Stripe Connect requires USD and a connected seller account")
            secret = os.getenv("STRIPE_SECRET_KEY", "")
            if not secret.startswith("sk_test_"):
                raise PaymentGatewayConfigurationError("Stripe test-mode credentials are not configured")
            form = {
                "amount": str(amount_minor),
                "currency": currency.lower(),
                "customer": customer_id,
                "payment_method": payment_method_id,
                "confirm": "true",
                "off_session": "true",
                "transfer_group": f"auction_{idempotency_key}",
                "metadata[seller_account_id]": seller_account_id,
            }
            async with httpx.AsyncClient(
                auth=(secret, ""), base_url="https://api.stripe.com", timeout=30
            ) as client:
                response = await client.post(
                    "/v1/payment_intents",
                    data=form,
                    headers={"Idempotency-Key": idempotency_key},
                )
                response.raise_for_status()
            payment = response.json()
            if payment.get("status") != "succeeded":
                raise PaymentGatewayError("Stripe payment was not captured")
            return CapturedPayment(payment_id=str(payment["id"]))

        if currency != "INR":
            raise PaymentGatewayError("Razorpay Route supports INR payments only")
        key_id = os.getenv("RAZORPAY_KEY_ID", "")
        key_secret = os.getenv("RAZORPAY_KEY_SECRET", "")
        if not key_id.startswith("rzp_test_") or not key_secret:
            raise PaymentGatewayConfigurationError("Razorpay test-mode credentials are not configured")
        auth = (key_id, key_secret)
        async with httpx.AsyncClient(
            auth=auth, base_url="https://api.razorpay.com", timeout=30
        ) as client:
            order_response = await client.post(
                "/v1/orders",
                json={
                    "amount": amount_minor,
                    "currency": "INR",
                    "receipt": idempotency_key[:40],
                    "payment_capture": 1,
                },
                headers={"X-Razorpay-Idempotency-Key": idempotency_key},
            )
            order_response.raise_for_status()
            order_id = order_response.json()["id"]
            payment_response = await client.post(
                "/v1/payments/create/recurring",
                json={
                    "order_id": order_id,
                    "amount": amount_minor,
                    "currency": "INR",
                    "customer_id": customer_id,
                    "token": payment_method_id,
                    "email": customer_email,
                    "recurring": "1",
                    "description": f"Auction settlement {idempotency_key}",
                },
                headers={"X-Razorpay-Idempotency-Key": idempotency_key},
            )
            payment_response.raise_for_status()
        payment = payment_response.json()
        if payment.get("status") == "authorized":
            async with httpx.AsyncClient(
                auth=auth, base_url="https://api.razorpay.com", timeout=30
            ) as client:
                capture_response = await client.post(
                    f"/v1/payments/{payment['id']}/capture",
                    json={"amount": amount_minor, "currency": "INR"},
                    headers={"X-Razorpay-Idempotency-Key": idempotency_key},
                )
                capture_response.raise_for_status()
            payment = capture_response.json()
        if payment.get("status") != "captured":
            raise PaymentGatewayError("Razorpay mandate payment was not captured")
        return CapturedPayment(payment_id=str(payment["id"]))

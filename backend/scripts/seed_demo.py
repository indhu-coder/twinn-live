"""Seed / fully refresh the demo marketplace.

Running this refreshes *everything* about the demo show: the ten
items return to DRAFT with images + descriptions, and old orders,
escrow/capture rows, bids, giveaway items and Redis auction /
settlement records are cleared (see app.demo_reset). The same reset
is available in Seller Studio via POST /api/shows/demo-show/reset.
"""

import asyncio
import os

from redis.asyncio import Redis as AsyncRedis

from app.auth import DEMO_PASSWORD
from app.db import AsyncSessionLocal, engine
from app.demo_reset import (
    DEMO_ADMIN_EMAIL,
    DEMO_BUYER_EMAIL,
    DEMO_ITEM_SPECS,
    DEMO_SELLER_EMAIL,
    DEMO_SHOW_TITLE,
    reset_demo_show,
    set_payment_verified_flag,
)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
SELLER_EMAIL = DEMO_SELLER_EMAIL
BUYER_EMAIL = DEMO_BUYER_EMAIL
SHOW_TITLE = DEMO_SHOW_TITLE

__all__ = [
    "DEMO_ITEM_SPECS",
    "SELLER_EMAIL",
    "BUYER_EMAIL",
    "SHOW_TITLE",
    "seed_demo",
]


async def seed_demo() -> dict:
    redis = AsyncRedis.from_url(REDIS_URL, decode_responses=True)
    try:
        async with AsyncSessionLocal() as session:
            summary = await reset_demo_show(session, redis)
    finally:
        await redis.aclose()

    if not summary["redis_cleared"]:
        print(
            "WARNING: demo database refreshed, but Redis cleanup "
            "failed. Start Redis and re-run this seed (or tap Reset "
            "demo show in Seller Studio) so stale auction/settlement "
            "state and the buyer payment-verified flag are cleared."
        )
    print(f"show_id: {summary['show_id']}")
    print(f"item_count: {summary['items_reset']}")
    print(f"item_ids: {', '.join(summary['item_ids'])}")
    print(f"orders_deleted: {summary['orders_deleted']}")
    print(f"bids_deleted: {summary['bids_deleted']}")
    print(f"extra_items_deleted: {summary['extra_items_deleted']}")
    print(f"redis_cleared: {summary['redis_cleared']}")
    print(f"seller_email: {SELLER_EMAIL}")
    print(f"buyer_email: {BUYER_EMAIL}")
    # Seller/buyer only — this password ships in the app for
    # quick-fill. It is NOT the admin password.
    print(f"demo_seller_buyer_password: {DEMO_PASSWORD}")
    print(f"admin_email: {DEMO_ADMIN_EMAIL}")
    # Status only, never the value: the admin password comes from
    # the ADMIN_PASSWORD env var (backend/.env locally, Railway
    # Variables hosted). "locked"/"absent" means ADMIN_PASSWORD
    # is unset or too short and admin login is disabled.
    print(f"admin_status: {summary.get('admin_status')}")
    return summary


async def main() -> None:
    try:
        await seed_demo()
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())

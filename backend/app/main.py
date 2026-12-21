import asyncio
import logging
import os
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from app.account import router as account_router
from app.auction.api import router as auction_router
from app.auction.engine import AuctionEngine
from app.admin import router as admin_router
from app.notifications import router as follows_router
from app.auth import AVATAR_UPLOAD_DIR, router as auth_router
from app.shows import LISTING_UPLOAD_DIR
from app.config import FREE_SINGLE_SERVICE
from app.payment_api import router as payments_router
from app.payments import PaymentGateway
from app.shows import (
    router as shows_router,
    seller_router,
    shipping_router,
)
from fastapi.middleware.cors import CORSMiddleware

logger = logging.getLogger(__name__)

# REDIS_MODE=memory (single-service prototype/APK) keeps realtime
# state in-process with zero Upstash commands; redis/auto use
# REDIS_URL. See app.redis_client.


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.redis_client import create_verified_redis, redis_diagnostics

    redis, redis_pool = await create_verified_redis()
    dispatcher_task = None
    try:
        app.state.redis_pool = redis_pool
        app.state.redis = redis
        app.state.auction_engine = AuctionEngine(redis)
        app.state.payment_gateway = PaymentGateway()
        app.state.free_single_service = FREE_SINGLE_SERVICE
        app.state.redis_mode = redis_diagnostics()["redis_mode"]
        if FREE_SINGLE_SERVICE or app.state.redis_mode == "memory":
            # No Celery worker/beat in free/memory mode: settle expired
            # auctions from inside this process. Exactly one
            # dispatcher per process; settlement locks/idempotency
            # guard against duplicates regardless.
            from app.free_mode import run_dispatcher

            dispatcher_task = asyncio.create_task(run_dispatcher(redis))
            app.state.settlement_dispatcher = dispatcher_task
            logger.info("FREE_SINGLE_SERVICE on: in-process settlement")
        yield
    finally:
        if dispatcher_task is not None:
            dispatcher_task.cancel()
            with suppress(asyncio.CancelledError):
                await dispatcher_task
        await redis.aclose()
        if redis_pool is not None:
            await redis_pool.aclose()


app = FastAPI(title="Twinn Live Marketplace API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(admin_router)
app.include_router(account_router)
app.include_router(follows_router)
app.include_router(auth_router, prefix="/api")
app.include_router(auth_router)
app.include_router(auction_router)
app.include_router(payments_router)
app.include_router(shows_router)
app.include_router(seller_router)
app.include_router(shipping_router)

# Uploaded profile pictures (backend/uploads/avatars). Created on
# import so the mount never fails on a fresh checkout.
AVATAR_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount(
    "/uploads/avatars",
    StaticFiles(directory=str(AVATAR_UPLOAD_DIR)),
    name="avatars",
)
LISTING_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount(
    "/uploads/listings",
    StaticFiles(directory=str(LISTING_UPLOAD_DIR)),
    name="listings",
)


@app.get("/health")
async def health():
    # Bootstrap (AUTO_MIGRATE/AUTO_SEED_DEMO) runs in the entrypoint
    # before uvicorn; its state file lets health report a failed
    # migration/seed as 503 instead of ok-while-data-routes-500.
    from app.bootstrap import read_state
    from app.livekit import livekit_diagnostics
    from app.redis_client import redis_diagnostics

    bootstrap = read_state()
    failed = (
        bootstrap["migrate"] == "error"
        or bootstrap["seed"] == "error"
        or bootstrap.get("admin_sync") == "error"
    )
    body = {
        "status": "error" if failed else "ok",
        "free_single_service": str(FREE_SINGLE_SERVICE).lower(),
        "auto_migrate": str(bootstrap["auto_migrate"]).lower(),
        "auto_seed_demo": str(bootstrap["auto_seed_demo"]).lower(),
        "migrate": bootstrap["migrate"],
        "seed": bootstrap["seed"],
        # active | locked | absent | error | skipped | not_run.
        # Status only — never the ADMIN_PASSWORD value.
        "admin_sync": bootstrap.get("admin_sync", "not_run"),
        # Booleans/host-type only — never URL or keys. "localhost"
        # here means buyers on other devices can never connect.
        **livekit_diagnostics(),
        # memory|redis + ok|fallback; no URL/credentials.
        **redis_diagnostics(),
    }
    if bootstrap.get("error"):
        body["bootstrap_error"] = bootstrap["error"]
    return JSONResponse(body, status_code=503 if failed else 200)

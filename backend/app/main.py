import asyncio
import logging
import os
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from redis.asyncio import ConnectionPool, Redis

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

# Upstash free Redis is rediss:// (TLS); redis.asyncio handles the
# scheme natively, Lua scripts included.
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")


@asynccontextmanager
async def lifespan(app: FastAPI):
    redis_pool = ConnectionPool.from_url(
        REDIS_URL,
        decode_responses=True,
        max_connections=500,
    )
    redis = Redis(connection_pool=redis_pool)
    dispatcher_task = None
    try:
        await redis.ping()
        app.state.redis_pool = redis_pool
        app.state.redis = redis
        app.state.auction_engine = AuctionEngine(redis)
        app.state.payment_gateway = PaymentGateway()
        app.state.free_single_service = FREE_SINGLE_SERVICE
        if FREE_SINGLE_SERVICE:
            # No Celery worker/beat in free mode: settle expired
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
    }
    if bootstrap.get("error"):
        body["bootstrap_error"] = bootstrap["error"]
    return JSONResponse(body, status_code=503 if failed else 200)

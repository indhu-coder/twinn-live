"""Free single-service mode: settlement without Celery.

Render's free tier has no background worker, so in
FREE_SINGLE_SERVICE mode the FastAPI process itself runs the
settlement dispatcher: an asyncio task polls the Redis expirations
set every second (the job Celery Beat + dispatch_expired_auctions
does in normal mode) and settles expired auctions in-process via the
exact same ``_settle_auction`` logic — snapshot capture, per-item
locks and idempotency are unchanged, only the transport differs.

Enqueue paths (end-show, start-next, retry-settlement) route through
``enqueue_settlement`` here: normal mode publishes a Celery task,
free mode schedules the settlement coroutine on the running loop
with the same retry-with-snapshot semantics as the Celery task.
"""

import asyncio
import logging
import os
import time
import uuid

from redis.asyncio import Redis as AsyncRedis

from app.config import FREE_SINGLE_SERVICE
from app.settlement_state import record_settlement_state

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
MAX_RETRIES = 5

# In-flight in-process settlements, kept referenced so the loop does
# not garbage-collect them mid-flight, and keyed so the dispatcher
# does not spawn duplicates for the same auction/item.
_inflight: dict[str, asyncio.Task] = {}


def free_single_service() -> bool:
    # Read the module flag (not env) so tests can monkeypatch it.
    return FREE_SINGLE_SERVICE


async def _settle_with_retries(auction_id: str, snapshot=None, redis=None) -> str:
    """Run _settle_auction, retrying transient failures with snapshot.

    Mirrors the Celery task: SettlementRetry carries the captured
    snapshot, backoff doubles up to 60s, and exhausting retries
    records permanent_failure so the Retry button can re-enqueue.
    """
    from app.tasks import SettlementRetry, _settle_auction

    attempt = 0
    current_snapshot = snapshot
    while True:
        try:
            return await _settle_auction(
                auction_id, snapshot=current_snapshot, redis=redis
            )
        except SettlementRetry as retry:
            current_snapshot = retry.snapshot
            if attempt >= MAX_RETRIES:
                logger.exception(
                    "In-process settlement failed permanently for %s",
                    auction_id,
                )
                try:
                    client = redis or AsyncRedis.from_url(
                        REDIS_URL, decode_responses=True
                    )
                    try:
                        await record_settlement_state(
                            client,
                            current_snapshot.get("item_id"),
                            "permanent_failure",
                            show_id=current_snapshot.get("show_id")
                            or auction_id,
                            winner_id=current_snapshot.get("winner_id"),
                            amount_cents=current_snapshot.get("amount_cents"),
                        )
                    finally:
                        if redis is None:
                            await client.aclose()
                except Exception:
                    logger.exception("Failed to record settlement failure")
                return "permanent_failure"
            await asyncio.sleep(min(2**attempt, 60))
            attempt += 1


def _track(key: str, coro) -> asyncio.Task:
    task = asyncio.ensure_future(coro)
    _inflight[key] = task

    def _done(done_task, _key=key):
        _inflight.pop(_key, None)
        if done_task.cancelled():
            return
        exc = done_task.exception()
        if exc is not None:
            logger.exception("In-process settlement task failed", exc_info=exc)

    task.add_done_callback(_done)
    return task


def schedule_settlement(show_id, snapshot: dict | None = None) -> str:
    """Schedule settlement in-process; returns a task-id-like string."""
    key = (
        f"item:{snapshot['item_id']}"
        if snapshot and snapshot.get("item_id")
        else f"auction:{show_id}"
    )
    existing = _inflight.get(key)
    if existing is not None and not existing.done():
        return f"in-process:{key}"
    _track(key, _settle_with_retries(str(show_id), snapshot))
    return f"in-process:{key}:{uuid.uuid4().hex[:8]}"


def enqueue_settlement(show_id, snapshot: dict | None = None) -> str:
    """Single enqueue entry point for shows.py.

    Normal mode: Celery send_task (explicit app, as before — the
    FastAPI process never imports the worker app otherwise).
    Free mode: in-process scheduling, no broker involved.
    """
    if free_single_service():
        return schedule_settlement(show_id, snapshot)
    from app.celery_app import celery_app

    args = [str(show_id)] + ([snapshot] if snapshot else [])
    result = celery_app.send_task("app.tasks.settle_auction", args=args)
    return str(result.id)


async def dispatch_once(redis) -> int:
    """One dispatcher pass: settle every expired auction. Returns count."""
    from app.auction.engine import AuctionEngine
    from app.tasks import _item_lock_key, _settlement_lock_key

    now_ms = int(time.time() * 1000)
    try:
        # Server time, like the Celery dispatcher: client clock skew
        # must not settle an auction early/late.
        seconds, microseconds = await redis.time()
        now_ms = seconds * 1000 + microseconds // 1000
    except Exception:
        pass
    auction_ids = await redis.zrangebyscore(
        "auction:expirations", "-inf", now_ms, start=0, num=100
    )
    dispatched = 0
    for raw_id in auction_ids:
        auction_id = raw_id.decode() if isinstance(raw_id, bytes) else str(raw_id)
        key = f"auction:{auction_id}"
        if key in _inflight and not _inflight[key].done():
            continue
        pinned_item_id = await redis.hget(
            AuctionEngine._auction_key(auction_id), "pinned_item_id"
        )
        if pinned_item_id and await redis.exists(
            _item_lock_key(str(pinned_item_id))
        ):
            continue
        if await redis.exists(_settlement_lock_key(auction_id)):
            continue
        _track(key, _settle_with_retries(auction_id, redis=redis))
        dispatched += 1
    return dispatched


async def _retry_pending_once(redis) -> int:
    """Re-drive pending settlements orphaned by a restart/sleep.

    After Render wakes from sleep, settlement:{item} hashes may say
    pending with no task running. Re-schedule those from their
    recorded snapshot fields (winner/amount/show), skipping items
    already in flight or locked. Runs on a slower cadence than the
    expiry dispatcher to respect Upstash command limits.
    """
    from app.tasks import _item_lock_key

    dispatched = 0
    try:
        keys = await redis.keys("settlement:*")
    except Exception:
        logger.exception("Pending-settlement scan failed")
        return 0
    for raw_key in keys or []:
        key = raw_key.decode() if isinstance(raw_key, bytes) else str(raw_key)
        try:
            state = await redis.hgetall(key)
        except Exception:
            continue
        if not state:
            continue
        state = {
            (k.decode() if isinstance(k, bytes) else k): (
                v.decode() if isinstance(v, bytes) else v
            )
            for k, v in state.items()
        }
        if state.get("status") != "pending":
            continue
        item_id = state.get("item_id") or key.split(":", 1)[-1]
        track_key = f"item:{item_id}"
        if track_key in _inflight and not _inflight[track_key].done():
            continue
        if await redis.exists(_item_lock_key(str(item_id))):
            continue
        # Only re-drive stale pending (not one just recorded whose
        # task is about to start).
        try:
            updated = int(state.get("updated_at_ms") or 0)
        except (TypeError, ValueError):
            updated = 0
        if updated and int(time.time() * 1000) - updated < 30_000:
            continue
        snapshot = {
            "show_id": state.get("show_id"),
            "item_id": str(item_id),
            "winner_id": state.get("winner_id") or None,
            "amount_cents": int(state["amount_cents"])
            if state.get("amount_cents")
            else None,
            "pinned_item": None,
            "pinned_item_image_url": None,
            "end_time_ms": None,
        }
        if not snapshot["winner_id"]:
            continue
        _track(
            track_key,
            _settle_with_retries(
                str(snapshot["show_id"] or item_id), snapshot, redis=redis
            ),
        )
        dispatched += 1
    return dispatched


async def run_dispatcher(redis, *, interval: float = 1.0) -> None:
    """Dispatcher loop for the FastAPI lifespan (free mode only)."""
    logger.info("Free single-service settlement dispatcher started")
    tick = 0
    try:
        while True:
            try:
                await dispatch_once(redis)
                tick += 1
                if tick % 60 == 0:
                    await _retry_pending_once(redis)
            except asyncio.CancelledError:
                raise
            except Exception:
                # A Redis/Upstash hiccup must never crash the API.
                logger.exception("Settlement dispatcher pass failed")
            await asyncio.sleep(interval)
    except asyncio.CancelledError:
        logger.info("Free single-service settlement dispatcher stopped")
        raise

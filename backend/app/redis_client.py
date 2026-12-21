"""Redis client factory: real Redis, in-process memory, or auto.

REDIS_MODE:
- ``memory``: in-process MemoryRedis singleton. Single instance
  only; no Upstash commands at all. Recommended for the free
  single-service prototype / APK demo.
- ``redis``: REDIS_URL via redis.asyncio (local dev, Celery mode).
- ``auto`` (default when unset is ``redis`` for local parity; set
  ``auto`` on hosted): try real Redis at startup, fall back to
  memory if ping fails (e.g. Upstash quota exhausted). Note auto
  cannot migrate live state mid-flight if quota dies later; memory
  mode is the deterministic choice for publish/demo.
"""

import logging
import os

from app.memory_redis import MemoryRedis

logger = logging.getLogger(__name__)

_memory_singleton: MemoryRedis | None = None
_active_mode = "redis"
_active_status = "unknown"


def redis_mode_setting() -> str:
    mode = os.getenv("REDIS_MODE", "redis").strip().lower()
    return mode if mode in ("memory", "redis", "auto") else "redis"


def memory_redis() -> MemoryRedis:
    global _memory_singleton
    if _memory_singleton is None:
        _memory_singleton = MemoryRedis()
    return _memory_singleton


def redis_diagnostics() -> dict:
    return {"redis_mode": _active_mode, "redis_status": _active_status}


def _set_active(mode: str, status: str):
    global _active_mode, _active_status
    _active_mode, _active_status = mode, status


def create_async_redis():
    """Client without connectivity check (helpers borrowing state)."""
    if redis_mode_setting() == "memory":
        _set_active("memory", "ok")
        return memory_redis()
    from redis.asyncio import Redis as AsyncRedis

    return AsyncRedis.from_url(
        os.getenv("REDIS_URL", "redis://localhost:6379/0"),
        decode_responses=True,
    )


async def create_verified_redis():
    """Startup client: ping real Redis, auto-fallback to memory."""
    setting = redis_mode_setting()
    if setting == "memory":
        client = memory_redis()
        await client.ping()
        _set_active("memory", "ok")
        logger.info("REDIS_MODE=memory: in-process realtime state")
        return client, None
    from redis.asyncio import ConnectionPool, Redis

    pool = ConnectionPool.from_url(
        os.getenv("REDIS_URL", "redis://localhost:6379/0"),
        decode_responses=True,
        max_connections=500,
    )
    client = Redis(connection_pool=pool)
    try:
        await client.ping()
    except Exception:
        if setting != "auto":
            raise
        logger.exception(
            "Redis ping failed (quota/down); REDIS_MODE=auto "
            "falling back to in-process memory realtime"
        )
        await client.aclose()
        await pool.aclose()
        fallback = memory_redis()
        _set_active("memory", "fallback")
        return fallback, None
    _set_active("redis", "ok")
    return client, pool

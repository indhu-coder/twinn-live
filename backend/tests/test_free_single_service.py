"""Free single-service mode + Neon URL normalization."""

import asyncio

import pytest

from app import free_mode
from app.config import normalize_database_url


# --- DATABASE_URL normalization -------------------------------------


def test_neon_plain_postgresql_url_becomes_asyncpg_with_ssl():
    url, args = normalize_database_url(
        "postgresql://user:pass@ep-x.aws.neon.tech/db"
        "?sslmode=require&channel_binding=require"
    )
    assert url == "postgresql+asyncpg://user:pass@ep-x.aws.neon.tech/db"
    assert args == {"ssl": "require"}


def test_legacy_postgres_scheme_and_other_params_preserved():
    url, args = normalize_database_url(
        "postgres://u:p@host:5432/db?sslmode=prefer&application_name=twinn"
    )
    assert url.startswith("postgresql+asyncpg://u:p@host:5432/db?")
    assert "application_name=twinn" in url
    assert "sslmode" not in url
    assert args == {"ssl": "prefer"}


def test_mysql_and_async_urls_unchanged():
    mysql = "mysql+asyncmy://root:pw@localhost:3306/db?allow_public_key_retrieval=true"
    assert normalize_database_url(mysql) == (mysql, {})
    asyncpg = "postgresql+asyncpg://u:p@host/db"
    assert normalize_database_url(asyncpg) == (asyncpg, {})


# --- Enqueue routing -------------------------------------------------


def test_enqueue_uses_celery_when_free_mode_off(monkeypatch):
    monkeypatch.setattr(free_mode, "FREE_SINGLE_SERVICE", False)
    sent = {}

    class FakeResult:
        id = "task-123"

    class FakeCelery:
        def send_task(self, name, args=None):
            sent["name"] = name
            sent["args"] = args
            return FakeResult()

    import app.celery_app as celery_module

    monkeypatch.setattr(celery_module, "celery_app", FakeCelery())
    snapshot = {"item_id": "i1", "winner_id": "w1", "amount_cents": 100}
    assert free_mode.enqueue_settlement("show-1", snapshot) == "task-123"
    assert sent == {
        "name": "app.tasks.settle_auction",
        "args": ["show-1", snapshot],
    }


@pytest.mark.asyncio
async def test_enqueue_schedules_in_process_when_free_mode_on(monkeypatch):
    monkeypatch.setattr(free_mode, "FREE_SINGLE_SERVICE", True)
    calls = []

    async def fake_settle(auction_id, snapshot=None, redis=None):
        calls.append((auction_id, snapshot))
        return "settled"

    monkeypatch.setattr(free_mode, "_settle_with_retries", fake_settle)
    snapshot = {"item_id": "item-9", "winner_id": "w", "amount_cents": 500}
    task_id = free_mode.enqueue_settlement("show-9", snapshot)
    assert task_id.startswith("in-process:item:item-9")
    await asyncio.sleep(0.05)
    assert calls == [("show-9", snapshot)]


@pytest.mark.asyncio
async def test_schedule_settlement_dedupes_inflight(monkeypatch):
    monkeypatch.setattr(free_mode, "FREE_SINGLE_SERVICE", True)
    started = asyncio.Event()
    release = asyncio.Event()
    calls = 0

    async def slow_settle(auction_id, snapshot=None, redis=None):
        nonlocal calls
        calls += 1
        started.set()
        await release.wait()
        return "settled"

    monkeypatch.setattr(free_mode, "_settle_with_retries", slow_settle)
    snapshot = {"item_id": "item-dup", "winner_id": "w", "amount_cents": 1}
    first = free_mode.schedule_settlement("show-dup", snapshot)
    await started.wait()
    second = free_mode.schedule_settlement("show-dup", snapshot)
    assert second == "in-process:item:item-dup"
    assert first.startswith("in-process:item:item-dup")
    release.set()
    await asyncio.sleep(0.05)
    assert calls == 1


# --- Dispatcher ------------------------------------------------------


class FakeRedis:
    def __init__(self, expired, pinned=None, locked=False):
        self._expired = expired
        self._pinned = pinned
        self._locked = locked

    async def time(self):
        return (1_700_000_000, 0)

    async def zrangebyscore(self, key, min_score, max_score, start=0, num=100):
        assert key == "auction:expirations"
        return list(self._expired)

    async def hget(self, key, field):
        return self._pinned

    async def exists(self, key):
        return 1 if self._locked else 0


@pytest.mark.asyncio
async def test_dispatch_once_settles_expired_auctions(monkeypatch):
    calls = []

    async def fake_settle(auction_id, snapshot=None, redis=None):
        calls.append(auction_id)
        return "settled"

    monkeypatch.setattr(free_mode, "_settle_with_retries", fake_settle)
    redis = FakeRedis(["show-a", "show-b"])
    assert await free_mode.dispatch_once(redis) == 2
    await asyncio.sleep(0.05)
    assert sorted(calls) == ["show-a", "show-b"]


@pytest.mark.asyncio
async def test_dispatch_once_skips_locked_auction(monkeypatch):
    calls = []

    async def fake_settle(auction_id, snapshot=None, redis=None):
        calls.append(auction_id)
        return "settled"

    monkeypatch.setattr(free_mode, "_settle_with_retries", fake_settle)
    redis = FakeRedis(["show-locked"], pinned="item-1", locked=True)
    assert await free_mode.dispatch_once(redis) == 0
    await asyncio.sleep(0.02)
    assert calls == []


@pytest.mark.asyncio
async def test_settle_with_retries_retries_with_snapshot(monkeypatch):
    from app.tasks import SettlementRetry

    attempts = []
    snapshot = {"item_id": "i", "winner_id": "w", "amount_cents": 100}

    async def flaky(auction_id, snapshot=None, redis=None):
        attempts.append(snapshot)
        if len(attempts) < 3:
            raise SettlementRetry(snapshot, RuntimeError("boom"))
        return "settled"

    import app.tasks as tasks_module

    monkeypatch.setattr(tasks_module, "_settle_auction", flaky)
    monkeypatch.setattr(free_mode.asyncio, "sleep", _no_sleep)
    result = await free_mode._settle_with_retries("show-1", snapshot)
    assert result == "settled"
    assert attempts == [snapshot, snapshot, snapshot]


async def _no_sleep(_seconds):
    return None

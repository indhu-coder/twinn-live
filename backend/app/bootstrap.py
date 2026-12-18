"""Startup admin lockdown + env-gated migration/demo seed.

Why this exists: the hosted database (Neon) used to be migrated and
seeded from the developer's own machine, which depends on that
machine's network reaching Neon. With ``AUTO_MIGRATE=true`` the
container migrates itself before serving; with
``AUTO_SEED_DEMO=true`` it also refreshes the demo show. Both are
off by default, so local development is unchanged.

The admin sync is NOT env-gated: it runs on every container start,
independent of ``AUTO_SEED_DEMO``, so turning demo seeding off can
never leave a stale known-password admin on the public backend.
``admin@twinn.live`` takes its password only from
``ADMIN_PASSWORD``; without a usable one the account is locked
(deactivated, admin flag removed, password randomized) or not
created — see ``app.demo_reset.sync_admin_account``. Locally, set
``ADMIN_PASSWORD`` in ``backend/.env`` and restart to use admin.

The entrypoint (``scripts/entrypoint.py``) runs :func:`run_bootstrap`
and then execs uvicorn, so the free single-service settlement
dispatcher only starts (in the FastAPI lifespan) after migration
and seeding have finished.

Failure policy: a failed migration/seed does NOT crash-loop the
container. Uvicorn still starts and ``/health`` reports
``status: error`` with the migrate/seed state (HTTP 503), so the
host healthcheck fails visibly and the deploy logs name the cause,
instead of the API silently serving 500s on every data route.

WARNING: ``AUTO_SEED_DEMO=true`` resets the demo show (items back
to DRAFT, demo orders/bids cleared) on *every* container start.
Turn it off after the first successful hosted seed.
"""

import asyncio
import json
import logging
import os
import subprocess
import sys
import time
from pathlib import Path

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
STATE_FILE_ENV = "BOOTSTRAP_STATE_FILE"
DEFAULT_STATE_FILE = "/tmp/shopon-bootstrap-state.json"
TRUE_VALUES = ("1", "true", "yes", "on")


def env_flag(name: str, environ=None) -> bool:
    env = os.environ if environ is None else environ
    return env.get(name, "").strip().lower() in TRUE_VALUES


def auto_migrate_enabled(environ=None) -> bool:
    return env_flag("AUTO_MIGRATE", environ)


def auto_seed_enabled(environ=None) -> bool:
    return env_flag("AUTO_SEED_DEMO", environ)


def state_file_path(environ=None) -> Path:
    env = os.environ if environ is None else environ
    return Path(env.get(STATE_FILE_ENV, DEFAULT_STATE_FILE))


def _run_alembic_upgrade() -> None:
    """Run ``alembic upgrade head`` as a subprocess.

    A subprocess (not the Alembic API) because alembic/env.py drives
    its own asyncio.run(); isolating it also keeps migration imports
    out of the serving process. Idempotent: already at head is a
    no-op. Retried because a scale-to-zero Neon endpoint can reset
    the first connection while it wakes.
    """
    attempts = 3
    for attempt in range(1, attempts + 1):
        logger.info("AUTO_MIGRATE: alembic upgrade head (attempt %d/%d)", attempt, attempts)
        result = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=str(BACKEND_DIR),
        )
        if result.returncode == 0:
            logger.info("AUTO_MIGRATE: database at head")
            return
        if attempt < attempts:
            delay = 2 ** attempt
            logger.warning(
                "AUTO_MIGRATE: alembic exited %d; retrying in %ds",
                result.returncode,
                delay,
            )
            time.sleep(delay)
    raise RuntimeError(f"alembic upgrade head failed after {attempts} attempts")


async def _seed_demo() -> dict:
    # Import here so flag-off startup never touches DB/Redis modules
    # beyond what the app itself imports. reset_demo_show is the
    # same idempotent refresh scripts.seed_demo runs, minus printing
    # the demo password into hosted logs.
    from redis.asyncio import Redis as AsyncRedis

    from app.db import AsyncSessionLocal, engine
    from app.demo_reset import reset_demo_show

    redis_url = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    redis = AsyncRedis.from_url(redis_url, decode_responses=True)
    try:
        async with AsyncSessionLocal() as session:
            summary = await reset_demo_show(session, redis)
    finally:
        await redis.aclose()
        await engine.dispose()
    return summary


async def _sync_admin(environ=None) -> str:
    """Sync/lock the admin account; return its status string.

    Importing app.db loads backend/.env (via app.config) before
    ADMIN_PASSWORD is read, so the local .env path works exactly
    like the hosted Railway variable. The password value itself
    is never logged or returned.
    """
    from app.db import AsyncSessionLocal, engine
    from app.demo_reset import sync_admin_account

    try:
        async with AsyncSessionLocal() as session:
            async with session.begin():
                _admin, status = await sync_admin_account(session, environ)
    finally:
        await engine.dispose()
    return status


def run_bootstrap(
    environ=None, migrate_fn=None, seed_fn=None, admin_fn=None
) -> dict:
    """Run bootstrap steps; return (and persist) the state.

    Migrate/seed state values: ``disabled`` | ``ok`` | ``error`` |
    ``skipped`` (seed skipped because migration failed).
    ``admin_sync``: ``active`` | ``locked`` | ``absent`` |
    ``error`` | ``skipped`` (migration failed). The admin sync
    always runs — even with AUTO_MIGRATE/AUTO_SEED_DEMO off — so
    a hosted deploy can never keep a stale known-password admin;
    a successful demo seed already synced it, so it is not
    repeated then. Failures never crash-loop: they are recorded
    for /health like migrate/seed failures.
    """
    migrate = auto_migrate_enabled(environ)
    seed = auto_seed_enabled(environ)
    state = {
        "auto_migrate": migrate,
        "auto_seed_demo": seed,
        "migrate": "disabled",
        "seed": "disabled",
        "admin_sync": "not_run",
        "error": None,
    }
    if not migrate and not seed:
        logger.info(
            "AUTO_MIGRATE/AUTO_SEED_DEMO off: admin sync only"
        )

    if migrate:
        try:
            (migrate_fn or _run_alembic_upgrade)()
            state["migrate"] = "ok"
        except Exception as exc:  # noqa: BLE001 - reported via /health
            state["migrate"] = "error"
            state["error"] = f"migrate: {exc}"
            logger.exception("AUTO_MIGRATE failed; /health will report error")
    elif seed:
        logger.warning(
            "AUTO_SEED_DEMO on without AUTO_MIGRATE: seeding assumes "
            "the database is already migrated"
        )

    if seed:
        if state["migrate"] == "error":
            state["seed"] = "skipped"
            logger.error("AUTO_SEED_DEMO skipped: migration failed")
        else:
            try:
                summary = (seed_fn or (lambda: asyncio.run(_seed_demo())))()
                state["seed"] = "ok"
                # Seeding already synced the admin account.
                state["admin_sync"] = summary.get("admin_status", "ok")
                logger.info(
                    "AUTO_SEED_DEMO: demo refreshed (item_count=%s, redis_cleared=%s)",
                    summary.get("items_reset"),
                    summary.get("redis_cleared"),
                )
                logger.warning(
                    "AUTO_SEED_DEMO resets the demo show on every start; "
                    "set AUTO_SEED_DEMO=false after first success"
                )
            except Exception as exc:  # noqa: BLE001 - reported via /health
                state["seed"] = "error"
                state["error"] = f"seed: {exc}"
                logger.exception("AUTO_SEED_DEMO failed; /health will report error")

    if state["admin_sync"] == "not_run":
        if state["migrate"] == "error":
            state["admin_sync"] = "skipped"
            logger.error("Admin sync skipped: migration failed")
        else:
            # Runs even if seeding is off or failed: locking down
            # the admin must not depend on the demo seed.
            try:
                status = (
                    admin_fn
                    or (lambda: asyncio.run(_sync_admin(environ)))
                )()
                state["admin_sync"] = status
                logger.info("Admin sync: %s", status)
            except Exception:  # noqa: BLE001 - reported via /health
                state["admin_sync"] = "error"
                if not state["error"]:
                    # Generic on purpose: /health is public, the
                    # exception detail stays in the deploy logs.
                    state["error"] = "admin_sync failed (see deploy logs)"
                logger.exception(
                    "Admin sync failed; /health will report error"
                )

    _write_state(state, environ)
    return state


def _write_state(state: dict, environ=None) -> None:
    try:
        path = state_file_path(environ)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(state), encoding="utf-8")
    except OSError:
        logger.exception("Could not write bootstrap state file")


def read_state(environ=None) -> dict:
    """Bootstrap state for /health, derived from flags + state file."""
    migrate = auto_migrate_enabled(environ)
    seed = auto_seed_enabled(environ)
    state = {
        "auto_migrate": migrate,
        "auto_seed_demo": seed,
        "migrate": "disabled" if not migrate else "not_run",
        "seed": "disabled" if not seed else "not_run",
        "admin_sync": "not_run",
        "error": None,
    }
    try:
        saved = json.loads(state_file_path(environ).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return state
    if isinstance(saved, dict):
        for key in ("migrate", "seed", "admin_sync", "error"):
            if key in saved:
                state[key] = saved[key]
    return state

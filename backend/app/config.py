import os
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv


BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")

DEFAULT_DATABASE_URL = (
    "mysql+asyncmy://root:password@localhost:3306/whatnot_db?"
    "allow_public_key_retrieval=true"
)


def _env_flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in ("1", "true", "yes", "on")


# Free single-service prototype mode (Render free + Neon + Upstash):
# no Celery worker/beat exists, so FastAPI runs the settlement
# dispatcher in-process. Off by default; local/Railway deploys keep
# the Celery path exactly as before.
FREE_SINGLE_SERVICE = _env_flag("FREE_SINGLE_SERVICE")

# Hosted bootstrap (see app.bootstrap / scripts.entrypoint): when
# true, the container runs alembic upgrade head and/or refreshes the
# demo show before serving, so hosted setup does not depend on a
# developer machine reaching the hosted database. Off by default.
# AUTO_SEED_DEMO resets the demo on every start — turn it off after
# the first successful hosted seed.
AUTO_MIGRATE = _env_flag("AUTO_MIGRATE")
AUTO_SEED_DEMO = _env_flag("AUTO_SEED_DEMO")


def normalize_database_url(url: str) -> tuple[str, dict]:
    """Return (async SQLAlchemy URL, connect_args) for a dashboard URL.

    Neon/Render dashboards hand out plain ``postgresql://`` (or legacy
    ``postgres://``) URLs with libpq query params (``sslmode=require``,
    ``channel_binding=require``). The async engine needs the asyncpg
    driver, and asyncpg rejects libpq-only params, so: swap the scheme
    to ``postgresql+asyncpg://``, drop ``sslmode``/``channel_binding``
    from the query, and translate an SSL requirement into asyncpg's
    ``ssl`` connect arg. MySQL and already-async URLs pass through
    unchanged (query params preserved).
    """
    if not url:
        return url, {}
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    if scheme not in ("postgres", "postgresql"):
        return url, {}
    params = parse_qsl(parts.query, keep_blank_values=True)
    kept = []
    connect_args: dict = {}
    for key, value in params:
        lowered = key.lower()
        if lowered == "sslmode":
            if value.strip().lower() in ("require", "verify-ca", "verify-full"):
                connect_args["ssl"] = "require"
            elif value.strip().lower() in ("prefer", "allow"):
                connect_args["ssl"] = "prefer"
            continue
        if lowered == "channel_binding":
            # libpq-only; asyncpg does not accept it.
            continue
        kept.append((key, value))
    normalized = urlunsplit(
        (
            "postgresql+asyncpg",
            parts.netloc,
            parts.path,
            urlencode(kept),
            parts.fragment,
        )
    )
    return normalized, connect_args


DATABASE_URL, DATABASE_CONNECT_ARGS = normalize_database_url(
    os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL)
)

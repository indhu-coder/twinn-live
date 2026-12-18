"""Container entrypoint: optional migrate/seed, then uvicorn.

Used as the start command by railway.json, Dockerfile.railway,
backend/Dockerfile and the Procfile web process. The admin sync
(ADMIN_PASSWORD lockdown, see app.bootstrap) always runs first;
AUTO_MIGRATE/AUTO_SEED_DEMO additionally gate migration and demo
seeding. Bootstrap failures are recorded for /health (see
app.bootstrap) rather than crash-looping the container.
"""

import logging
import os
import sys

from app.bootstrap import run_bootstrap

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("entrypoint")


def uvicorn_argv(environ=None) -> list[str]:
    env = os.environ if environ is None else environ
    port = env.get("PORT", "8000").strip() or "8000"
    if not port.isdigit():
        logger.warning("PORT=%r is not numeric; falling back to 8000", port)
        port = "8000"
    return [
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "0.0.0.0",
        "--port",
        port,
    ]


def main() -> None:
    state = run_bootstrap()
    if state["error"]:
        logger.error(
            "Bootstrap incomplete (%s); starting uvicorn so /health "
            "reports the failure",
            state["error"],
        )
    argv = uvicorn_argv()
    logger.info("Starting: %s", " ".join(argv[2:]))
    os.execv(argv[0], argv)


if __name__ == "__main__":
    main()

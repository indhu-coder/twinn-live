"""AUTO_MIGRATE / AUTO_SEED_DEMO hosted bootstrap (app.bootstrap)."""

import json

import pytest
from fastapi.testclient import TestClient

from app import bootstrap
from app.main import app


def _env(tmp_path, **extra):
    env = {"BOOTSTRAP_STATE_FILE": str(tmp_path / "state.json")}
    env.update(extra)
    return env


@pytest.mark.parametrize(
    "value,expected",
    [
        ("true", True),
        ("True", True),
        ("1", True),
        ("yes", True),
        ("on", True),
        (" true ", True),
        ("false", False),
        ("0", False),
        ("", False),
        ("anything", False),
    ],
)
def test_env_flag_parsing(value, expected):
    assert bootstrap.env_flag("AUTO_MIGRATE", {"AUTO_MIGRATE": value}) is expected
    assert bootstrap.auto_migrate_enabled({}) is False
    assert bootstrap.auto_seed_enabled({}) is False


def test_flags_off_still_runs_admin_sync(tmp_path):
    # Admin lockdown is not env-gated: even with AUTO_SEED_DEMO off
    # (the post-first-seed hosted state) every start re-syncs the
    # admin from ADMIN_PASSWORD, or locks it without one.
    calls = []
    state = bootstrap.run_bootstrap(
        _env(tmp_path),
        migrate_fn=lambda: calls.append("migrate"),
        seed_fn=lambda: calls.append("seed"),
        admin_fn=lambda: calls.append("admin") or "locked",
    )
    assert calls == ["admin"]
    assert state["migrate"] == "disabled"
    assert state["seed"] == "disabled"
    assert state["admin_sync"] == "locked"
    assert state["error"] is None
    assert bootstrap.read_state(_env(tmp_path))["admin_sync"] == "locked"


def test_admin_sync_failure_records_error_without_crashing(tmp_path):
    def boom():
        raise RuntimeError("database unreachable")

    state = bootstrap.run_bootstrap(_env(tmp_path), admin_fn=boom)
    assert state["admin_sync"] == "error"
    assert "admin_sync" in state["error"]
    # /health is public: exception detail stays in the logs.
    assert "database unreachable" not in state["error"]


def test_migrate_then_seed_order_and_state_file(tmp_path):
    calls = []
    env = _env(tmp_path, AUTO_MIGRATE="true", AUTO_SEED_DEMO="true")
    state = bootstrap.run_bootstrap(
        env,
        migrate_fn=lambda: calls.append("migrate"),
        seed_fn=lambda: calls.append("seed")
        or {"items_reset": 10, "redis_cleared": True,
            "admin_status": "active"},
        # Seeding already synced the admin; not run twice.
        admin_fn=lambda: calls.append("admin") or "locked",
    )
    assert calls == ["migrate", "seed"]
    assert state["migrate"] == "ok"
    assert state["seed"] == "ok"
    assert state["admin_sync"] == "active"
    saved = json.loads((tmp_path / "state.json").read_text())
    assert saved["migrate"] == "ok" and saved["seed"] == "ok"
    assert bootstrap.read_state(env)["seed"] == "ok"


def test_migrate_failure_skips_seed_and_records_error(tmp_path):
    calls = []

    def boom():
        raise RuntimeError("alembic upgrade head failed after 3 attempts")

    state = bootstrap.run_bootstrap(
        _env(tmp_path, AUTO_MIGRATE="true", AUTO_SEED_DEMO="true"),
        migrate_fn=boom,
        seed_fn=lambda: calls.append("seed"),
        admin_fn=lambda: calls.append("admin"),
    )
    assert calls == []
    assert state["migrate"] == "error"
    assert state["seed"] == "skipped"
    assert state["admin_sync"] == "skipped"
    assert "migrate:" in state["error"]


def test_seed_failure_records_error(tmp_path):
    def boom():
        raise RuntimeError("redis down")

    calls = []
    state = bootstrap.run_bootstrap(
        _env(tmp_path, AUTO_MIGRATE="true", AUTO_SEED_DEMO="true"),
        migrate_fn=lambda: None,
        seed_fn=boom,
        admin_fn=lambda: calls.append("admin") or "active",
    )
    assert state["migrate"] == "ok"
    assert state["seed"] == "error"
    assert "seed:" in state["error"]
    # A failed demo seed must not skip the admin lockdown.
    assert calls == ["admin"]
    assert state["admin_sync"] == "active"


def test_read_state_not_run_when_enabled_without_state_file(tmp_path):
    state = bootstrap.read_state(_env(tmp_path, AUTO_MIGRATE="true"))
    assert state["migrate"] == "not_run"
    assert state["seed"] == "disabled"


def test_entrypoint_argv_port(monkeypatch):
    from scripts.entrypoint import uvicorn_argv

    assert uvicorn_argv({})[-1] == "8000"
    assert uvicorn_argv({"PORT": "8080"})[-1] == "8080"
    assert uvicorn_argv({"PORT": "bogus"})[-1] == "8000"
    assert uvicorn_argv({"PORT": "8080"})[2:4] == ["uvicorn", "app.main:app"]


def test_health_reports_bootstrap_state(tmp_path, monkeypatch):
    state_file = tmp_path / "state.json"
    monkeypatch.setenv("BOOTSTRAP_STATE_FILE", str(state_file))
    monkeypatch.delenv("AUTO_MIGRATE", raising=False)
    monkeypatch.delenv("AUTO_SEED_DEMO", raising=False)
    client = TestClient(app, raise_server_exceptions=False)

    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["migrate"] == "disabled"
    assert body["seed"] == "disabled"
    assert body["admin_sync"] == "not_run"

    monkeypatch.setenv("AUTO_MIGRATE", "true")
    monkeypatch.setenv("AUTO_SEED_DEMO", "true")
    state_file.write_text(
        json.dumps(
            {"migrate": "error", "seed": "skipped",
             "admin_sync": "skipped", "error": "migrate: boom"}
        )
    )
    response = client.get("/health")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "error"
    assert body["migrate"] == "error"
    assert body["seed"] == "skipped"
    assert body["admin_sync"] == "skipped"
    assert "boom" in body["bootstrap_error"]

    # Admin-sync failure alone also fails health (locked-down state
    # unknown), while locked/absent is a healthy, intentional state.
    state_file.write_text(
        json.dumps(
            {"migrate": "ok", "seed": "disabled",
             "admin_sync": "error",
             "error": "admin_sync failed (see deploy logs)"}
        )
    )
    response = client.get("/health")
    assert response.status_code == 503
    assert response.json()["admin_sync"] == "error"

    state_file.write_text(
        json.dumps(
            {"migrate": "ok", "seed": "disabled",
             "admin_sync": "locked", "error": None}
        )
    )
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["admin_sync"] == "locked"


def test_health_livekit_diagnostics_no_secrets(monkeypatch):
    from app.livekit import livekit_diagnostics
    monkeypatch.setenv("LIVEKIT_URL", "ws://localhost:7880")
    monkeypatch.setenv("LIVEKIT_API_KEY", "k")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "s")
    d = livekit_diagnostics()
    assert d == {
        "livekit_configured": True,
        "livekit_host": "localhost",
        "livekit_config_valid": True,
        "livekit_config_error": None,
    }
    monkeypatch.setenv("LIVEKIT_URL", "wss://shopon-abc.livekit.cloud")
    assert livekit_diagnostics()["livekit_host"] == "cloud"
    monkeypatch.delenv("LIVEKIT_URL")
    d = livekit_diagnostics()
    assert d == {
        "livekit_configured": False,
        "livekit_host": "missing",
        "livekit_config_valid": False,
        "livekit_config_error": "missing",
    }

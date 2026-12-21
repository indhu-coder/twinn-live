"""Redis recreate loses payment flag; ensure_payment_verified re-arms."""
import uuid
import pytest
from app import payment_verified as pv
from app.memory_redis import MemoryRedis
from app.models import User


class FakeSession:
    def __init__(self, user, method):
        self.user, self.method, self.added = user, method, []
    async def __aenter__(self): return self
    async def __aexit__(self, *a): return False
    async def get(self, model, uid): return self.user
    async def scalar(self, stmt): return self.method
    def add(self, obj): self.added.append(obj)
    async def commit(self): pass


@pytest.mark.asyncio
async def test_rearm_flag_from_db_after_redis_recreate(monkeypatch):
    uid = uuid.uuid4()
    user = User(id=uid, email="b@x.in", display_name="Buyer", is_active=True)
    monkeypatch.setattr(pv, "AsyncSessionLocal",
                        lambda: FakeSession(user, object()))
    redis = MemoryRedis()  # fresh DB: flag gone
    assert await redis.get(f"buyer:payment-verified:{uid}") is None
    assert await pv.ensure_payment_verified(uid, redis) is True
    assert await redis.get(f"buyer:payment-verified:{uid}") == "1"


@pytest.mark.asyncio
async def test_demo_mode_no_payment_verification_at_all(monkeypatch):
    """Demo: no flag, no method, no DB check — bidding just works."""
    uid = uuid.uuid4()
    monkeypatch.setenv("PAYMENTS_DEMO_MODE", "true")
    redis = MemoryRedis()
    assert await pv.ensure_payment_verified(uid, redis) is True
    assert await redis.get(f"buyer:payment-verified:{uid}") is None


@pytest.mark.asyncio
async def test_no_method_no_demo_stays_blocked(monkeypatch):
    uid = uuid.uuid4()
    user = User(id=uid, email="b@x.in", display_name="Buyer", is_active=True)
    monkeypatch.setattr(pv, "AsyncSessionLocal",
                        lambda: FakeSession(user, None))
    monkeypatch.delenv("PAYMENTS_DEMO_MODE", raising=False)
    assert await pv.ensure_payment_verified(uid, MemoryRedis()) is False

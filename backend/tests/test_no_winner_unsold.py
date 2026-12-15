"""Regression test: an auction that expires with no bids must not leave
its item ACTIVE, or start-next blocks every later pin forever."""

import uuid
from contextlib import asynccontextmanager

import pytest

from app.models import AuctionItemStatus
from app.tasks import _settle_auction


class FakeRedis:
    def __init__(self, pinned_item_id):
        self.pinned_item_id = pinned_item_id
        self.events = []

    def register_script(self, script_text):
        async def _run(keys=None, args=None):
            return [0, "", "50000"]  # expired, no winner

        return _run

    async def zrem(self, key, member):
        self.events.append(f"zrem:{member}")
        return 1

    async def hget(self, key, field):
        return self.pinned_item_id if field == "pinned_item_id" else None

    async def aclose(self):
        return None


class FakeItem:
    def __init__(self):
        self.status = AuctionItemStatus.ACTIVE


def _session_factory(item):
    class FakeSession:
        @asynccontextmanager
        async def begin(self):
            yield

        async def get(self, model, item_uuid):
            return item

    @asynccontextmanager
    async def factory():
        yield FakeSession()

    return factory


@pytest.mark.asyncio
async def test_no_winner_expiry_marks_item_unsold():
    show_id = str(uuid.uuid4())
    item = FakeItem()
    redis = FakeRedis(pinned_item_id=str(uuid.uuid4()))

    result = await _settle_auction(
        show_id, redis=redis, session_factory=_session_factory(item)
    )

    assert result == "no_winner"
    assert item.status == AuctionItemStatus.UNSOLD
    assert f"zrem:{show_id}" in redis.events

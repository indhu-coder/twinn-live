"""Viewer count / giveaway entries come from the real Redis presence
set; unknown presence is None, never an invented number."""

import uuid
from types import SimpleNamespace

import pytest

from app.models import AuctionItem, AuctionItemStatus, Show, ShowStatus
from app.shows import _show_summary, _viewer_count


class FakeRedis:
    def __init__(self, members):
        self.members = members

    async def scard(self, key):
        assert key.startswith("show:") and key.endswith(":presence")
        return len(self.members)


class BrokenRedis:
    async def scard(self, key):
        raise ConnectionError("redis down")


def _request(redis):
    return SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(redis=redis))
    )


def _live_show():
    show = Show(
        id=uuid.uuid4(),
        seller_id=uuid.uuid4(),
        title="Friday Drop",
        status=ShowStatus.LIVE,
        currency="INR",
    )
    item = AuctionItem(
        id=uuid.uuid4(),
        show_id=show.id,
        title="Card #1",
        starting_price=500,
        min_increment=50,
        status=AuctionItemStatus.ACTIVE,
        queue_position=0,
    )
    show.items = [item]
    show.seller = None
    return show


@pytest.mark.asyncio
async def test_viewer_count_reads_presence_set():
    show_id = uuid.uuid4()
    count = await _viewer_count(_request(FakeRedis({"a", "b", "c"})), show_id)
    assert count == 3


@pytest.mark.asyncio
async def test_viewer_count_unknown_is_none_not_zero():
    assert await _viewer_count(_request(BrokenRedis()), uuid.uuid4()) is None
    assert await _viewer_count(None, uuid.uuid4()) is None


def test_summary_carries_real_viewer_count_only_while_live():
    show = _live_show()
    summary = _show_summary(show, None, viewer_count=7)
    assert summary["is_live"] is True
    assert summary["viewer_count"] == 7
    assert summary["seller_name"] == "ShopOn seller"

    show.status = ShowStatus.SCHEDULED
    summary = _show_summary(show, None, viewer_count=7)
    assert summary["viewer_count"] is None


def test_ended_show_never_live_for_seller_or_buyer():
    show = _live_show()
    show.status = ShowStatus.ENDED
    summary = _show_summary(
        show,
        {"status": "LIVE", "pinned_item_id": str(show.items[0].id)},
        viewer_count=5,
    )
    assert summary["is_live"] is False
    assert summary["live_item"] is None
    assert summary["viewer_count"] is None
    assert summary["status"] == "ended"

"""Fixed bid timer: placing a bid never extends the countdown.

The behavioral proof (bid in the final seconds leaves end_time_ms and the
expiration score unchanged, late bid rejected) lives in
test_auction_concurrency.py, which needs a real Redis. These source-level
checks run everywhere and guard against the anti-snipe extension creeping
back into place_bid.lua: previously `remaining_ms < 10000` added 10s, so a
bid at 3s remaining jumped the countdown to 13s.
"""

from pathlib import Path

LUA_PATH = (
    Path(__file__).resolve().parents[1] / "app" / "auction" / "place_bid.lua"
)


def _lua() -> str:
    return LUA_PATH.read_text(encoding="utf-8")


def test_place_bid_lua_has_no_timer_extension():
    lua = _lua()
    # No remaining-time branch and no arithmetic on the end time.
    assert "remaining_ms" not in lua
    assert "end_time_ms = end_time_ms +" not in lua
    assert "end_time_ms +" not in lua
    assert "+ 10000" not in lua


def test_place_bid_lua_keeps_original_end_time_and_expiry():
    lua = _lua()
    # End time is read once from the auction hash and written back
    # unchanged; the expiration entry is re-asserted at that same time,
    # and the accepted result reports that original end time.
    assert 'local end_time_ms = tonumber(redis.call("HGET", KEYS[1], "end_time_ms"))' in lua
    assert 'redis.call("HSET", KEYS[1], "end_time_ms", end_time_ms)' in lua
    assert 'redis.call("ZADD", KEYS[2], end_time_ms, ARGV[3])' in lua
    assert "tostring(end_time_ms)" in lua


def test_place_bid_lua_still_rejects_bids_at_or_after_expiry():
    lua = _lua()
    assert "server_now_ms >= end_time_ms" in lua
    assert '"auction_expired"' in lua

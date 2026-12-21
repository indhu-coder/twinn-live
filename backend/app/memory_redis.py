"""In-process Redis-compatible client for single-service prototype mode.

Implements exactly the subset ShopOn uses: strings, hashes, sorted
sets, sets, expiry, key scans, pub/sub, and the three Lua scripts
(place_bid, finalize_auction, release-lock) with identical semantics
under one asyncio lock, so bid/finalize stay atomic like Redis Lua.

State lives in this process only: a restart loses auction timers,
presence and settlement locks (users/orders remain in Postgres), and
multiple replicas would each see different state. That is acceptable
for the free single-service prototype and is why REDIS_MODE=memory
must only run with one instance. It removes the Upstash command
quota from the realtime path entirely.
"""

import asyncio
import fnmatch
import time


def _s(value) -> str:
    return value.decode() if isinstance(value, bytes) else str(value)


class MemoryPubSub:
    def __init__(self, client: "MemoryRedis"):
        self._client = client
        self._queue: asyncio.Queue = asyncio.Queue()
        self._channels: set[str] = set()
        self._closed = False

    async def subscribe(self, *channels):
        for channel in channels:
            channel = _s(channel)
            self._channels.add(channel)
            self._client._subscribers.setdefault(channel, set()).add(self)
            await self._queue.put(
                {"type": "subscribe", "channel": channel, "data": 1}
            )

    async def unsubscribe(self, *channels):
        targets = [_s(c) for c in channels] or list(self._channels)
        for channel in targets:
            self._channels.discard(channel)
            subs = self._client._subscribers.get(channel)
            if subs:
                subs.discard(self)

    async def listen(self):
        while not self._closed:
            message = await self._queue.get()
            if message is None:
                break
            yield message

    async def close(self):
        self._closed = True
        await self.unsubscribe()
        await self._queue.put(None)

    # redis-py compatibility alias
    aclose = close


class _Script:
    def __init__(self, client: "MemoryRedis", script: str):
        self._client = client
        self._script = script

    async def __call__(self, keys=None, args=None):
        return await self._client.eval(self._script, len(keys or []), *(keys or []), *(args or []))


class MemoryRedis:
    """Async Redis subset; values stored as strings like decode_responses."""

    is_memory = True

    def __init__(self):
        # key -> (kind, value, expire_at_epoch_or_None)
        self._data: dict[str, tuple[str, object, float | None]] = {}
        self._lock = asyncio.Lock()
        self._subscribers: dict[str, set[MemoryPubSub]] = {}

    # -- internals ----------------------------------------------------
    def _purge(self, key: str):
        entry = self._data.get(key)
        if entry and entry[2] is not None and entry[2] <= time.time():
            del self._data[key]
            return None
        return entry

    def _entry(self, key: str, kind: str, factory):
        entry = self._purge(key)
        if entry is None:
            entry = (kind, factory(), None)
            self._data[key] = entry
        if entry[0] != kind:
            raise TypeError(f"WRONGTYPE {key} is {entry[0]}, not {kind}")
        return entry[1]

    # -- generic ------------------------------------------------------
    async def ping(self):
        return True

    async def time(self):
        now = time.time()
        seconds = int(now)
        return seconds, int((now - seconds) * 1_000_000)

    async def aclose(self):
        # Shared singleton: closing must not wipe live auction state
        # when a helper that borrowed the client finishes.
        return None

    close = aclose

    async def flushdb(self):
        async with self._lock:
            self._data.clear()
        return True

    async def exists(self, *keys):
        async with self._lock:
            return sum(1 for k in keys if self._purge(_s(k)) is not None)

    async def delete(self, *keys):
        async with self._lock:
            removed = 0
            for key in keys:
                if self._data.pop(_s(key), None) is not None:
                    removed += 1
            return removed

    async def expire(self, key, seconds):
        async with self._lock:
            entry = self._purge(_s(key))
            if entry is None:
                return 0
            self._data[_s(key)] = (entry[0], entry[1], time.time() + float(seconds))
            return 1

    async def keys(self, pattern="*"):
        async with self._lock:
            return [
                k for k in list(self._data)
                if self._purge(k) is not None and fnmatch.fnmatch(k, _s(pattern))
            ]

    # -- strings ------------------------------------------------------
    async def get(self, key):
        async with self._lock:
            entry = self._purge(_s(key))
            return entry[1] if entry and entry[0] == "string" else None

    async def set(self, key, value, nx=False, ex=None, px=None, xx=False):
        async with self._lock:
            key = _s(key)
            exists = self._purge(key) is not None
            if nx and exists:
                return None
            if xx and not exists:
                return None
            expire = None
            if ex is not None:
                expire = time.time() + float(ex)
            elif px is not None:
                expire = time.time() + float(px) / 1000
            self._data[key] = ("string", _s(value), expire)
            return True

    # -- hashes -------------------------------------------------------
    async def hset(self, key, field=None, value=None, mapping=None):
        async with self._lock:
            target = self._entry(_s(key), "hash", dict)
            items = {}
            if mapping:
                items.update(mapping)
            if field is not None:
                items[field] = value
            added = 0
            for f, v in items.items():
                if _s(f) not in target:
                    added += 1
                target[_s(f)] = _s(v)
            return added

    async def hget(self, key, field):
        async with self._lock:
            entry = self._purge(_s(key))
            if not entry or entry[0] != "hash":
                return None
            return entry[1].get(_s(field))

    async def hgetall(self, key):
        async with self._lock:
            entry = self._purge(_s(key))
            if not entry or entry[0] != "hash":
                return {}
            return dict(entry[1])

    # -- sorted sets --------------------------------------------------
    async def zadd(self, key, mapping):
        async with self._lock:
            target = self._entry(_s(key), "zset", dict)
            added = 0
            for member, score in mapping.items():
                if _s(member) not in target:
                    added += 1
                target[_s(member)] = float(score)
            return added

    async def zrem(self, key, *members):
        async with self._lock:
            entry = self._purge(_s(key))
            if not entry or entry[0] != "zset":
                return 0
            removed = 0
            for member in members:
                if entry[1].pop(_s(member), None) is not None:
                    removed += 1
            return removed

    async def zscore(self, key, member):
        async with self._lock:
            entry = self._purge(_s(key))
            if not entry or entry[0] != "zset":
                return None
            return entry[1].get(_s(member))

    async def zrangebyscore(self, key, min_score, max_score, start=0, num=-1, withscores=False):
        def bound(value, default):
            if isinstance(value, str) and value.lower() in ("-inf", "+inf", "inf"):
                return float("-inf") if value.startswith("-") else float("inf")
            return float(value) if value is not None else default

        low, high = bound(min_score, float("-inf")), bound(max_score, float("inf"))
        async with self._lock:
            entry = self._purge(_s(key))
            if not entry or entry[0] != "zset":
                return []
            rows = sorted(
                ((m, s) for m, s in entry[1].items() if low <= s <= high),
                key=lambda row: (row[1], row[0]),
            )
            if start:
                rows = rows[start:]
            if num is not None and num >= 0:
                rows = rows[:num]
            return rows if withscores else [m for m, _ in rows]

    async def zrange(self, key, start, stop, withscores=False):
        rows = await self.zrangebyscore(key, "-inf", "+inf", withscores=True)
        end = None if stop == -1 else stop + 1
        rows = rows[start:end]
        return rows if withscores else [m for m, _ in rows]

    # -- sets ---------------------------------------------------------
    async def sadd(self, key, *members):
        async with self._lock:
            target = self._entry(_s(key), "set", set)
            before = len(target)
            target.update(_s(m) for m in members)
            return len(target) - before

    async def srem(self, key, *members):
        async with self._lock:
            entry = self._purge(_s(key))
            if not entry or entry[0] != "set":
                return 0
            removed = 0
            for member in members:
                if _s(member) in entry[1]:
                    entry[1].discard(_s(member))
                    removed += 1
            return removed

    async def smembers(self, key):
        async with self._lock:
            entry = self._purge(_s(key))
            return set(entry[1]) if entry and entry[0] == "set" else set()

    async def scard(self, key):
        async with self._lock:
            entry = self._purge(_s(key))
            return len(entry[1]) if entry and entry[0] == "set" else 0

    # -- pub/sub ------------------------------------------------------
    def pubsub(self):
        return MemoryPubSub(self)

    async def publish(self, channel, message):
        channel, message = _s(channel), _s(message)
        subs = list(self._subscribers.get(channel, set()))
        for sub in subs:
            await sub._queue.put(
                {"type": "message", "channel": channel, "data": message}
            )
        return len(subs)

    # -- scripts ------------------------------------------------------
    def register_script(self, script):
        return _Script(self, script)

    async def eval(self, script, numkeys, *keys_and_args):
        keys = [_s(k) for k in keys_and_args[:numkeys]]
        args = list(keys_and_args[numkeys:])
        async with self._lock:
            if "seller_cannot_bid" in script:
                return self._place_bid(keys, args)
            if "pinned_item_image_url" in script and "ENDED" in script:
                return self._finalize(keys, args)
            if "DEL" in script and "GET" in script:
                return self._release_lock(keys, args)
            raise ValueError("Unsupported script for MemoryRedis")

    def _hash(self, key):
        entry = self._purge(key)
        return entry[1] if entry and entry[0] == "hash" else {}

    def _place_bid(self, keys, args):
        auction_key, expiration_key, payment_key = keys
        bidder_id, bid_raw, auction_id = _s(args[0]), args[1], _s(args[2])
        state = self._hash(auction_key)
        if state.get("status") != "LIVE":
            return [1, "auction_not_live"]
        now_ms = int(time.time() * 1000)
        try:
            end_time_ms = int(float(state.get("end_time_ms") or 0))
        except ValueError:
            end_time_ms = 0
        if not end_time_ms or now_ms >= end_time_ms:
            return [2, "auction_expired"]
        if state.get("seller_id") == bidder_id:
            return [4, "seller_cannot_bid"]
        # args[3]="0" in demo mode: no payment verification at all.
        require_payment = not (len(args) > 3 and _s(args[3]) == "0")
        payment = self._purge(payment_key)
        if require_payment and (not payment or payment[1] != "1"):
            return [6, "verified_payment_method_required"]
        try:
            current = int(float(state["current_price_cents"]))
            increment = int(float(state["min_increment_cents"]))
            bid = int(float(bid_raw))
        except (KeyError, TypeError, ValueError):
            return [5, "invalid_auction_state"]
        if bid < current + increment:
            return [3, "bid_too_low"]
        # Fixed timer: end_time_ms never moves on a bid.
        state["current_price_cents"] = str(bid)
        state["highest_bidder_id"] = bidder_id
        state["end_time_ms"] = str(end_time_ms)
        zset = self._entry(expiration_key, "zset", dict)
        zset[auction_id] = float(end_time_ms)
        return [
            0, "accepted", str(bid), bidder_id, str(end_time_ms),
            str(now_ms), str(increment), state.get("pinned_item_id") or "",
        ]

    def _finalize(self, keys, args):
        auction_key, expiration_key = keys
        auction_id = _s(args[0])
        state = self._hash(auction_key)
        status = state.get("status")

        def snapshot():
            return [
                0,
                state.get("highest_bidder_id") or "",
                state.get("current_price_cents") or "0",
                state.get("pinned_item_id") or "",
                state.get("pinned_item") or "",
                state.get("pinned_item_image_url") or "",
                state.get("show_id") or "",
                state.get("end_time_ms") or "",
            ]

        if status == "ENDED":
            return snapshot()
        if status != "LIVE":
            return [1, "", "0"]
        now_ms = int(time.time() * 1000)
        try:
            end_time_ms = int(float(state.get("end_time_ms") or 0))
        except ValueError:
            end_time_ms = 0
        if not end_time_ms:
            return [1, "", "0"]
        if now_ms < end_time_ms:
            zset = self._entry(expiration_key, "zset", dict)
            zset[auction_id] = float(end_time_ms)
            return [2, "", str(end_time_ms)]
        state["status"] = "ENDED"
        return snapshot()

    def _release_lock(self, keys, args):
        entry = self._purge(keys[0])
        if entry and entry[0] == "string" and entry[1] == _s(args[0]):
            del self._data[keys[0]]
            return 1
        return 0

"""Per-item settlement state, decoupled from the show-level auction hash.

The Redis auction hash (``auction:{show_id}``) describes only the
currently pinned item: pinning the next item overwrites it. Settlement
of a previous item therefore cannot live there — a seller who moves on
to item 2 while item 1 is still settling would lose item 1's
pending/failed status (and a late settlement write would clobber
item 2's live state).

Each ended item gets its own hash, ``settlement:{item_id}``, carrying
the snapshot captured at auction end (winner, amount) plus the
settlement status. Multiple items of one show can be pending/failed
at once, and GET /api/shows/{id} reads these alongside the DB so
pending/failed is visible per item after the seller has moved on.
"""

import logging
import time

logger = logging.getLogger(__name__)

# Long enough to outlive a show + manual retry window; the DB order is
# the durable record once settlement lands, so this is only a status
# cache for the pending/failed window.
SETTLEMENT_TTL_SECONDS = 30 * 24 * 60 * 60


def settlement_key(item_id) -> str:
    return f"settlement:{item_id}"


def normalize_settlement_status(value) -> str | None:
    """One vocabulary for API/UI: live/pending/sold/unsold/failed."""
    if not value:
        return None
    value = str(value).strip().lower()
    if value in ("permanent_failure", "failed", "failure"):
        return "failed"
    if value in ("live", "pending", "sold", "unsold"):
        return value
    return None


def make_snapshot(
    *,
    show_id,
    item_id,
    winner_id=None,
    amount_cents=None,
    pinned_item=None,
    pinned_item_image_url=None,
    end_time_ms=None,
) -> dict:
    """JSON-serializable settlement snapshot captured at auction end.

    This is what the Celery task carries, so settlement of the old item
    never has to read the (possibly re-pinned) show auction hash.
    """
    return {
        "show_id": str(show_id) if show_id else None,
        "item_id": str(item_id) if item_id else None,
        "winner_id": str(winner_id) if winner_id else None,
        "amount_cents": int(amount_cents) if amount_cents is not None else None,
        "pinned_item": pinned_item or None,
        "pinned_item_image_url": pinned_item_image_url or None,
        "end_time_ms": int(end_time_ms) if end_time_ms else None,
    }


async def record_settlement_state(
    redis,
    item_id,
    status: str,
    *,
    show_id=None,
    winner_id=None,
    winner_name=None,
    amount_cents=None,
) -> None:
    """Best-effort write of one item's settlement status/snapshot."""
    if redis is None or not item_id:
        return
    hset = getattr(redis, "hset", None)
    if hset is None:
        return
    mapping = {
        "status": status,
        "item_id": str(item_id),
        "updated_at_ms": int(time.time() * 1000),
    }
    if show_id:
        mapping["show_id"] = str(show_id)
    if winner_id:
        mapping["winner_id"] = str(winner_id)
    if winner_name:
        mapping["winner_name"] = winner_name
    if amount_cents is not None:
        mapping["amount_cents"] = int(amount_cents)
    try:
        await hset(settlement_key(item_id), mapping=mapping)
        expire = getattr(redis, "expire", None)
        if expire is not None:
            await expire(settlement_key(item_id), SETTLEMENT_TTL_SECONDS)
    except Exception:
        logger.exception(
            "Failed to record settlement state for item %s", item_id
        )


async def read_settlement_states(redis, item_ids) -> dict:
    """{item_id_str: state_dict} for items that have a recorded state."""
    if redis is None:
        return {}
    hgetall = getattr(redis, "hgetall", None)
    if hgetall is None:
        return {}
    states = {}
    for item_id in item_ids:
        try:
            state = await hgetall(settlement_key(item_id))
        except Exception:
            logger.exception(
                "Failed to read settlement state for item %s", item_id
            )
            continue
        if state:
            # Redis may return bytes depending on client configuration.
            states[str(item_id)] = {
                (k.decode() if isinstance(k, bytes) else k): (
                    v.decode() if isinstance(v, bytes) else v
                )
                for k, v in state.items()
            }
    return states


async def clear_settlement_state(redis, item_id) -> None:
    """Drop a stale status when an item is (re-)pinned for auction."""
    if redis is None or not item_id:
        return
    delete = getattr(redis, "delete", None)
    if delete is None:
        return
    try:
        await delete(settlement_key(item_id))
    except Exception:
        logger.exception(
            "Failed to clear settlement state for item %s", item_id
        )

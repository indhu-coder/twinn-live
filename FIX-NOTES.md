# Fixed bid timer — bids no longer restart/extend the countdown

## Problem
Placing a bid near the end made the countdown jump (e.g. bid at 3s
remaining -> timer showed 13s). Cause: anti-snipe logic in
`backend/app/auction/place_bid.lua` added 10 seconds whenever less than
10 seconds remained.

## Fix
Anti-snipe extension removed. The auction timer is now fixed: the 60s
pin timer counts straight down to zero regardless of bids.
`end_time_ms` stays exactly as configured when the item was pinned, the
expiration entry keeps that same original time, `bid_accepted` /
`bid_result` report that original end time, and a bid at/after expiry
is still rejected (`auction_expired`). Settlement/finalize still happen
at the original zero.

Anti-snipe is intentionally removed. It can be re-added later as a
clearly labeled feature (e.g. "bids in the last 10s add 10s") if wanted.

## Files
- `backend/app/auction/place_bid.lua` — extension removed
- `backend/tests/test_auction_concurrency.py` — anti-snipe test replaced
  with fixed-timer tests (late bid leaves end time + expiration score
  unchanged; bid at/after expiry rejected). Needs real Redis.
- `backend/tests/test_fixed_bid_timer.py` — new source-level regression
  tests that run without Redis

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (no migration, `.env`
   untouched).
2. **Restart FastAPI.** Required: the Lua script is read once when
   FastAPI starts (`AuctionEngine` is created in the app lifespan), and
   uvicorn `--reload` does not reliably reload `.lua` files. Stop the
   FastAPI window/process and start it again the usual way.
3. **Celery Worker/Beat: no restart needed** for this fix (settlement
   does not use `place_bid.lua`). Leave them running.
4. **Expo/mobile: no change, no restart needed.** The countdown already
   just renders the server end time. A hard refresh is harmless.

Note: an auction already live when you restart keeps its existing end
time; the fixed behavior applies to every bid after the restart.

## Verify
1. Buyer window open first, Seller pins an item (60s timer).
2. Wait until ~5s remain, then Place bid from Buyer.
3. Countdown must continue 4, 3, 2, 1, 0 — no jump to ~15s/13s.
4. At zero: pill SOLD/ENDED, amount frozen, settlement/order as before.
5. Optional: bid again in the final seconds of the next item — same
   straight countdown. A bid after zero is rejected as ended.

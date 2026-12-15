# twinn.live — cumulative update, 2026-12-15 (apply this one)

This single zip contains the **full project source** with everything
from today already combined. Unzip it once over your project and you
are up to date — no need to apply today's smaller zips in order.

## This zip supersedes all of today's zips

You do **not** need to apply any of these separately any more
(whether or not you already applied some of them — unzipping this
one over the top is safe either way):

1. `twinn-frontend-reference-redesign.zip`
2. `prototype-social-login.zip` (already superseded earlier today)
3. `buyer-role-seller-camera.zip`
4. `apk-build-prep.zip`
5. `prototype-signup-social-login.zip`
6. `netlify-web-deploy-prep.zip`
7. `demo-refresh-everything.zip`
8. `reset-demo-visible-fix.zip`

## What's inside (all combined)

- Reference-style frontend (₹ prices, fixed 60-second auction timer).
- Sign up / Log in tabs: Sign up creates a real account
  (`POST /api/auth/register`, buyer or seller); Google / Facebook /
  Apple buttons are prototype buttons that sign you in as the demo
  buyer/seller (no real social auth yet).
- Buyer role-gating: buyers see no Sell tab and no Go live; seller
  screens are guarded (`SellerOnly`).
- Seller camera: **My camera** preview + **Go live with camera**
  publishes to LiveKit; buyers connect subscribe-only and see the
  seller video. Token room is always the resolved show UUID, so
  slug and UUID joins land in the same room.
- Demo reset: **Reset demo show** is always visible to any logged-in
  seller in Seller Studio, and `POST /api/shows/demo-show/reset`
  works for any seller (buyers 403, logged-out 401). It clears demo
  orders/escrow/captures/bids/giveaways and Redis auction/settlement
  state, and returns the 5 demo items to Upcoming with product
  images + descriptions.
- For later (not needed to run locally): `netlify.toml`,
  `backend/Dockerfile`, `DEPLOY-WEB-GUIDE.md` (web deploy),
  `mobile/eas.json`, `mobile/app.json` (package `live.twinn.app`),
  `APK-BUILD-GUIDE.md` (APK build).

## One limitation to know

**Reset works for any seller, but pinning demo items still needs
the Demo Seller login.** Pinning checks show ownership, and the demo
show belongs to the seeded Demo Seller — so if you reset while
signed in as your own new seller account, switch to Demo Seller to
pin item 1 and run the demo auction.

## What this zip deliberately does NOT touch

- Your `.env` files — none are included (only `mobile/.env.example`),
  so your secrets stay exactly as they are.
- `backend/alembic.ini` — excluded on purpose, because it contains a
  local database password in its fallback URL. Your existing copy on
  your machine stays untouched; migrations still work with it.
- `node_modules`, virtualenvs, caches and build output — not
  included, and unzipping will not delete yours.

## Apply steps

1. **Close** FastAPI, Celery Worker + Beat, and Expo.
   (Restarting Celery matters: a queued settlement for an old demo
   item must not land after the reset and recreate an order.)
2. **Unzip this zip over** `D:\Twinn.live\whatnot-commercial`
   (choose "replace files" if Windows asks). Your `.env` and
   `backend\alembic.ini` are not in the zip, so they stay as-is.
3. In the backend folder, run migrations:
   `alembic upgrade head`
4. Still in the backend folder, refresh the demo data:
   `python -m scripts.seed_demo`
   (confirm the summary shows `item_count: 5` and
   `redis_cleared: True`)
5. **Restart** FastAPI, Celery Worker + Beat, and Expo with
   `--clear`.
6. Hard-refresh the browser (Ctrl+Shift+R) and log in again.

## Whole-flow verification checklist

Run through this once, top to bottom:

- [ ] **New buyer signup:** Sign up tab → create a new buyer account
      → you land in the app logged in.
- [ ] **Social prototype:** log out → tap **Google** → choose Demo
      Buyer → you are signed in as the demo buyer.
- [ ] **Buyer gating:** as a buyer, there is **no Sell tab and no
      Go live** anywhere.
- [ ] **Reset demo:** log in as any seller → Sell tab → **Reset
      demo show** is visible → tap it, tap again to confirm →
      "Demo refreshed — 5 items ready", and the 5 items show product
      images + descriptions as Upcoming.
- [ ] **Pin + bid:** log in as **Demo Seller** (needed for pinning)
      → select item 1 → Pin & start. In the buyer window, place a
      bid within the 60-second timer.
- [ ] **Sold:** when the timer ends, both windows show sold-to /
      winner name with the frozen final amount, and an order appears
      in Post-show orders.
- [ ] **Next item:** pin item 2 and confirm a new 60-second auction
      starts (the previous settlement does not block it).
- [ ] **Camera:** as Demo Seller in the live room, tap **My
      camera** → **Go live with camera** → the buyer window shows
      the seller video.

If a step fails, note which step and exactly what you see (a
screenshot/video is perfect) and send it back — don't re-apply the
older zips.

## Still pending (separate decisions, not in this zip)

- **Backend hosting choice** for the public web link (Netlify hosts
  only the frontend; the backend needs its own host) — see
  `DEPLOY-WEB-GUIDE.md` inside this zip. Web link first, APK after,
  as planned; `APK-BUILD-GUIDE.md` is inside for when we get there.

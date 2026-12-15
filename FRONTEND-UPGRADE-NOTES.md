# Twinn frontend redesign — reference-style light theme

Overnight rebuild of the twinn.live frontend in the style of the
reference video (Twinn branding, not the reference app's name/logo):
white background, black pill buttons, bright yellow accent CTAs, red
LIVE pills, rounded cards, bottom tab bar, mobile-first.

## What's new

- **Log in** — restyled; demo Seller/Buyer quick-fill unchanged. No
  sign-up/social buttons: the backend has no sign-up or social-login
  endpoint yet, so nothing fake is shown. After login, both roles land
  on the home feed (seller taps **Sell** for Seller Studio; buyer taps
  a show card to join).
- **Home live feed** (`/home`) — search bar and category chips
  (For You / Trending / Live Now / Collectibles / Sneakers / Watches /
  Fashion / Electronics / Home & Living) filter locally; 2-column show
  cards with cover image, red Live pill or status, seller, title,
  category, item count, starting price. Tapping a card joins the live
  room. If the feed is empty or fails, a demo-show + Seller Studio
  fallback card is shown so the walkthrough never dead-ends.
- **Bottom tab bar** — Home, Categories, Sell (+), Activity, Account.
- **Categories** (`/categories`) — tile grid with show counts; tapping
  a tile opens the home feed filtered to that category.
- **Activity** (`/activity`) — Purchases / Bids / Sales tabs with
  honest empty states (no per-user activity endpoint yet) linking to
  the demo live room, Seller Studio, and demo post-show orders.
- **Account** (`/account`) — logged-in name/email, Seller/Buyer badge,
  shortcuts, sign out. No payment-card saving (not wired yet).
- **Seller Studio** — "Create a show" form: show title, category
  chips, first-lot title, starting price, product image link with
  preview, listing type (auction, 60s fixed timer), black Create show
  pill, yellow Pin & start per queue item, yellow hint / red live
  banner. All previous behavior preserved: Use seeded demo show,
  select specific item, start next while settlement runs in the
  background, retry settlement, end show, orders link, not-live
  banner after a sale.
- **Live room (web)** — product image area, pinned item card, fixed
  countdown, current/frozen amount, "Sold to [buyer] for ₹X", show
  queue gallery, chat, and a **sticky bid bar** so the yellow Bid
  button is always reachable. Native live room restyled lightly;
  swipe-to-bid now shows the show currency (₹) instead of USD.
- **Post-show orders** — light restyle, item thumbnails, ₹ totals;
  pending/failed/paid states and retry unchanged.
- **Backend**: new `GET /api/shows` list endpoint for the feed (live
  first, then scheduled, then ended; cancelled hidden) returning
  seller store name, status, cover/live item image, and item count.
  No auction, bidding, timer, or settlement logic changed.

## Decisions made for you (changeable — tell Pepper)

- Currency stays **₹ (INR)** everywhere (reference video showed £).
- Auction timer stays **60 seconds, fixed** (no 10/15/30s chips, no
  anti-snipe extension) — exactly the fixed-timer behavior verified
  yesterday.
- **Social login omitted** until a real backend endpoint exists.
- Categories are a local filter: Seller Studio stores the chosen
  category in the show description (`Category: Sneakers`); seeded/
  older shows are matched by keywords. A real categories table can
  replace this later.
- Activity data is not wired yet (empty states + links only).

## Apply (tomorrow morning)

1. Close the Expo window and the FastAPI window (leave Redis, Celery
   Worker/Beat, and Postgres running). **FastAPI must restart** — the
   new `GET /api/shows` endpoint only loads on startup.
2. Back up first if you like: copy `D:\Twinn.live\whatnot-commercial`
   to `whatnot-commercial-backup-before-frontend` (rollback = copy it
   back, restart FastAPI + Expo).
3. Unzip `twinn-frontend-reference-redesign.zip` over
   `D:\Twinn.live\whatnot-commercial`, replacing files. No `.env`
   files are in the zip; your `.env` is untouched. No database
   migration, no `npm install` needed (no new dependencies).
4. Start FastAPI the usual way. Quick check in a browser:
   `http://localhost:8000/api/shows` should return JSON with a
   `"shows"` list.
5. Start Expo with a clear cache, e.g. `npx expo start --web --clear`
   from the `mobile` folder, then hard-refresh the browser
   (Ctrl+Shift+R) in both Seller and Buyer windows.

## Walkthrough order

1. **Buyer window**: quick-fill Demo Buyer → Log in → home feed →
   tap the demo show card ("Friday Collectibles Drop") to join the
   live room. Leave it open.
2. **Seller window**: quick-fill Demo Seller → Log in → home feed →
   **Sell** tab (or "Go live" banner) → **Use seeded demo show**.
3. Seller: tap **📌 Pin & start** on the first item (or tap the card
   to select, then the yellow Start auction button).
4. Buyer: bid from the sticky yellow **Bid ₹…** bar at the bottom.
   Optional: bid at ~5s left — countdown must run straight to zero.
5. At zero: buyer sees "Sold to [buyer] for ₹X"; seller banner flips
   to not-live with the sold-to result; settlement runs in the
   background.
6. Seller: Pin & start the next item without waiting for settlement;
   repeat through all 5 demo items.
7. Seller: **End show** → **Post-show orders** — orders appear with
   buyer names and ₹ totals; retry settlement if anything is pending.
8. Explore: Categories tiles, Activity tabs, Account + sign out.

## Verification done before delivery

- Backend: 58 non-Redis tests pass, including 2 new feed-list tests
  (route ordering vs `/{show_id}`, live-first order, cover image =
  live item, seller label without email, cancelled hidden, empty
  feed). The 5 Redis concurrency tests still need a real Redis and
  were not run here (unchanged by this zip).
- Mobile: TypeScript shows only the pre-existing errors (tsconfig
  `ignoreDeprecations` value; `LiveRoomScreen` platform-module
  resolution in `app/live/[showId].tsx`). No new type errors.
- `expo export --platform web` bundles successfully (942 modules).
- Not tested on your Windows machine / real Redis / LiveKit — the
  walkthrough above is the real check. Native (phone) live room got
  a light restyle only; web is the primary surface.

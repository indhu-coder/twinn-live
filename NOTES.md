# ShopOn reference-video corrections

Layout patterns from the reference video, rebuilt with ShopOn
branding, logo and copy. No third-party name, logo, assets or text.
No twin avatars. Fixed 60-second timer and buyer gating unchanged.
Font sizes stay at the smaller mobile scale.

## What changed

### Home (black)
- Top bar: ShopOn logo, **Search ShopOn** pill, message / bell /
  gift icon buttons on the right.
- Horizontal **category cards** row: For You (your avatar),
  Trending/Live Now when present, then product categories as dark
  rounded tiles with cover image, live count or product count.
  Empty categories are still omitted.
- 2-column live show cards: seller avatar + name **above** the
  cover, red **Live · viewer count** pill on the cover, title
  below, category line. Product tiles show the same live pill.
- Viewer counts are real: backend reads the Redis presence set
  (`show:{id}:presence`). Unknown presence shows plain "Live" —
  numbers are never invented.

### Live room (full page, web + native)
- Top-left: seller avatar, name, yellow **Follow** pill (local
  toggle), show title, **Watch to earn** timer chip counting your
  watch time, 60s sudden-death note. No fake star rating.
- Top-right: red **viewer count** pill with dropdown chevron,
  black **Giveaway** card below it with entries count (real
  presence pool) or honest state.
- Right rail, top to bottom: **More, Clip, Boost (count), Share,
  Wallet, Shop** (product thumb + product-count badge).
- Left chat with avatar initials; **Say something...** pill input
  with yellow heart circle button and floating yellow hearts.
- Pinned item row: thumb, title, condition, "+ shipping + taxes",
  right side price + "est." + timer.
- Winning line ("X is winning!") above the bid row.
- Bottom row: dark **Custom** button + big yellow **Bid ₹X »**.
  Custom opens an amount sheet (quick chips + input, validated
  against the next minimum). **Awaiting Next Item** state between
  lots; ended/sold state in the same footprint.
- **Won overlay**: centre avatar + name, "Won the auction!",
  amount, floating yellow hearts; dismiss with Keep watching.
- Payment-info prompt sheet appears before bidding only when it
  is detectable that payment is missing (not signed in); signed-in
  buyers already have the demo payment method, so no prompt.

### Sheets
- **Boost Seller** (yellow header): Community Boost + Send a Tip
  (tip is prototype-labelled, no charge).
- **Payments & Shipping**: Coupons / Delivery / Payment /
  Referrals rows (Payment opens Account; others prototype-labelled).
- **Shop**: Search shop, Filter / Sort / Auction / Giveaway / Sold
  chips, Products (n) list rows with thumb, title, qty + condition,
  price, bids state, **Pre-bid** button (local, prototype-labelled;
  host sees Pin & start), mini live preview bottom-right.
- **Share**: show card, Copy link (clipboard on web), More Apps
  (system share sheet).
- **More**: Payments & Shipping, Share, Bid history, Report.

### Backend (small, tested)
- `GET /api/shows` summaries and `GET /api/shows/{id}` now include
  `viewer_count` (and `giveaway_entries` on the detail) from Redis
  presence; `null` when unknown.
- Show detail now returns `seller_name` (store name or masked
  display name, never a raw email).

## Apply

Over `shopon-logo-vertical-live-feed.zip`:

1. Close Expo **and FastAPI** (backend changed this time).
2. Unzip over `D:\Twinn.live\whatnot-commercial`.
3. Restart FastAPI (Celery restart not required; no migration).
4. Restart Expo with `--clear`, hard-refresh the browser.

Prepared remotely, not tested on your Windows machine.

## Verify against the video screens

- [ ] Home: Search ShopOn pill + 3 icons; category cards scroll;
      seller above each live card; Live pill shows viewer count
      when someone is in the room.
- [ ] Open a live show: Follow pill, Watch to earn counting,
      viewer pill + black Giveaway card top-right.
- [ ] Right rail order More → Clip → Boost → Share → Wallet →
      Shop with thumb + badge; each opens its sheet/action.
- [ ] Chat left with initials; Say something... + yellow heart;
      hearts float.
- [ ] Pin an item: pinned row with condition/shipping/taxes and
      price + timer; bid from another account → winning line.
- [ ] Custom bid below minimum is rejected with a message; valid
      custom bid is accepted; Bid button bids next increment.
- [ ] Timer ends with a winner → Won overlay; next lot not pinned
      → Awaiting Next Item.
- [ ] Shop sheet search/filter/sort/pre-bid; Share copy link;
      Boost sheet yellow header; Payments & Shipping rows.
- [ ] Buyer still sees no Sell/Go Live; timer never extends.

# ShopOn splash + black product-tile home

Apply over `live-room-black-overlay.zip`. Frontend only — no backend,
migration, FastAPI or Celery restart.

## Apply
1. Close Expo.
2. Unzip over `D:\Twinn.live\whatnot-commercial`.
3. Restart Expo with `--clear`, hard-refresh (Ctrl+Shift+R).

## What changed
- **Opening splash (cold open only):** yellow `#ffd400` first page —
  "Watch on", pink shopping-bag + play logo mark drawn in code (her
  WhatsApp image is NOT embedded), dress/handbag/watch/headphones/
  sneakers/sunglasses fly from the edges into the bag, logo pulses,
  "ShopOn" wordmark (Shop navy, On pink `#ff0f7b`), "Every Win
  Matters". Auto-continues in ~2.2s; tap anywhere to skip; reduced-
  motion devices skip the flying. It does not replay on navigation.
- **ShopOn branding:** splash, login and home header use the ShopOn
  wordmark/logo; `app.json` display name is now ShopOn with yellow
  splash/web colours. Slug, scheme and package/bundle IDs are
  unchanged (`live.twinn.app`), and demo account emails stay
  `buyer@twinn.live` / `seller@twinn.live` (backend accounts).
- **Black home:** after opening/login, Home is black. All products
  are first, in scrollable 2-column tiles: image, LIVE (red) /
  Upcoming / Sold pill with stale-live truth, title, price (yellow),
  seller · category, save heart. Search and category chips are dark
  with yellow selected state; bottom tabs are dark; seller "Sell on
  ShopOn" banner adapted. Live shows grid sits below the products.
- **Tap to bid:** tapping a product tile opens that show's live room
  focused on the item — highlighted in the queue with a "You
  selected…" note; if it is the pinned/live item the bid bar is
  ready; if upcoming, the Waiting state shows until the seller pins
  it. Native opens the shop sheet with the item highlighted.

## Verify
1. Cold open (full reload): yellow splash, items fly into the bag,
   then login. Tap skips. Navigating around does not replay it.
2. Log in as buyer: black home, 2-column product tiles, dark tabs,
   no Sell tab. Scroll the tiles.
3. Tap a product: live room opens, item highlighted, bid when live.
4. Seller: Sell banner + Sell tab still present; live room black
   overlay (rail/heart/Giveaway/chat) unchanged; 60s fixed timer.

Prepared remotely, not tested on her Windows machine. Web export
clean (2.48 MB); tsc shows only the pre-existing
`app/live/[showId].tsx` platform-module error.

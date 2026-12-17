# ShopOn logo + vertical live feed + smaller fonts + black Giveaway

Apply over `shopon-splash-black-home.zip`:
1. Close Expo.
2. Unzip over `D:\Twinn.live\whatnot-commercial`.
3. Restart Expo with `--clear`, hard-refresh (Ctrl+Shift+R). Frontend only — no FastAPI/Celery restart, no migration.

## Logo
- Recreated mark (pink rounded square, white S ribbon, pink play triangle) as a reusable `ShopOnLogo` component — used on the yellow splash (items fly into it), login, and home header. Her WhatsApp JPEG is not embedded.
- Generated clean icon assets: `mobile/assets/icon.png` (1024), `adaptive-icon.png` (1024 foreground, pink background in app.json), `splash-icon.png` (1024), `favicon.png` (196), wired in `app.json`. Slug/package/bundle IDs unchanged.

## Vertical live feed (Insta/Reels style)
- Opening a live show (product tile tap or `/live/[showId]?itemId=…` deep link) lands on that show's full-height page inside the phone column.
- Scroll/swipe down: next live show full page (web CSS scroll-snap, native paging FlatList). Scroll up: previous show. Shows ordered live-first, then upcoming, ended last, from `GET /api/shows`.
- Each active page: black stage, seller + LIVE + 60s timer top-left, black Giveaway pill top-right, right rail (yellow heart/Boost/Clip/Wallet/Shop), left chat overlay, pinned product card, chat composer + bid bar.
- Only the active page connects the auction socket + LiveKit. Other pages are posters (image/seller/state) with no socket/camera, so scrolling never opens parallel rooms. Chat/bid/giveaway act on the active show only.
- Shop opens the store/queue as a sheet over the page (host pin/start there); bottom tabs hidden in the feed, back button (top-left) exits to black product home, page indicator top-centre.
- If only the demo show exists: its page + end card "No more live shows — scroll up or back to products".

## Smaller fonts + black Giveaway
- Typography reduced to mobile-app scale across screens: body 13–14, secondary 11–12, card titles 13–14, headings 17–20, prices 14–15. Splash wordmark stays large. Touch targets stay ≥44px.
- Giveaway button: translucent black pill, subtle yellow border/shadow, yellow "🎁 Giveaway" text, top-right of the live page.

## Verify
1. Cold open: yellow splash, items fly into the new pink S logo.
2. Login/home header show the S logo; home is black 2-column product tiles with compact text.
3. Tap a live product: full-page live room, black Giveaway pill top-right, rail right, chat left, bid bar bottom.
4. Scroll down: next show snaps in full page (or the end card if only demo). Scroll up returns.
5. Back button returns to products. Seller sees host controls on own show; buyer never does.

Prepared remotely; web export + type-check verified here, not yet tested on your Windows machine.

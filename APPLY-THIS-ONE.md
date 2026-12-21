# ShopOn — apply this one (2026-12-21 go-live + listing photos + corrections 3-5)

Supersedes `shopon-cumulative-apply-this-one-2026-12-21-chat-payment-feed.zip`
and every earlier package. APK is ON HOLD — more corrections may fold
into the next cumulative before any APK build. Do not build the APK yet.

## What changed

1. **Go Live is the only trigger.** No pin-and-start selection anywhere
   (Seller Studio, vertical feed, live room Shop sheet, gallery).
   Opening/selecting a show or product starts nothing. When the seller
   taps **● Go Live** (Seller Studio Go Live tab, or the host button in
   the live room/feed), the first queued auction product goes live
   immediately for buyers. Queue order = Listings order (reorder with
   ↑/↓). Between items the host button reads **▶ Next item** and starts
   the next queued product.
2. **Listing photos: 8 rectangle slots.** Capture 1 → slot 1, capture 2
   → slot 2, sequentially (web camera stays open for the next shot).
   Gallery multi-pick fills the next empty slots in order. Tap a filled
   slot to select it as cover — COVER badge + yellow border on that
   slot only, **no cover button/icon below**, slot order never changes.
   ↻ on a slot re-captures/replaces it, ✕ removes it.
3. **No saved chats/messages UI.** Home header message icon and Profile
   Messages button removed for buyer and seller. Live chat inside the
   live room is unchanged. (Saved products/shows in Activity remain.)
4. **Demo payment verification removed.** With
   `PAYMENTS_DEMO_MODE=true`, bidding and Buy Now require no verified
   payment flag/method and show no payment-verification message;
   settlement uses an internal demo placeholder silently. The verified
   payment gate applies only when demo mode is off (real mode).
5. **Vertical feed shows products.** Every full-page feed page clearly
   displays product image, title, price and live status
   (● LIVE NOW / UP NEXT / UPCOMING / ENDED), plus a product strip
   (thumbnails, titles, prices) per show — buyer and seller, including
   between items and upcoming shows (next queued product, never a sold
   one). Active room between items shows the next queued product.

## Apply

1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. `git status` — commit ALL changed files (`git add -A`), first check
   no `.env` is listed. Expected changed areas include:
   `SellerStudioScreen.tsx`, `LiveRoomScreen.web.tsx`,
   `LiveRoomScreen.native.tsx`, `ListingPhotoCapture.tsx`,
   `LiveFeedPoster.tsx`, `HomeFeedScreen.tsx`, `ProfileScreen.tsx`,
   `LiveSheets.tsx`, `ItemGallery.tsx`, `shows.ts`, `useLiveFeed.ts`,
   backend `shows.py`, `settlement.py`, `payment_verified.py`,
   `auction/engine.py`, `auction/place_bid.lua`, `memory_redis.py`,
   and backend tests.
3. Commit + push. Railway must reach **Success** (backend changed).
   Netlify redeploys from the same push if auto-deploy is on; if the
   site still looks old, Deploys → Trigger deploy → Clear cache.
4. Browser demo: Expo web `--clear` with hosted
   `EXPO_PUBLIC_API_URL` / `EXPO_PUBLIC_WS_URL` in the same PowerShell
   window, hard-refresh, fresh login both windows.

## Verify (two windows)

- Seller: Seller Studio → Go Live tab shows queue order + one
  **● Go Live** button, no select/pin list. Tap Go Live → first queued
  product live, buyer sees it and can bid/chat with **no payment
  verification message** (demo mode).
- Buyer: scroll vertical feed — each page shows product image/title/
  price/status + product strip; between items page shows Up next
  product. No message icon on Home, no Messages on Profile.
- Seller listing editor: capture photos fill rectangles 1,2,3…;
  tap slot 3 → COVER badge moves there, order unchanged, no cover
  button below; upload multiple fills next slots; ↻/✕ work.
- Auction ends → Winners list both sides; host **▶ Next item** starts
  next queued product. End show → ENDED both sides.

## Notes

- Prepared/tested remotely: backend 157 tests passed (Redis concurrency
  excluded), clean `npm ci`, tsc only pre-existing LiveFeedScreen
  platform-module error, Expo web export succeeds. Not yet tested on
  your machine/phone.
- APK on hold per your instruction; this package folds corrections
  1-5, more may follow before the build.

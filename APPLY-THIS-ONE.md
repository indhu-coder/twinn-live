# ShopOn — apply this one (2026-12-22 rail position + full-length feed)

Supersedes chat-overlay package. APK ON HOLD until you say ready.
Your chat-overlay push landed (055fe37) — this package is only
2 code files on top of it.

## Why right icons went upper side
Chat-overlay anchored rail `bottom: 314`, pushing More/Clip/Boost/
Share/Wallet/Shop into top third. Fixed: rail starts at 42% page
height (middle-to-lower right, reference proportions), compact
~232px, Shop ends above Bid. Giveaway/viewer stay top-right,
heart beside composer, chat/pinned/composer reserve right column.

## Buyer vertical feed full length
Feed poster pages: product image fills ENTIRE page height
edge-to-edge, no panel/strip/card/button. Title/price/live status
bottom text overlay on image. Tap page = watch live & bid;
scroll up/down = next live product/show full page. Active live
room stage already full page height; seller video stage with
product overlay, chat/bid in active live. No Winners list,
no 1/2 indicator, chat sequential above composer, scroll works.

## Apply
1. Unzip over D:\Twinn.live\whatnot-commercial (overwrite).
2. git status should show exactly 3 modified files, no .env:
   APPLY-THIS-ONE.md
   mobile/src/components/LiveFeedPoster.tsx
   mobile/src/components/LiveRoomChrome.tsx
   (plus dump.rdb / celerybeat files if locally changed — do NOT
   commit those; run once: git rm --cached dump.rdb backend/celerybeat-schedule-wal)
3. git add APPLY-THIS-ONE.md mobile/src/components/LiveFeedPoster.tsx mobile/src/components/LiveRoomChrome.tsx
   git commit -m "rail position + full-length feed"
   git push
4. Browser verify seller+buyer: rail middle-lower right, buyer
   feed product full length, scroll next/prev, chat/bid/composer
   tappable, no overlap.

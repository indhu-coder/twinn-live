# ShopOn — apply this one (2026-12-22 listing strip + 3 per category)

Supersedes rail-fullfeed package. APK ON HOLD until you say ready.
Includes rail position + full-length feed fixes from that package.

## Listing photos — professional horizontal strip
Seller Studio listing editor: eight clean rectangles in ONE
horizontal row (scrolls sideways on narrow screens). No numbers,
no + signs, no "Next" label, no camera emoji inside the slots —
empty slots are plain subtle rectangles. Capture/upload fills the
next empty slot in order. Tap a photo to set it as cover (thin
black border + small "Cover" label at the bottom of that photo
only, no cover button below). Replace/Remove are discreet text
actions under the strip for the selected cover photo. Buttons:
black "Take photo", outlined "Upload". Image URL field is now a
subtle optional input.

## Three products per category + feed next items
Demo catalogue expanded 10 -> 16 products. Every displayed
category has at least three: Collectibles 4, Sneakers 3,
Watches 3, Fashion 3, Electronics 3 (new: Adidas Ultra Boost,
Jordan Retro High, Minimalist Steel Watch, Classic Leather
Strap Watch, Structured Tote Handbag, Leather Biker Jacket —
images verified HTTP 200 JPEG 2026-12-22). Each demo item now
stores its category explicitly.
Vertical feed: room page first (live/upcoming order preserved),
then full-length pages for the upcoming products in queue order,
so buyer scrolls next product full page. Tap a product page to
enter that show's room and bid. Sold/ended items get no page.

## IMPORTANT after deploy — reset demo once
Hosted AUTO_SEED_DEMO is false, so the new products do NOT appear
by themselves. After Railway deploy succeeds: log in as Demo
Seller -> Seller Studio -> Reset demo show (once). That loads
all 16 products with categories. No migration needed, do not
turn AUTO_SEED_DEMO back on.

## Apply
1. Unzip over D:\Twinn.live\whatnot-commercial (overwrite).
2. git status should show these modified files, no .env
   (junk deletions / your .gitignore edit may also appear if not
   yet committed — commit those too, never commit dump.rdb or
   celerybeat-schedule files themselves):
   .gitignore
   APPLY-THIS-ONE.md
   backend/app/demo_reset.py
   backend/app/shows.py
   backend/scripts/seed_demo.py
   backend/tests/test_demo_reset.py
   backend/tests/test_winner_name_and_demo_seed.py
   mobile/src/components/ListingPhotoCapture.tsx
   mobile/src/components/LiveFeedPoster.tsx
   mobile/src/components/LiveRoomChrome.tsx
   mobile/src/hooks/useLiveFeed.ts
   mobile/src/screens/LiveFeedScreen.native.tsx
   mobile/src/screens/LiveFeedScreen.web.tsx
   mobile/src/screens/SellerStudioScreen.tsx
   mobile/src/shows.ts
3. git add -A, confirm no .env and no dump/celerybeat files in
   the staged list, commit, push. Railway Success.
4. Reset demo show once (above), then browser verify:
   - Seller Studio listing: horizontal photo strip, no numbers/
     signs, capture fills next slot, tap cover, Replace/Remove.
   - Home/Categories: each category shows 3+ products.
   - Buyer feed: full-length product pages, scroll next items,
     tap product page enters room, bid/chat work, rail
     middle-lower right, no Winners list, no 1/2 indicator.

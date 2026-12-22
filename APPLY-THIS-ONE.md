# ShopOn — apply this one (2026-12-22 v1.0.5 camera fix)

Supersedes v1.0.4 package. Camera crash fix attempt, evidence-based:
1. registerGlobals() now runs at LiveKitStage module load, BEFORE
   livekit-client is evaluated and before any Room connects
   (previously it ran in useEffect, after LiveKitRoom connected).
2. Added missing official Expo plugin @config-plugins/react-native-webrtc
   10.0.0 (peer expo ^52) alongside @livekit/react-native-expo-plugin.
   LiveKit Expo setup requires BOTH plugins.
3. Host AudioSession is awaited before LiveKitRoom mounts; viewer
   never stops an audio session it did not start. Mic denial now
   publishes video-only instead of audio={true}.
4. livekit-client pinned exact 2.26.3 (was ^2.19 floating).
App version 1.0.5, Android versionCode 6, iOS buildNumber 6,
footer "ShopOn v1.0.5".

NOT guaranteed: if app still closes on Allow/Watch tap, it is
native .so incompatibility (Expo SDK52/RN0.76 predates Android16
16KB readiness; SDK53+ / preferably SDK54 upgrade is next).
Capture logcat FATAL lines + `adb shell getconf PAGE_SIZE`.

Apply: unzip over project, git status should show APPLY-THIS-ONE.md,
mobile/app.json, mobile/package.json, mobile/package-lock.json,
mobile/src/components/LiveKitStage.native.tsx,
mobile/src/screens/LiveRoomScreen.native.tsx,
mobile/src/screens/AccountScreen.tsx. No .env. Commit, push, then:
  cd mobile
  npm install --legacy-peer-deps
  eas build --platform android --profile preview
Uninstall old ShopOn, install new, footer v1.0.5, test buyer Watch
and seller Allow camera.

---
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


## APK build (after push)
cd D:\Twinn.live\whatnot-commercial\mobile
npm install --legacy-peer-deps
eas build --platform android --profile preview
Uninstall old ShopOn, install new APK, Account footer must read ShopOn v1.0.4.

## APK crash preflight (audited 2026-12-22)
- No static LiveKit/WebRTC import in feed/room entry: only
  LiveKitStage.native.tsx imports @livekit/react-native.
- LiveKitStage loads lazily via require() inside try/catch only
  on seller Allow camera / buyer Watch seller video tap;
  load failure shows fallback, bidding/chat continue.
- LiveErrorBoundary wraps feed and room.
- Exact pins: @livekit/react-native 2.12.0, expo-plugin 1.1.0,
  @livekit/react-native-webrtc 144.1.2. Do not upgrade webrtc
  to 144.2+ with this LiveKit version.
- Permissions: CAMERA, RECORD_AUDIO, READ_MEDIA_IMAGES only.
- Clean npm ci + Expo web export verified; bundle contains
  "ShopOn v1.0.4", zero crashfix strings.
Honest limit: native crash cannot be guaranteed from here.
Install test on phone is required: buyer product tap opens room,
seller Go Live entry opens, then Watch/Allow camera taps.
If it closes on camera tap, send exact tap + logcat FATAL lines.

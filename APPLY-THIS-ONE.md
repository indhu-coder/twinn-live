# ShopOn v1.0.24 — REAL photoreal avatar (Anam), no cartoon (apply this one)

Supersedes v1.0.23 and everything before. Apply only this zip over
your v1.0.19 tree (includes v1.0.20 overlay fix, v1.0.21 avatar
host + answers chat, v1.0.22 sample layout, v1.0.23 create
avatar), or over v1.0.20–v1.0.23. Skip the v120–v123 zips.

You said: "i dont want animated avatar, i want real avatar man" —
correct, the animated one did not match your sample. It is
**removed completely**. v1.0.24 uses **Anam** (cara-4.1-express):
your own photo becomes a photoreal talking avatar, or a stock
real avatar hosts. If Anam is not set up, the panel honestly says
"Setup pending" — no cartoon substitute is ever shown.

## One-time setup (free, no card)

1. Sign up at **lab.anam.ai** (Free: 30 minutes/month, 3-minute
   sessions, 1 session at a time, watermark, non-commercial use).
2. In Anam Lab, create an **API key**.
3. In **Railway → your backend service → Variables**, add
   `ANAM_API_KEY` = that key. Backend only — **never paste the key
   in chat or in the app**. Redeploy.
4. Optional Railway variables: `ANAM_MAX_SESSION_SECONDS`
   (default 180 = Free cap), `ANAM_MAX_CONCURRENT_SESSIONS`
   (default 1 = Free plan).

Pricing after Free (approx, check anam.ai/pricing): Starter
$12/month = 50 minutes, 5-minute sessions, commercial use;
Explorer $49/month = 250 minutes, 10-minute sessions, 3 at once.

## How it works

- **Create my real avatar**: AI Avatar panel → tick consent →
  upload a clear front-facing photo (JPG/PNG/WebP, max 4.5 MB) →
  Anam creates your photoreal avatar and ShopOn saves it. Or pick
  a **stock real avatar** and a voice from the lists. A persona ID
  from Anam Lab can also be pasted (optional).
- **Test speaking** starts a real preview session (uses minutes:
  Free session = 3 minutes, auto-stops with a countdown).
- **Generate script** — cleaned: your Nike listing now speaks
  "…It comes in white with bright crimson and mystic dates
  accents. Bidding starts at ₹12,500…" — no repeated title, no
  "Style: none", no page price ₹13,995, no "check and edit".
- **Present with real avatar**: buyers see the photoreal avatar
  full-screen speaking the script, chat bubbles bottom-left,
  hearts right, white product card, caption above the card (never
  over the face). **Avatar answers chat** works as before:
  random buyer question read aloud + answer from listing facts
  only. Each viewer streams their own Anam session speaking the
  same synced text (client brain — Anam never invents facts).
- **Free-plan truth**: 1 session at a time. So the seller does
  **not** burn it by default (tap "Watch buyer view" only if you
  want to spend it), and if a second buyer opens the show they
  get captions + an honest "already streaming" message until the
  first session ends. Sessions auto-stop at 3 minutes with a
  warning; Stop avatar / show end stops everything.
- Phone (APK): poster + captions; real avatar video plays on web.
- Panel is now an opaque sheet with sticky header/footer
  (Save avatar + Present always visible), proper scrolling, no
  ghosting over the product card. Go Live + Real AI Avatar sit in
  one compact row, not stacked.
- Footer **ShopOn v1.0.24**, versionCode/buildNumber 25. No new
  migration (Anam ids save into the existing avatar config).

## Apply

1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. **Install once** in `mobile` (new Anam SDK):
   `npm install --legacy-peer-deps`
3. `git status --short` from `D:\Twinn.live\whatnot-commercial`
   (from your v1.0.19 tree, 23 files):
   - Modified (15): `APPLY-THIS-ONE.md`,
     `backend/app/auction/api.py`, `backend/app/models.py`,
     `backend/app/shows.py`, `mobile/app.json`,
     `mobile/package.json`, `mobile/package-lock.json`,
     `mobile/src/components/LiveCamera.web.tsx`,
     `mobile/src/components/LiveKitStage.native.tsx`,
     `mobile/src/components/LiveRoomChrome.tsx`,
     `mobile/src/components/WatchProductVideo.tsx`,
     `mobile/src/hooks/useAuctionSocket.ts`,
     `mobile/src/screens/AccountScreen.tsx`,
     `mobile/src/screens/LiveRoomScreen.native.tsx`,
     `mobile/src/screens/LiveRoomScreen.web.tsx`
   - New (8): `backend/alembic/versions/0013_avatar_config.py`,
     `backend/app/avatar_host.py`,
     `backend/tests/test_avatar_host.py`, `mobile/src/avatarHost.ts`,
     `mobile/src/components/AvatarHost.tsx`,
     `mobile/src/components/AnamVideo.web.tsx`,
     `mobile/src/components/AnamVideo.native.tsx`,
     `mobile/src/components/AnamVideo.d.ts`
   If you already applied v1.0.23, expect only: APPLY-THIS-ONE.md,
   backend avatar_host/shows/tests, mobile app.json, package.json,
   package-lock.json, avatarHost.ts, AvatarHost.tsx, AnamVideo.*
   (3 new), LiveRoomChrome.tsx, useAuctionSocket.ts,
   AccountScreen.tsx, LiveRoomScreen.web/native.tsx.
4. Stage the named files only (never `git add .`), commit
   `"real anam avatar v1.0.24"`, push. Railway redeploys.
5. Add `ANAM_API_KEY` in Railway (setup above) if not done.

## Two-window test (3-minute Free session — be ready first)

Seller browser window + buyer window (incognito), hard-refresh
Ctrl+Shift+R, footer **ShopOn v1.0.24**:

1. Seller: open your show → **Real AI Avatar**. If it says Setup
   pending, finish the Railway key step first.
2. Tick consent → **Upload photo → Create my real avatar** with a
   clear front photo (or pick a stock real avatar). **Save avatar**.
3. Optional: **Test speaking** — real avatar talks. Stop preview
   (frees your 1 Free session for the buyer).
4. **Generate script** (check: no Style/page-price/repeat) →
   **Present with real avatar**. Turn **Avatar answers chat** ON.
5. Buyer window: photoreal avatar fills the screen speaking the
   script (tap "Tap for sound" if shown), caption above the white
   card. Ask "What is the price?" — avatar reads and answers.
6. Watch the countdown: session auto-ends at 3 minutes on Free.
   **Send a short screen recording** of the buyer window — that
   is the proof against your sample.

Then APK once verified in browser (phone = captions for avatar).

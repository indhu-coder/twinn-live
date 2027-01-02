# ShopOn v1.0.22 — AI Avatar sample-video layout (apply this one)

Supersedes v1.0.21 and everything before. Apply only this zip over
your v1.0.19 tree (it includes the v1.0.20 overlay-zone fix and
v1.0.21 AI Avatar Host), or over v1.0.20/v1.0.21 if you already
applied those. Skip the v120 and v121 zips.

## What changed: avatar room now matches your sample video

Your reference: full-screen AI host, chat bubbles bottom-left,
hearts floating up the right edge, white product card with
Buy Now, "Say something..." with speaker + heart below. ShopOn
version, with **your own photo** as the host:

- **Full-screen avatar stage**: your photo fills the portrait
  stage (face-safe top crop), soft blurred backdrop + scrims,
  gentle sway while speaking, small **AI Avatar · AI voice**
  label at top, never covering your face.
- **Chat bubbles** bottom-left above the product card: photo +
  name + message, max 4 visible, new messages slide in. The
  question the avatar is answering is highlighted
  ("AI answering").
- **Floating pink hearts** up the right edge when a buyer taps
  the heart (respects reduced-motion setting).
- **White product card** like the sample: thumbnail, title,
  price, timer, shipping chip, and a real pink action button —
  **Buy Now** on buy-now listings, **Bid** (+ Custom) on live
  auctions. Wired to the real bid/buy flow, never a dead
  button. Seller sees "Your listing", ended shows Sold/Ended.
- **Caption above the product card** (not over the face);
  composer below the card: **Say something... + speaker
  toggle (mutes avatar voice, captions stay) + heart**.
- Seller controls stay compact: small Stop on stage,
  "Avatar controls" pill opens the panel; buyer view is clean
  like the sample.
- Everything from v1.0.21 still works: script generation,
  Avatar answers chat (random questions, listing facts only,
  honest unknown), consent tick, real camera, bidding/timer/
  winner/next item. Non-avatar live room layout is unchanged.

## Honest limits (free prototype, same as v1.0.21)

- Animation is gentle sway + captions — **not lip-sync**, no
  hand gestures, no mouth overlay on your photo. The sample's
  lip-sync/gestures need a paid avatar provider later.
- Voice is the **device text-to-speech voice, not your voice**
  (no voice cloning). Web buyers hear it; phone (APK) buyers
  see captions + animation until a speech library is added.
- Footer **ShopOn v1.0.22**, versionCode/buildNumber 23.
  No migration, no new dependency, no new Railway variable.

## Included from earlier

- v1.0.21 AI Avatar Host + avatar answers chat.
- v1.0.20 live-room overlay zones.
- v1.0.19 sticky **Save listing**, YouTube recorded video.
- Become a Seller, login tabs + Google login, upload-picture
  AI, product URL import title/description.

## Apply

1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. No install needed. If you skipped v1.0.18's install, run
   once in `mobile`: `npm install --legacy-peer-deps`
3. `git status --short` from `D:\Twinn.live\whatnot-commercial`
   (from your v1.0.19 tree, 16 files):
   - Modified (12): `APPLY-THIS-ONE.md`,
     `backend/app/auction/api.py`, `backend/app/shows.py`,
     `mobile/app.json`,
     `mobile/src/components/LiveCamera.web.tsx`,
     `mobile/src/components/LiveKitStage.native.tsx`,
     `mobile/src/components/LiveRoomChrome.tsx`,
     `mobile/src/components/WatchProductVideo.tsx`,
     `mobile/src/hooks/useAuctionSocket.ts`,
     `mobile/src/screens/AccountScreen.tsx`,
     `mobile/src/screens/LiveRoomScreen.native.tsx`,
     `mobile/src/screens/LiveRoomScreen.web.tsx`
   - New (4): `backend/app/avatar_host.py`,
     `backend/tests/test_avatar_host.py`,
     `mobile/src/avatarHost.ts`,
     `mobile/src/components/AvatarHost.tsx`
   If you already applied v1.0.21, expect only the frontend
   files that changed again (APPLY-THIS-ONE.md, mobile/app.json,
   AvatarHost.tsx, LiveRoomChrome.tsx, both LiveRoomScreens,
   AccountScreen.tsx — 7 files).
4. Stage the named files only (never `git add .`), commit
   `"ai avatar sample layout v1.0.22"`, push. Railway
   redeploys the backend automatically.

## Two-window test (compare with your sample video)

Browser seller window + buyer window (incognito), hard-refresh
Ctrl+Shift+R, footer **ShopOn v1.0.22**:

1. Seller: open your show → **AI Avatar** → photo + consent →
   **Generate script** → **Present product**.
2. Buyer: your photo fills the screen like the sample, caption
   above the white product card, chat bubbles bottom-left.
   Tap the heart — pink hearts float up the right edge. Tap
   the speaker to mute the avatar voice; captions stay.
3. Buyer: tap **Bid** (auction) or **Buy Now** (buy-now
   listing) on the white card — it must really bid/buy.
4. Seller: turn **Avatar answers chat** ON. Buyer asks
   "What is the price?" — that bubble highlights, avatar reads
   and answers it.
5. **Screenshot the buyer avatar view** and send it — that is
   the proof against your sample. Seller screenshot too if
   controls cover anything.

Then APK once this is verified in browser.

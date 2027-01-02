# ShopOn v1.0.23 — Create your avatar from your photo (apply this one)

Supersedes v1.0.22 and everything before. Apply only this zip over
your v1.0.19 tree (includes v1.0.20 overlay fix, v1.0.21 avatar
host + answers chat, v1.0.22 sample layout), or over
v1.0.20/v1.0.21/v1.0.22. Skip the v120, v121 and v122 zips.

## What changed: upload photo → avatar character hosts live

Not your photo with voice, and not only a generic avatar:

- **Create my avatar**: AI Avatar panel → tick consent → **📸
  Upload photo → Create my avatar**. ShopOn reads your photo's
  hair, skin-tone and outfit colours in the browser and creates
  a stylized animated avatar character from them. Your photo
  itself is **not shown on stage** — the avatar hosts.
- **Adjust before saving**: hair style (long/short/bun), skin
  tone, hair colour, outfit colour, avatar name. **▶ Test
  speaking** preview, then **Save my avatar** (saved to your
  seller account; buyers get the same avatar config).
- **Preset avatars** if you don't upload: Maya (pink blazer),
  Arjun (black & yellow), Zoya (yellow top).
- **Avatar visibly speaks** like your sample flow: mouth viseme
  shapes (open/round/wide/teeth/closed) synced to the AI voice
  for the script AND chat answers, blinking eyes, eyebrows,
  head nod/tilt, idle breathing, headset mic, gestures — wave
  when presenting starts, point to product while pitching,
  thumbs-up when answering chat. Mute closes the mouth;
  captions stay.
- Chat bubbles, floating hearts, white product card with real
  Buy Now/Bid, captions above card — sample layout preserved.
- Footer **ShopOn v1.0.23**, versionCode/buildNumber 24.
  Migration `0013_avatar_config` auto-runs on Railway (saves
  your avatar config). No install, no new Railway variable.

## Honest limits

- Stylized animated avatar created from your photo's colours —
  **not a photoreal clone** of you, no gestures like the
  sample's real person. Voice is device text-to-speech
  ("AI voice"), not your voice. Web buyers hear voice; phone
  (APK) buyers see the speaking avatar + captions.
- Panel shows: "Realistic lip-sync provider: not connected
  (animated avatar active)".
- **Later realistic stage (provider-ready hook built in)**:
  backend env `AVATAR_PROVIDER=heygen|did|anam|tavus` plus that
  provider's key in Railway only (`HEYGEN_API_KEY` /
  `DID_API_KEY` / `ANAM_API_KEY` / `TAVUS_API_KEY`) — never in
  chat or the app. Researched approx pricing (check current):
  HeyGen free ~3 watermarked 1-minute videos/month, paid from
  ~$29/month; D-ID trial credits then paid; Anam free minutes
  then paid; Tavus paid. Open-source SadTalker/MuseTalk need a
  GPU (3–8 GB VRAM) and cannot run on Railway free. No provider
  is called until you choose and add a key.

## Included from earlier

- v1.0.22 sample-video avatar layout; v1.0.21 avatar script +
  answers chat (random questions, listing facts only); v1.0.20
  overlay zones; v1.0.19 sticky **Save listing**, YouTube video;
  Become a Seller, login tabs + Google login, upload-picture
  AI, product URL import.

## Apply

1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. No install needed. If you skipped v1.0.18's install, run
   once in `mobile`: `npm install --legacy-peer-deps`
3. `git status --short` from `D:\Twinn.live\whatnot-commercial`
   (from your v1.0.19 tree, 18 files):
   - Modified (13): `APPLY-THIS-ONE.md`,
     `backend/app/auction/api.py`, `backend/app/models.py`,
     `backend/app/shows.py`, `mobile/app.json`,
     `mobile/src/components/LiveCamera.web.tsx`,
     `mobile/src/components/LiveKitStage.native.tsx`,
     `mobile/src/components/LiveRoomChrome.tsx`,
     `mobile/src/components/WatchProductVideo.tsx`,
     `mobile/src/hooks/useAuctionSocket.ts`,
     `mobile/src/screens/AccountScreen.tsx`,
     `mobile/src/screens/LiveRoomScreen.native.tsx`,
     `mobile/src/screens/LiveRoomScreen.web.tsx`
   - New (5): `backend/alembic/versions/0013_avatar_config.py`,
     `backend/app/avatar_host.py`,
     `backend/tests/test_avatar_host.py`, `mobile/src/avatarHost.ts`,
     `mobile/src/components/AvatarHost.tsx`
   If you already applied v1.0.22, expect only the files that
   changed again (APPLY-THIS-ONE.md, backend models/shows/
   avatar_host/tests, migration 0013, mobile app.json,
   avatarHost.ts, AvatarHost.tsx, useAuctionSocket.ts,
   AccountScreen.tsx).
4. Stage the named files only (never `git add .`), commit
   `"create avatar from photo speaking v1.0.23"`, push. Railway
   redeploys and runs migration 0013 automatically.

## Two-window test (compare with your sample video)

Browser seller window + buyer window (incognito), hard-refresh
Ctrl+Shift+R, footer **ShopOn v1.0.23**:

1. Seller: open your show → **AI Avatar** → tick consent →
   **Upload photo → Create my avatar** with a clear front-facing
   photo. Avatar appears with your hair/skin/outfit colours.
   Adjust hair style/colours if needed → **▶ Test speaking**
   (mouth must visibly move, wave gesture) → **Save my avatar**.
2. **Generate script** → **Present product**. Buyer: your avatar
   fills the screen speaking (mouth moving), caption above the
   white product card, chat bubbles bottom-left, hearts float.
3. Seller: **Avatar answers chat** ON. Buyer asks "What is the
   price?" — avatar reads and answers, thumbs-up, mouth moving.
4. **Send a short screen recording or screenshots** of the buyer
   avatar speaking + your created avatar preview — that is the
   proof against your sample.

Then APK once this is verified in browser.

# ShopOn v1.0.19 — Save listing button + YouTube product video (apply this one)

Supersedes v1.0.18 and everything before. Apply only this zip over
your current v1.0.18 tree.

## What changed in v1.0.19
- **Save listing button is now always visible**: a big yellow
  **Save listing** button is pinned at the bottom of Seller Studio
  (above the tab bar) whenever you are creating/editing a listing —
  it no longer hides at the bottom of the long editor, and it is no
  longer labelled only "Create show". If title/price is missing, the
  button shows the reason right above it ("Add a starting price
  above ₹0 to save."). Errors and the "Saved ✓" confirmation appear
  next to the button, not at the top of the page.
- Saving listings no longer needs a show title first: tap
  **Save listing** and your show is created with the listings
  (default title from your first listing).
- Price accepts how you type it: `₹13,995`, `13,995`, `Rs. 499`.
- **Recorded YouTube video per listing**: listing editor has
  **YouTube video link (optional)** — paste your channel video
  (youtube.com/watch, youtu.be, shorts or live link). Preview shows
  in the editor; Remove video clears it. Buyers see
  **Watch product video · recorded** (thumbnail + play, no autoplay)
  on the pinned product in the live room and in the Shop sheet.
  It never replaces or covers your live camera/chat. Web plays
  inline; phone app opens the YouTube link.
- Footer **ShopOn v1.0.19**, versionCode/buildNumber 20.
- One new migration `0012_listing_youtube` (adds youtube_url column;
  runs automatically on Railway deploy). No new dependency, no new
  Railway variable.

## Included from v1.0.18 / v1.0.17 / v1.0.16
- Become a Seller (Account → Become a Seller, same login).
- Login tabs **Log in | Sign up | Demo**; real Google login once the
  client ID is added (setup below), setup-pending message before.
- Upload-a-picture AI title/description/category + Retry; product
  URL import fills title/description/category, page price chip only.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. No install step needed for v1.0.19 (no new dependencies). If you
   skipped v1.0.18's install, run once in `mobile`:
   `npm install --legacy-peer-deps`
3. `git status --short` from `D:\Twinn.live\whatnot-commercial`
   must list exactly 16 files:
   - Modified: `APPLY-THIS-ONE.md`, `backend/app/models.py`,
     `backend/app/shows.py`, `mobile/app.json`, `mobile/src/api.ts`,
     `mobile/src/components/ItemGallery.tsx`,
     `mobile/src/components/LiveRoomChrome.tsx`,
     `mobile/src/components/LiveSheets.tsx`,
     `mobile/src/screens/AccountScreen.tsx`,
     `mobile/src/screens/LiveRoomScreen.native.tsx`,
     `mobile/src/screens/LiveRoomScreen.web.tsx`,
     `mobile/src/screens/SellerStudioScreen.tsx`
   - New: `backend/alembic/versions/0012_listing_youtube.py`,
     `backend/tests/test_listing_save.py`,
     `mobile/src/components/WatchProductVideo.tsx`,
     `mobile/src/youtube.ts`
   Stop and report if `.env`, dump or celerybeat files appear.
4. Stage those named files only, commit
   `"save listing youtube video v1.0.19"`, push. Railway redeploys
   and runs the migration automatically.

## Google login setup (only if not done yet, free, one time)
console.cloud.google.com → OAuth consent screen External, app
"ShopOn", your Gmail as Test user → Credentials → OAuth client ID →
**Web application**: origins `http://localhost:8081`,
`https://twinn-live.netlify.app`; redirects those two plus
trailing-slash variants. Client ID → Railway `GOOGLE_CLIENT_ID` and
Expo/Netlify `EXPO_PUBLIC_GOOGLE_CLIENT_ID`. Never share the secret.

## Test in browser (exact retest)
1. Start Expo web with the Railway env vars, hard-refresh
   (Ctrl+Shift+R), Account footer must say **ShopOn v1.0.19**.
2. Login as seller → Sell → Listings tab. The yellow
   **Save listing** button must be pinned at the bottom, always
   visible while scrolling the editor. With empty title/price it
   shows the reason above the button.
3. Fill title + price (try `₹13,995`), upload a picture or import
   the Nike URL, paste a YouTube link into
   **YouTube video link (optional)** — thumbnail preview appears.
4. Tap **Save listing** → "Saved ✓ … listings in …" next to the
   button and the listing appears in the queue immediately.
5. Buyer window: open the show/live room → pinned product shows
   **Watch product video · recorded** → tap → video plays inline
   (web). Shop sheet row shows it too.
6. If anything fails, screenshot the message next to the Save
   listing button — it now says the exact reason.
7. Then rebuild the APK once (EAS preview) and test camera both
   roles + footer v1.0.19 on the phone.

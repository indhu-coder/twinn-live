# ShopOn v1.0.20 — Live room overlay zones fixed (apply this one)

Supersedes v1.0.19 and everything before. Apply only this zip over
your current v1.0.19 tree.

## What changed in v1.0.20
Your screenshot showed everything stacked mid-screen: the
Product image / My camera panel sat on top of the welcome chat
line, the Say something composer and the pinned Nike row, and the
recorded-video banner was a huge full-width block pushing
Go Live to the bottom edge. Root cause: the camera setup panel
was positioned mid-stage (bottom:258) exactly where the bottom
stack grows upward, and the "compact" video was still a
full-width banner.

Fixed with clean zones (seller setup + live + buyer, web + phone,
dark + light):
- **Header zone** (top): store, viewer pill, Giveaway — unchanged,
  now with a dark top scrim so white text stays readable over
  light product photos.
- **Camera setup zone**: Product image / My camera toggle +
  Allow camera & go live now sit compactly below the header at
  the top of the stage, never over chat/composer/pinned. Help
  text is one short line. During live only compact mic/camera
  icons show, as before.
- **Chat zone**: transparent, bottom-left, capped height (shorter
  during seller setup), always above the composer — welcome line
  inside it, never overlapping toggle/pinned/video.
- **Pinned product row**: one clean row — thumbnail, UP NEXT /
  LIVE ITEM, title, price, timer. No red pill over it.
- **Recorded video**: compact row in the live room (small
  thumbnail + "Watch product video · Recorded · YouTube").
  Tap opens the player as a sheet above the bottom buttons;
  Close video returns. It never pushes Go Live/Bid off-screen.
- **Bottom action zone**: Go Live (seller setup) / Bid +
  composer + heart (buyer) always visible at the bottom.
- Footer **ShopOn v1.0.20**, versionCode/buildNumber 21.
  No backend change, no migration, no new dependency, no new
  Railway variable.

## Included from v1.0.19 / v1.0.18 / v1.0.17 / v1.0.16
- Sticky yellow **Save listing** button + plain save reasons;
  price accepts `₹13,995` / `13,995` / `Rs. 499`.
- Recorded YouTube video per listing (editor link + preview).
- Become a Seller (Account → Become a Seller, same login).
- Login tabs **Log in | Sign up | Demo**; real Google login once
  the client ID is added (setup below).
- Upload-a-picture AI title/description/category + Retry;
  product URL import fills title/description/category.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. No install step needed for v1.0.20. If you skipped v1.0.18's
   install, run once in `mobile`: `npm install --legacy-peer-deps`
3. `git status --short` from `D:\Twinn.live\whatnot-commercial`
   must list exactly 9 modified files, no new files:
   `APPLY-THIS-ONE.md`, `mobile/app.json`,
   `mobile/src/components/LiveCamera.web.tsx`,
   `mobile/src/components/LiveKitStage.native.tsx`,
   `mobile/src/components/LiveRoomChrome.tsx`,
   `mobile/src/components/WatchProductVideo.tsx`,
   `mobile/src/screens/AccountScreen.tsx`,
   `mobile/src/screens/LiveRoomScreen.native.tsx`,
   `mobile/src/screens/LiveRoomScreen.web.tsx`
   Stop and report if `.env`, dump or celerybeat files appear.
4. Stage those named files only, commit
   `"live room overlay zones v1.0.20"`, push. Railway redeploys
   (frontend-only change; backend untouched).

## Google login setup (only if not done yet, free, one time)
console.cloud.google.com → OAuth consent screen External, app
"ShopOn", your Gmail as Test user → Credentials → OAuth client ID →
**Web application**: origins `http://localhost:8081`,
`https://twinn-live.netlify.app`; redirects those two plus
trailing-slash variants. Client ID → Railway `GOOGLE_CLIENT_ID` and
Expo/Netlify `EXPO_PUBLIC_GOOGLE_CLIENT_ID`. Never share the secret.

## Test in browser (exact retest)
1. Hard-refresh (Ctrl+Shift+R), Account footer **ShopOn v1.0.20**.
2. Seller: open your show (not live yet). Product image / My
   camera panel is at the TOP below your store name; welcome chat
   + Say something + pinned Nike row + compact Watch product
   video row + red Go Live are separate rows at the bottom,
   nothing overlapping. Screenshot this seller setup screen.
3. Tap **Watch product video** row → player sheet opens above
   Go Live → Close video returns to the compact row.
4. Buyer window (second/incognito): join the show, screenshot
   buyer view — chat/composer/pinned/video/Bid in clean rows.
5. Then rebuild the APK once (EAS preview) and test camera both
   roles + footer v1.0.20 on the phone.

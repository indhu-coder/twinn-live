# ShopOn v1.0.17 — Demo separate tab + real Google login (apply this one)

Supersedes v1.0.16 zip and everything before. Apply only this zip
over your current v1.0.15 tree (it includes the v1.0.16 URL-import
title/description fix — skip the v1.0.16 zip).

## What changed
- Login screen now has three separate tabs: **Log in | Sign up | Demo**.
  - Log in / Sign up: social buttons at the top, then
    "or continue with email" and the email form below. No demo
    quick-fill and no demo chooser anywhere on these tabs.
  - Demo tab: Demo Buyer / Demo Seller only, clearly labelled demo.
    Admin still signs in by email on the Log in tab.
- **Google login is real** (once you add the client ID below):
  the app gets a Google ID token, the backend verifies it with
  Google (signature, audience, issuer, expiry, verified email),
  find-or-creates your ShopOn account and signs you in. Signing up
  as Seller with Google creates a seller account; existing accounts
  keep their role. Until the client ID is added, tapping Google
  honestly says "Google login setup pending" — it never signs you
  into a demo account.
- Facebook / Apple buttons say "setup pending" when tapped — no
  fake login, no demo chooser.
- Includes v1.0.16: product URL import always fills title +
  description + category from the page when AI is unavailable.
- Upload-a-picture AI identification hardened: every photo path
  (camera capture, gallery/file upload single or multiple, replace,
  tapping a photo to make it cover, Regenerate/Retry) runs AI
  identification on that photo and fills editable title +
  description + category. Large phone photos are resized before
  upload. If the configured Gemini model is retired (404) it falls
  back to gemini-2.5-flash-lite, then gemini-2.5-flash; quota is
  never retried. Failures say the plain reason (not set up / free
  limit / couldn't identify / unavailable) with a Retry button.
- Footer **ShopOn v1.0.17**, versionCode/buildNumber 18.
- New mobile dependencies: expo-auth-session, expo-web-browser,
  expo-crypto (install step below). Backend: PyJWT[crypto] for
  Google token verification (Railway installs it on deploy).
- No new migration.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. Install the new mobile dependencies FIRST:
   ```powershell
   cd D:\Twinn.live\whatnot-commercial\mobile
   npm install --legacy-peer-deps
   ```
3. `git status --short` (from `D:\Twinn.live\whatnot-commercial`)
   must list exactly these 16 files (vs your pushed v1.0.15):
   - M APPLY-THIS-ONE.md
   - M backend/app/auth.py
   - M backend/app/listing_import.py
   - M backend/app/listing_suggest.py
   - M backend/pyproject.toml
   - M backend/tests/test_listing_import_url.py
   - M backend/tests/test_listing_vision_categories.py
   - M mobile/app.json
   - M mobile/app/index.tsx
   - M mobile/package.json
   - M mobile/package-lock.json
   - M mobile/src/components/ListingPhotoCapture.tsx
   - M mobile/src/listingSuggest.ts
   - M mobile/src/screens/AccountScreen.tsx
   - M mobile/src/screens/SellerStudioScreen.tsx
   - ?? backend/tests/test_google_auth.py
   Stop and report if `.env`, dump or celerybeat files appear.
4. Stage named files only, commit, push:
   ```powershell
   cd D:\Twinn.live\whatnot-commercial
   git add APPLY-THIS-ONE.md backend/app/auth.py backend/app/listing_import.py backend/app/listing_suggest.py backend/pyproject.toml backend/tests/test_listing_import_url.py backend/tests/test_listing_vision_categories.py backend/tests/test_google_auth.py mobile/app.json mobile/app/index.tsx mobile/package.json mobile/package-lock.json mobile/src/components/ListingPhotoCapture.tsx mobile/src/listingSuggest.ts mobile/src/screens/AccountScreen.tsx mobile/src/screens/SellerStudioScreen.tsx
   git commit -m "demo tab google login v1.0.17"
   git push
   ```
   Railway redeploys automatically.

## Google login setup (free, one time, only you can do this)
1. Go to console.cloud.google.com → create/select a project
   (e.g. "ShopOn"). No billing/card needed for OAuth.
2. APIs & Services → OAuth consent screen → External → app name
   "ShopOn", your email as support/developer contact → Save.
   Add your own Gmail as a Test user (while the app is in Testing,
   only test users can sign in — add anyone who must test).
3. APIs & Services → Credentials → Create credentials →
   OAuth client ID → Application type **Web application**,
   name "ShopOn Web".
   - Authorized JavaScript origins:
     - `http://localhost:8081`
     - `https://twinn-live.netlify.app`
   - Authorized redirect URIs:
     - `http://localhost:8081`
     - `http://localhost:8081/`
     - `https://twinn-live.netlify.app`
     - `https://twinn-live.netlify.app/`
4. Copy the **Client ID** (ends in `.apps.googleusercontent.com`).
   It is public, not a secret — but still do not paste it in chat;
   put it only in these places:
   - Railway backend → Variables → `GOOGLE_CLIENT_ID` = the client ID
     → redeploy.
   - Browser test PowerShell (same window that starts Expo):
     `$env:EXPO_PUBLIC_GOOGLE_CLIENT_ID="<client id>"`
   - Netlify (later, manual deploy): Site configuration →
     Environment variables → `EXPO_PUBLIC_GOOGLE_CLIENT_ID`.
   - EAS APK build (later): add `EXPO_PUBLIC_GOOGLE_CLIENT_ID` to
     the preview profile env in mobile/eas.json or EAS secrets.
   The client **secret** is not needed anywhere — never share it.
5. Android/iOS client IDs are a later step for the installed
   APK/IPA (Android: package `live.twinn.app` + SHA-1 from EAS;
   iOS: bundle `live.twinn.app`). The web client ID above covers
   browser + Netlify testing first.

## Test (browser)
```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
$env:EXPO_PUBLIC_API_URL="https://twinn-live-api-production-f2d13016.up.railway.app"
$env:EXPO_PUBLIC_WS_URL="wss://twinn-live-api-production-f2d13016.up.railway.app"
$env:EXPO_PUBLIC_GOOGLE_CLIENT_ID="<client id>"
npx expo start --web --clear
```
Open http://localhost:8081, hard-refresh Ctrl+Shift+R:
1. Account footer **ShopOn v1.0.17**.
2. Log in tab: Google/Facebook/Apple on top, email below, NO demo.
3. Demo tab: Demo Buyer and Demo Seller both sign in.
4. Log in → Continue with Google → pick your Google account →
   lands on home as you (not demo). Before the client ID is added
   it must say "Google login setup pending".
5. Seller Studio → paste the Nike product URL → Import from URL →
   photo + title + description + Sneakers + price chip.
6. Upload a picture (not only capture): Seller Studio → new
   listing → Upload → pick a product photo from your files →
   "Identifying your product…" → title + description + category
   fill in, editable. Screenshot this and send it back — either
   the filled title/description/category, or the plain AI reason
   message with the Retry button if AI could not run.
7. Book capture still identifies as Books.

Then APK once: `npm install --legacy-peer-deps` in mobile,
`eas build --platform android --profile preview`, uninstall old,
install, footer v1.0.17 + seller Allow / buyer Watch test.

# ShopOn v1.0.18 — Become a Seller + Demo tab + Google login (apply this one)

Supersedes v1.0.17 and v1.0.16 zips and everything before. Apply
only this zip over your current v1.0.15 tree (it includes the
v1.0.16 URL-import title/description fix and v1.0.17 login/upload
work — skip those zips).

## What changed in v1.0.18
- **Become a Seller**: logged in with email or Google as a buyer?
  Account → **Become a Seller** → confirm. Same account, same
  login, no new sign-up. Sell tab and Seller Studio appear
  immediately, no re-login. You can still buy and bid in other
  sellers' shows (only bidding on your own item is blocked).
- Sign up choice is clearer and shown first, before Google/email:
  **I want to buy** / **I want to sell**. Picked buy by mistake?
  Become a Seller from Account later.
- Footer **ShopOn v1.0.18**, versionCode/buildNumber 19.
- No new migration, no new Railway variable for this change.

## Included from v1.0.17 / v1.0.16
- Login tabs **Log in | Sign up | Demo**; social on top, email
  below, demo accounts only on the Demo tab.
- **Google login is real** once the client ID below is added;
  before that it honestly says setup pending, never demo fallback.
  Facebook/Apple say setup pending.
- Upload-a-picture AI identification on every photo path (capture,
  gallery/file upload, cover tap, Regenerate/Retry), large-photo
  resize, Gemini model fallback on 404, plain reason + Retry.
- Product URL import always fills title + description + category
  from the page when AI is unavailable; page price is a chip only.
- New mobile dependencies: expo-auth-session, expo-web-browser,
  expo-crypto (install step below). Backend PyJWT[crypto].

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. Install mobile dependencies FIRST:
   ```powershell
   cd D:\Twinn.live\whatnot-commercial\mobile
   npm install --legacy-peer-deps
   ```
3. `git status --short` from `D:\Twinn.live\whatnot-commercial`
   must list exactly the files in the delivery message (vs your
   pushed v1.0.15). Stop and report if `.env`, dump or celerybeat
   files appear.
4. Stage named files only (exact block in delivery message),
   commit `"become seller demo tab google v1.0.18"`, push.
   Railway redeploys automatically.

## Google login setup (free, one time, only you can do this)
1. console.cloud.google.com → project (e.g. "ShopOn"). No
   billing/card needed for OAuth.
2. APIs & Services → OAuth consent screen → External → app name
   "ShopOn", your email as contact → Save. Add your Gmail as a
   Test user.
3. Credentials → Create credentials → OAuth client ID →
   **Web application** "ShopOn Web":
   - Origins: `http://localhost:8081`,
     `https://twinn-live.netlify.app`
   - Redirect URIs: those two plus trailing-slash variants.
4. Client ID (public, not a secret; never share the secret, it is
   not needed): Railway Variables `GOOGLE_CLIENT_ID`, Expo window
   `$env:EXPO_PUBLIC_GOOGLE_CLIENT_ID="<client id>"`, Netlify env
   later, EAS env later. Android/iOS client IDs later for APK/IPA
   (package/bundle `live.twinn.app`).

## Test (browser)
```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
$env:EXPO_PUBLIC_API_URL="https://twinn-live-api-production-f2d13016.up.railway.app"
$env:EXPO_PUBLIC_WS_URL="wss://twinn-live-api-production-f2d13016.up.railway.app"
$env:EXPO_PUBLIC_GOOGLE_CLIENT_ID="<client id>"
npx expo start --web --clear
```
Open http://localhost:8081, hard-refresh Ctrl+Shift+R:
1. Account footer **ShopOn v1.0.18**.
2. Log in with your email (buyer) → Account → **Become a
   Seller** → confirm → success message, Sell tab appears,
   Seller Studio opens. No re-login.
3. Sign up tab: "I want to buy / I want to sell" shown first.
4. Demo tab: Demo Buyer and Demo Seller both sign in; Log in tab
   has no demo.
5. Google login lands as you after client ID setup
   (setup-pending message before).
6. Seller Studio → upload a picture → "Identifying your
   product…" → title + description + category fill, editable.
   Screenshot back either the filled fields or the plain AI
   reason + Retry.
7. Paste the Nike product URL → Import → photo + title +
   description + Sneakers + price chip. Book capture → Books.

Then APK once: `npm install --legacy-peer-deps` in mobile,
`eas build --platform android --profile preview`, uninstall old,
install, footer v1.0.18 + seller Allow / buyer Watch test.

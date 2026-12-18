# ShopOn APK build steps (EAS, hosted backend)

Backend baked into this build (verified live 2026-12-17, `/health` ok,
migrate/seed ok, 10 demo products):

- API: `https://twinn-live-api-production-f2d13016.up.railway.app`
- WebSocket: `wss://twinn-live-api-production-f2d13016.up.railway.app`

These are set in `eas.json` → `preview` profile `env`
(`EXPO_PUBLIC_API_URL` / `EXPO_PUBLIC_WS_URL`). They are baked into the
APK at build time — changing backend later means rebuilding the APK.

App identity (`app.json`, verified): name **ShopOn**, version **1.0.0**,
Android package **`live.twinn.app`**, versionCode **1**, icon
`assets/icon.png` (1024×1024 pink S logo), adaptive icon on `#ff0f7b`,
camera + microphone permissions declared.

> ⚠️ Package name `live.twinn.app` is permanent once the APK is shared.
> Confirm you are happy with it before the first shared build.

## One-time setup (your machine, PowerShell)

```powershell
npm install -g eas-cli
```

Create a free Expo account at https://expo.dev if you don't have one, then:

```powershell
eas login
```

Log in with **your own** Expo account — never share the password.

## Build the APK

Apply the latest cumulative zip first so `mobile/` is current, then:

```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
npm install
eas build:configure
```

`eas build:configure` only if EAS asks / first time — it links the project
to your Expo account and may add a project ID to `app.json`. Accept the
defaults; do not let it overwrite the `preview` profile in `eas.json`.

Then build:

```powershell
eas build --platform android --profile preview
```

- First build asks about generating an Android keystore — choose
  **Generate new keystore** and let EAS store it. Keep this Expo account;
  losing the keystore means future APKs can't update over old installs.
- Free EAS plan: builds queue behind paid users. Queue + build can take
  a while (often 15–60+ minutes on free). The terminal prints a build URL;
  you can close the terminal and watch progress at https://expo.dev.
- Expected APK size: large for a prototype (React Native + LiveKit WebRTC),
  roughly 60–120 MB. Normal — not a bug.

## Download, share, install

When the build finishes, EAS prints a download link and QR code
(also under expo.dev → your project → Builds).

- Share that link/QR with testers. EAS artifact links expire
  (about 30 days) — download the `.apk` file yourself and keep a copy
  if you want a permanent file to share.
- On Android: open the link, download the APK, tap to install.
  Android will ask to allow **Install unknown apps** for the browser —
  allow it for this install. Play Protect may warn because it's not from
  Play Store; choose **Install anyway** for your own build.

## Test checklist on a real phone (mobile data, not home Wi-Fi)

1. Splash: yellow, items fly into pink S logo.
2. Login as demo buyer / demo seller (same demo accounts as web).
3. Home: black 2-column product tiles, 10 products with images.
4. Seller pins an item → buyer opens live room → Bid button works,
   currency estimate shows below ₹ amount.
5. End show → ENDED everywhere.
6. Camera: seller Allow camera & go live → buyer sees seller video.
   **This needs LiveKit Cloud**: backend `LIVEKIT_URL` in Railway must be
   the `wss://...livekit.cloud` URL (with matching API key/secret).
   A local `ws://localhost:7880` only works on your own computer —
   other phones will get product image fallback, no seller video.

## Honest limits before sharing widely

- Demo accounts and demo payment mode are public to anyone with the APK.
  Fine for prototype testing; change/remove demo + admin accounts and turn
  off demo payment mode before real users or real money.
- Free hosting sleeps when idle: first open after a break can take
  ~30–60 seconds while Railway wakes. Live traffic keeps it awake.
- `AUTO_SEED_DEMO` must be `false` in Railway after first seed, or every
  backend restart resets the demo show.
- Play Store later needs the `production` profile (app-bundle/AAB) and a
  Google Play developer account — not needed for direct APK sharing.
- iOS is not covered by this APK; iPhone needs TestFlight/App Store.

## Updating later

Bump `version` and `android.versionCode` in `app.json`, then rerun:

```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
eas build --platform android --profile preview
```

Same package name + same keystore = installs over the old APK.

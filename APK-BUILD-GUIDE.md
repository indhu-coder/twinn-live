# Twinn Live — Android APK + shareable link guide

Goal: build an installable Android APK and share a download link anyone can open.

## ⚠️ Read this first: the backend must be hosted

An APK on someone else's phone **cannot reach your laptop**. Today the app points at
`http://localhost:8000`, which on another phone means *that phone itself* — login,
bidding, chat, and live video would all fail.

Before sharing an APK (or a web link), these must run on a public server with HTTPS/WSS:

| Piece | Why | Hosting options |
|---|---|---|
| FastAPI backend (`app.main:app`) | API + auction WebSockets | Railway, Render, Fly.io, or a VPS (Hetzner/DigitalOcean) with Docker |
| MySQL 8 | Users, shows, items, orders | Railway/Render managed MySQL, PlanetScale-style, or VPS |
| Redis | Auction state, bidding, Celery broker | Upstash, Railway/Render Redis, or VPS |
| Celery Worker + Beat | Settlement, expiry dispatch | Same host as backend (second process/service) |
| LiveKit server | Seller camera / buyer video | **LiveKit Cloud** (easiest, has free tier) or self-hosted LiveKit on a VPS |

Backend env vars to set on the host (never in the app): `DATABASE_URL`, `REDIS_URL`,
`JWT_SECRET` (new strong value), `LIVEKIT_URL` (e.g. `wss://your-project.livekit.cloud`),
`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `PAYMENTS_DEMO_MODE` (demo only — never true
with real payments), payment keys if/when real. Run `alembic upgrade head` and
`python -m scripts.seed_demo` against the hosted DB once.

Requirements for the hosted backend:
- **HTTPS** for the API and **WSS** for WebSockets/LiveKit. Android blocks cleartext
  `http://`/`ws://` in release builds, and browsers block mixed content.
- CORS must allow your web origin if you also deploy the web build.
- The app reads only two public values (see `mobile/.env.example`):
  `EXPO_PUBLIC_API_URL=https://api.twinn.live` and `EXPO_PUBLIC_WS_URL=wss://api.twinn.live`
  (replace `api.twinn.live` with your real hosted domain). These are baked in at
  build time — changing them means rebuilding the APK.

## App identity (already configured)

- `mobile/app.json`: Android package + iOS bundle ID are **`live.twinn.app`**,
  `versionCode: 1`, camera/mic permissions and the LiveKit plugin kept.
- ⚠️ The package name is **permanent** once the app is published/shared widely —
  changing it later makes Android treat it as a different app. Confirm
  `live.twinn.app` (or pick another, e.g. `com.indhumathy.twinnlive`) before the
  first shared build.
- `mobile/eas.json` profiles: `development` (dev-client APK, emulator URLs),
  `preview` (**shareable APK**, internal distribution), `production` (AAB for
  Play Store, auto-incrementing version).

## Build the APK (Windows PowerShell)

```powershell
# 1. Create a free Expo account at https://expo.dev/signup, then:
npm install -g eas-cli
cd D:\Twinn.live\whatnot-commercial\mobile
eas login

# 2. Link the project (creates the EAS project ID in app.json):
eas build:configure

# 3. Point the app at your HOSTED backend.
#    Option A — edit the "preview" profile env in eas.json, or
#    Option B — store them in EAS (recommended, survives repo changes):
eas env:create --name EXPO_PUBLIC_API_URL --value https://api.twinn.live --environment preview
eas env:create --name EXPO_PUBLIC_WS_URL --value wss://api.twinn.live --environment preview

# 4. Build the shareable APK:
eas build -p android --profile preview
```

First build asks about generating an Android keystore — choose **"Generate new
keystore"** and let EAS manage it. That keystore signs every future update;
**back it up** (`eas credentials`) — losing it means you can never update the
installed app, only ship a new package name.

## Share the link

- When the build finishes, EAS prints a build page URL like
  `https://expo.dev/accounts/<you>/projects/twinn-live/builds/<id>` with a
  **Download APK** button and a QR code. Share that link (WhatsApp, etc.).
- The APK download link from EAS expires after a while (build artifacts are
  retained for a limited time on free plans). For a permanent link, download the
  `.apk` and host it yourself (your website, Google Drive with public link,
  GitHub Releases, or Netlify static file) and share that URL instead.
- Installing: Android will warn about installing from unknown sources — the user
  must allow "Install unknown apps" for their browser/Files app once, then tap
  the APK. This is normal for direct APKs; only Play Store installs skip it.

## Updating the app later

1. Bump `version` in `app.json` (e.g. `1.0.1`) and `android.versionCode`
   (e.g. `2`) — Android refuses to install an update with the same/lower
   versionCode. (`production` profile auto-increments; `preview` is manual.)
2. `eas build -p android --profile preview` again, share the new link.
   Same package name + same keystore = installs over the old version.

## Faster alternative: shareable web link (no install)

You already have a Netlify account. The Expo web build is the fastest way to give
everyone a link:

```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
$env:EXPO_PUBLIC_API_URL="https://api.twinn.live"
$env:EXPO_PUBLIC_WS_URL="wss://api.twinn.live"
npx expo export --platform web
# Deploy the generated dist/ folder to Netlify (drag-and-drop or CLI),
# with a SPA redirect rule: /*  /index.html  200
```

Everyone opens the Netlify URL on any phone/browser — no APK, no install warnings,
updates are instant. It still needs the hosted backend above. Camera publishing
works in mobile Chrome over HTTPS; the native APK is better for a real app feel
and Play Store later.

## Honest limits

- **EAS free tier:** builds queue behind paid users (can take a while at peak),
  limited build minutes/month. Fine for prototype sharing.
- **APK size:** React Native + LiveKit WebRTC makes a large APK (tens of MB,
  often 80–150 MB). Normal for this stack; the Play Store AAB is smaller per device.
- **Play Store:** needs the `production` AAB profile, a Google Play developer
  account (one-time $25), store listing, privacy policy, and review. Direct APK
  sharing needs none of that but triggers the unknown-sources warning.
- **iOS:** no equivalent direct-install link without TestFlight/App Store and an
  Apple developer account ($99/yr). The web link covers iPhone users meanwhile.
- **Demo mode:** with `PAYMENTS_DEMO_MODE=true` and demo accounts, anyone with the
  link can log in as demo seller/buyer. Fine for a prototype demo; turn it off and
  remove demo seeding before real users/payments.

# ShopOn — Publish Checklist (APK share vs Play Store)

Last prepared: 2026-12-21. App: **ShopOn** (`live.twinn.app`), version **1.0.1**,
Android `versionCode` **2** (iOS `buildNumber` 2), in `mobile/app.json`.
Backend baked into shared builds: `https://twinn-live-api-production-f2d13016.up.railway.app`
(API) and `wss://twinn-live-api-production-f2d13016.up.railway.app` (websockets),
set per-profile in `mobile/eas.json`. `EXPO_PUBLIC_*` values are visible to anyone
with the APK — never put a secret, key, or password in them.

> **Do not publish yet until the hosted backend is confirmed current and realtime
> works.** The old Upstash database exhausted its free quota on 2026-12-21.
> Chosen fix: create a **new free Upstash database**, point Railway `REDIS_URL`
> at it (value only in Railway, never chat/git), keep `REDIS_MODE=redis`, and
> deploy the adaptive-polling backend so idle burn drops ~60x and the new
> quota lasts. Verify `/health` shows `redis_mode: redis`, `redis_status: ok`,
> `/api/shows` viewer_count numeric, and a real two-phone bid before sharing.

## 1. Pick a route

| | Direct APK share (now) | Play Store (later) |
|---|---|---|
| Build profile | `preview` → APK, internal distribution | `production` → AAB (`app-bundle`), store distribution |
| Command | `eas build --platform android --profile preview` | `eas build --platform android --profile production` |
| Who can install | Anyone with the file/link; they must allow "install unknown apps" and may see a Play Protect warning | Anyone via Play; updates automatic |
| Cost / review | Free, no review | Play developer account (one-time US$25), identity verification, app review |
| Updates | Send a new APK each time; must be signed with the **same key** and a **higher `versionCode`** to install over the old one | Upload a new AAB with a higher `versionCode`; staged rollout possible |
| Good for | Demo, testers, portfolio/interview sharing | Public launch with real users |

Recommendation for the prototype: **direct APK first**. Move to Play only when
payments, moderation, privacy policy, and support are real (see §4–§6).

## 2. Build preflight (both routes)

- [ ] `cd mobile && npm ci` succeeds clean (`.npmrc` sets `legacy-peer-deps=true`;
      keep it — LiveKit peer deps need it). EAS builds pin **Node 20.18.0** in
      every profile in `eas.json`; use Node 20 locally too if a local build or
      `expo` command behaves differently from EAS.
- [ ] `npx expo config --type public` shows name ShopOn, version 1.0.1,
      package `live.twinn.app`, and the Railway URLs — **not** `localhost:8000`,
      `10.0.2.2`, or a LAN IP. (The `development` profile deliberately points at
      the emulator alias `10.0.2.2:8000`; never share a development build.)
- [ ] First EAS build on a fresh checkout: run `eas init` / log in with the Expo
      account that owns the project so `extra.eas.projectId` is written to
      `app.json` by EAS itself. Commit that change; do not hand-invent a project ID.
- [ ] Permissions stay minimal — declared in `app.json`: `CAMERA`,
      `RECORD_AUDIO`, `READ_MEDIA_IMAGES` (listing photos), with matching
      iOS usage strings and image-picker permission text. Plugins (LiveKit,
      Expo) add normal ones at prebuild (internet, network state, audio
      settings, Bluetooth for headsets). After the first production build,
      check the merged manifest / Play Console permission list and remove
      anything you cannot explain in one sentence.
- [ ] Assets verified 2026-12-21: `assets/icon.png`, `assets/adaptive-icon.png`,
      and `assets/splash-icon.png` all exist at **1024×1024** PNG;
      `assets/favicon.png` is 196×196. Adaptive foreground art sits inside the
      safe zone on the `#ff0f7b` background; splash is `contain` on `#ffd400`.
      Icon corners are transparent (rounded-square art) — fine on Android; for
      the Play listing export a flattened **512×512** version (see §5).
- [ ] No `.env`, keystore, or credential file is inside the project zip/repo
      being shared, and none is committed.

## 3. Signing keystore — back it up before first share

- [ ] EAS managed credentials are fine: let EAS generate the Android keystore on
      first build. Then immediately run `eas credentials` (Android → production)
      and download a backup of the keystore + record its alias/passwords in a
      password manager — **not** in chat, not in the repo, not only on one laptop.
- [ ] Direct APK: every update must use the same keystore or testers must
      uninstall first (losing local data). Losing the keystore = a new app
      identity for sideloaded users.
- [ ] Play: enrol in **Play App Signing** (default for new apps). Google holds
      the app signing key; your EAS keystore becomes the upload key, which
      Google can reset if lost — still back it up.
- [ ] Never share the keystore file with testers; they only need the APK.

## 4. Demo accounts & prototype warnings (before any public build)

- [ ] Seeded demo buyer/seller accounts exist on the hosted backend and demo
      payments move **no real money**. Before a public/Play build: remove or
      rotate demo account passwords, keep `AUTO_SEED_DEMO=false` on Railway,
      and make sure the admin account password is set only via the Railway
      `ADMIN_PASSWORD` variable (never in code, chat, or the APK).
- [ ] Do not print demo credentials in the store listing, screenshots, or APK
      share message. For Play review, put a working test login in Play Console →
      App access ("All functionality is available with login" + credentials for
      reviewers only), and make sure that account can reach a live show.
- [ ] Label prototype behaviour honestly in-app and in the listing (demo
      payments, no real shipping/carrier integration, giveaways are promotional
      demos). Real-money auctions, giveaways, and selling to the public trigger
      Play commerce/payments policy, tax, consumer-protection, and possibly
      gambling-adjacent rules — get those sorted before charging anyone.
- [ ] User-generated content (chat, listings, live video) on Play needs
      moderation/reporting/blocking and a contact email that is actually read.

## 5. Play Store route only

- [ ] Developer account: one-time US$25, identity verification, and a payments
      profile if the app ever charges. New **personal** accounts must also run a
      closed test (currently 12 testers opted in for 14 days) before production
      access — check the current rule in Play Console when you register, as
      Google changes it.
- [ ] `eas submit --platform android --profile production` is preconfigured to
      the **internal** track as a **draft** (`submit.production.android` in
      `eas.json`) so an accidental submit cannot go public. Promote manually in
      Play Console after testing.
- [ ] Store listing: app name (ShopOn), short description (≤80 chars), full
      description, category (Shopping), contact email, **512×512** icon,
      **1024×500** feature graphic, and at least 2 phone screenshots
      (recommend 4–8, 9:16, real screens: home feed, live room with bidding,
      seller studio, orders — no demo passwords or personal data visible).
- [ ] Privacy policy: a public URL (not a login page) covering account email,
      profile/listing photos, camera/mic use for live shows, chat content,
      purchase/order history, and how to request deletion. The same URL goes in
      Play Console and should be linked in-app.
- [ ] Data safety form: declare what is collected/shared (account info, photos,
      user content, purchase history), that data is encrypted in transit
      (HTTPS/WSS), whether users can request deletion, and camera/mic as
      used for live streaming. Answers must match the privacy policy and the
      actual backend — reviewers do compare.
- [ ] Content rating questionnaire, target audience (not children, given
      commerce/chat/live video), ads declaration, and app-access declaration.
- [ ] First release: internal track → closed test → production with staged
      rollout (e.g. 10% → 50% → 100%), watching crashes/ANRs in Play Console.

## 6. Test on mobile data before sharing (both routes)

- [ ] Install the exact APK/AAB-derived build on a real phone, **Wi-Fi off**,
      mobile data only — this is the test that catches localhost/LAN URLs,
      cleartext-HTTP blocks, and websocket failures.
- [ ] Two phones, two accounts: seller goes live (camera + mic permission
      prompts appear once, buyer sees/hears the seller), buyer bids, timer and
      winner settle, order appears for both sides, chat works both ways.
- [ ] Deny camera/mic/photos once and confirm the app explains instead of
      crashing; re-allow from Settings and confirm it recovers.
- [ ] Background/foreground the app mid-show; switch Wi-Fi ↔ mobile data
      mid-bid; confirm reconnect or a clear error, not a frozen screen.
- [ ] Fresh install vs upgrade-over-previous-APK both work; login persists.
- [ ] Check the hosted backend while testing: `/health` OK, viewer counts and
      bids updating (Redis path — see §7), no 404s on account/seller endpoints.

## 7. Backend limits that affect publishing

- [ ] **Redis primary:** realtime state lives in the new Upstash database
      (`REDIS_MODE=redis`). Adaptive dispatcher polling protects the free
      quota. In-process memory (`REDIS_MODE=memory/auto` fallback) exists only
      as an emergency single-instance fallback: state is per-process, lost on
      restart, and breaks with 2+ replicas — do not publish on it.
- [ ] Free tiers sleep/limit: first request after idle may be slow; quota
      exhaustion degrades realtime silently (pages load, bids don't). Check
      Upstash/Railway usage before a demo day, not during it.
- [ ] Keep the backend API backward-compatible with the APK already in testers'
      hands — sideloaded users update slowly, so a breaking API change strands
      every old APK at once.

## 8. Versioning & rollback

- [ ] Every shared build: bump `version` (user-visible, e.g. 1.0.1 → 1.0.2) **and**
      `android.versionCode` (+1, never reuse) in `mobile/app.json`; keep iOS
      `buildNumber` in step. `appVersionSource` is `local` and production
      `autoIncrement` is off, so `app.json` is the single source of truth —
      EAS will not bump it for you.
- [ ] Tag/record which commit + versionCode each shared APK/AAB came from, and
      keep the previous APK file. Rollback for direct share = re-send the
      previous APK, but Android will not install a lower `versionCode` over a
      newer one — testers must uninstall first. Prefer shipping a fixed build
      with a higher `versionCode`.
- [ ] Play rollback = halt the staged rollout in Play Console; you cannot
      re-release an old `versionCode`, so a rollback release is still a new
      build with a higher `versionCode` containing the old code.
- [ ] Backend rollback: keep the previous Railway deployment ready to redeploy,
      and never roll the backend back past a database migration the current
      APK depends on without checking both directions.

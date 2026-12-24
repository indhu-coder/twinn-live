# ShopOn v1.0.11 — camera off/on clean, diagnostics hidden (apply this one)

Supersedes v1.0.10. Frontend only — no backend change, no migration.
Skeleton screens, Assistant chatbot, themes, recommendations,
custom loader and all flows preserved.

## Bug fixed
After switching camera off, users saw:
"Cancelled publication by calling unpublish" plus a diagnostics
line (api/livekit host, issuer, identity, room, grants).

Root cause: turning camera off while its publication was still
pending makes LiveKit reject that pending publish with that
message, and the error path rendered the raw SDK text + the
developer diagnostics summary on screen.

## What changed
- Diagnostics are developer-console only now. No api/livekit host,
  issuer, identity, room or grant text, and no "Copy diagnostics"
  button, anywhere in the UI — seller, buyer, web or native.
  Token-endpoint URLs are also out of error messages.
- Intentional camera/mic off and Stop never show an error:
  the cancelled-publication rejection is recognised and treated
  as the off succeeding.
- Web: camera/mic toggles use LiveKit setCameraEnabled /
  setMicrophoneEnabled (clean unpublish/republish of only that
  track), guarded against double-taps, state read back from
  LiveKit. Mic is independent: camera off keeps mic live.
- Native: same guarded toggles; muted camera shows the product
  fallback with "Seller camera is paused" for buyers, never a
  frozen/black frame.
- Truthful seller status: "● Live to buyers" only when camera is
  publishing; camera off + mic on = "● Live audio to buyers —
  camera off, buyers see the product"; both off = "Connected —
  camera and microphone off". Reconnect restores the real state.
- Buyer: seller camera off/paused/stopped falls back to product
  image; no error chip for intentional off; Reconnect only on
  real connection failure, with plain-word messages.
- Footer ShopOn v1.0.11, versionCode/buildNumber 12.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial`, replace files.
2. `git status --short` — expect changed: `APPLY-THIS-ONE.md`,
   `mobile/app.json`, `mobile/src/livekitDiagnostics.ts`,
   `mobile/src/components/LiveCamera.web.tsx`,
   `mobile/src/components/LiveKitStage.native.tsx`,
   `mobile/src/screens/LiveRoomScreen.native.tsx`,
   `mobile/src/screens/AccountScreen.tsx`.
   Plus any v1.0.10 files not yet committed. No `.env`,
   no dump.rdb / celerybeat files.
3. Commit, push. No Railway change needed (frontend only).
   Netlify builds stopped for credits — manual deploy only.
4. Verify two windows (seller + buyer, dark + light):
   seller Allow camera → Live to buyers; Camera off → no error,
   no diagnostics, buyer sees product, mic still live;
   Camera on → buyer video returns; mic mute/unmute independent;
   Stop → buyer product, no error. Repeat in APK after EAS build.
5. APK: `cd mobile`, `npm install --legacy-peer-deps`,
   `eas build --platform android --profile preview`, uninstall
   old, footer v1.0.11, seller Allow/Go Live, camera off/on,
   buyer Watch sees paused product then video back.

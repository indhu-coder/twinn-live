# ShopOn v1.0.6 — Expo SDK 54 upgrade + iOS Safari camera fixes

Supersedes v1.0.5 package. Unzip over D:\Twinn.live\whatnot-commercial, replace all.

## Why
APK camera still closed the app on CMF Phone 1 / Android 16 (Expo SDK 52 / RN 0.76
predates Android 16 + 16 KB page readiness). Netlify link worked on desktop browser
but not iPhone.

## Changes
- Expo SDK 52 -> 54, React Native 0.76.9 -> 0.81.5, React 18.3.1 -> 19.1.0,
  expo-router 4 -> 6, reanimated 3 -> 4.1 + react-native-worklets, gesture-handler
  2.28, screens 4.16, safe-area 5.6, image-picker 17, constants 18, linking 8,
  react-native-web 0.21, TypeScript 5.9. New Architecture explicitly on.
- LiveKit trio unchanged coherent: @livekit/react-native 2.12.0, expo-plugin 1.1.0,
  webrtc 144.1.2, livekit-client 2.26.3. @config-plugins/react-native-webrtc
  10.0.0 -> 13.0.0 (the SDK 54-matching version).
- EAS/Netlify Node 20.18/20 -> 22 (SDK 54 needs Node >= 20.19.4).
- Version 1.0.6, Android versionCode 7, iOS buildNumber 7, footer "ShopOn v1.0.6".
- iOS Safari web camera: publish H.264 instead of VP8 default (Safari decode),
  adaptiveStream off (hidden video element kept the track paused on iOS),
  playsinline/webkit-playsinline attributes set on attach, audio element no
  longer display:none, buyer failure now shows error + diagnostics + Reconnect,
  in-app-browser (WhatsApp/Instagram) camera-blocked message tells user to
  open in Safari.

## IMPORTANT Netlify iPhone step (separate from code)
twinn-live.netlify.app still returns 401 Private from outside. Desktop works
because that browser is logged into Netlify; iPhone is not. Fix:
Netlify project -> Project configuration -> General -> Visitor access ->
Project visibility -> Public. Then Deploys -> Clear cache and deploy.
iPhone: open link in Safari (not WhatsApp/Instagram built-in browser),
allow camera for seller; buyer needs no camera permission.

## Apply / build
git status should show exactly these modified files, no .env:
APPLY-THIS-ONE.md, netlify.toml, mobile/app.json, mobile/eas.json,
mobile/package.json, mobile/package-lock.json, mobile/tsconfig.json,
mobile/src/components/LiveCamera.web.tsx, mobile/src/screens/AccountScreen.tsx
Commit, push. Railway unchanged (backend untouched). Netlify redeploys web.
APK:
  cd D:\Twinn.live\whatnot-commercial\mobile
  npm install --legacy-peer-deps
  eas build --platform android --profile preview
Uninstall old ShopOn, install new, footer must read ShopOn v1.0.6.
Test order: buyer product tap -> room/bid/chat -> Watch seller video;
seller Go Live -> Allow camera -> Live to buyers; mobile data Wi-Fi off.

## Honest limits
Verified remotely: clean install, tsc (only pre-existing LiveFeedScreen
platform-module error), Expo web export, Android prebuild config generation.
Native camera crash cannot be verified from here. If v1.0.6 still closes on
camera tap, capture: exact tap, adb shell getconf PAGE_SIZE, and
adb logcat FATAL/SIGSEGV lines. Next step then is LiveKit 3.x / webrtc 150
trio upgrade together (never webrtc alone).

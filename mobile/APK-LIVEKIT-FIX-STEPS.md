# ShopOn APK LiveKit fix

Cause: @livekit/react-native-expo-plugin 1.2.0 requires @livekit/react-native ^3.2.0 + webrtc ^150.2.0, but project had 2.12.0 + 144.2.0 — Gradle Kotlin compile failed.
Fix: pinned coherent Expo 52 / RN 0.76 set — plugin 1.1.0 (supports react-native ^2.1 || ^3.0), @livekit/react-native 2.12.0, @livekit/react-native-webrtc 144.2.0, livekit-client ^2.19.0. Exact pins prevent drift. package-lock.json changed — keep the new lockfile, do not delete it.

Apply:
1. Unzip over D:\Twinn.live\whatnot-commercial
2. PowerShell:
   cd D:\Twinn.live\whatnot-commercial\mobile
   npm install --legacy-peer-deps
   eas build --platform android --profile preview
3. If Gradle still fails, paste lines starting with `e:` from Run gradlew log (the actual Kotlin errors above FAILURE).

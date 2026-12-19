# ShopOn APK WebRTC namespace fix

Cause: @livekit/react-native-webrtc 144.2.0 switched Android to the prefixed
`livekit.org.webrtc` fork (android-prefixed AAR), while @livekit/react-native
2.12.0 Kotlin imports `org.webrtc.*`. That mismatch failed
`:livekit_react-native:compileReleaseKotlin`.

Fix: pin @livekit/react-native-webrtc to exact 144.1.2 (non-prefixed
`org.webrtc`, peer range ^144.1.2 satisfied). Keep exact pins:
react-native 2.12.0, expo-plugin 1.1.0, webrtc 144.1.2.

Steps:
1. Unzip over D:\Twinn.live\whatnot-commercial
2. cd D:\Twinn.live\whatnot-commercial\mobile
3. npm install --legacy-peer-deps
4. eas build --platform android --profile preview

Keep the new package-lock.json. Do not upgrade webrtc to 144.2+ without
upgrading @livekit/react-native to the matching prefixed line.

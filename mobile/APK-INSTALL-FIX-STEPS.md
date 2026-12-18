# EAS Android "Install dependencies" fix

Cause: `@livekit/react-native-expo-plugin@1.2.0` wants peer
`@livekit/react-native@^3.2.0` / webrtc `^150`, project has `2.12.0` / `144`.
Plain `npm ci` (what EAS runs) fails with ERESOLVE. Local installs worked
because `--legacy-peer-deps` was passed manually; EAS needs it in the project.

Fix in this zip:
- `mobile/.npmrc` with `legacy-peer-deps=true` (EAS upload includes it)
- `mobile/eas.json` pins Node `20.18.0` for every build profile

## Apply + rebuild
1. Unzip over `D:\Twinn.live\whatnot-commercial`
   (creates `mobile\.npmrc`, updates `mobile\eas.json`)
2. No git commit needed — EAS uploads your local project folder.
3. Rebuild:
   ```powershell
   cd D:\Twinn.live\whatnot-commercial\mobile
   eas build --platform android --profile preview
   ```
4. If it still fails in Install dependencies: open the build link,
   expand **Install dependencies**, copy the last 30 lines and send them.
   Do not delete `package-lock.json` — it is in sync with `package.json`.

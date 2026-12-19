# Apply this one — ShopOn cumulative 2026-12-19 viewer-token audit

Supersedes livekit-diagnostics and every earlier zip. Apply ONLY this one.
Includes everything before (publish fix, compact live room, reference
layout, overlay fix, notifications/avatar/admin, auto-migrate/seed,
admin lockdown, APK config + LiveKit/WebRTC pins).

## What changed
Seller camera works while buyer viewer join gets invalid token 401.
Host/viewer tokens were decoded and compared: same issuer, room,
roomJoin, canSubscribe, expiry; viewer differs only by
canPublish=false, canPublishData=false, no canPublishSources, and
identity role. That is LiveKit's documented subscribe-only shape.

Defensive viewer-token cleanup in this package:
- Participant identity separators changed from colons to hyphens:
  user-host-nonce / user-viewer-nonce.
- hidden=false and recorder=false are explicit for both roles.
- Diagnostics line now also shows canSubscribe, canPublishData,
  sources, and idColon=yes/no, so seller and buyer lines can be
  compared field-for-field. No token/key/secret is shown.

## Apply
1. Close Expo. Unzip over D:\Twinn.live\whatnot-commercial
   (overwrite when asked; do not extract into a nested folder).
2. git status must list at least:
   backend/app/livekit.py
   backend/tests/test_livekit.py
   mobile/src/livekitDiagnostics.ts
   If clean, the zip went to the wrong/nested folder.
3. git add backend mobile
   git commit -m "viewer token identity cleanup"
   git push
   Wait Railway deployment Success. No .env in git status.
4. Start Expo in the SAME PowerShell window where env is set:
   cd D:\Twinn.live\whatnot-commercial\mobile
   $env:EXPO_PUBLIC_API_URL="https://twinn-live-api-production-f2d13016.up.railway.app"
   $env:EXPO_PUBLIC_WS_URL="wss://twinn-live-api-production-f2d13016.up.railway.app"
   npx expo start --web --clear
5. Hard-refresh both windows, fresh login seller + buyer.
   Seller must show "Live to buyers" (preview alone does not prove
   publishing or credentials). Then buyer Reconnect video.
6. If buyer still 401: tap Copy diagnostics on BOTH seller and
   buyer and paste both lines. They must match on api=, livekit=,
   iss= prefix/len, room suffix; differ only role/canPublish/
   canPublishData/sources/identity suffix. idColon must be no.
   Any api/livekit/iss mismatch means the two windows are not using
   the same backend/LiveKit project, regardless of preview working.
7. APK: cd mobile, npm install --legacy-peer-deps,
   eas build --platform android --profile preview.

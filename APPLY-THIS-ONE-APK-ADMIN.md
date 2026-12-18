# ShopOn — apply this one (APK LiveKit fix + admin lockdown)

This single zip replaces the separate admin-lockdown, APK install-fix,
APK build-prep, and APK LiveKit-fix zips. They touch different folders
(backend vs mobile), so nothing overwrites anything else. Apply only
this one, in this order:

## 1. Unzip
Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite when asked).
Keep the new `mobile\package-lock.json` — do not delete it.

## 2. Lock down admin BEFORE sharing the APK
```powershell
cd D:\Twinn.live\whatnot-commercial
git status
```
No `.env` in the list — if you see one, stop.
```powershell
git add .
git commit -m "Admin lockdown + APK LiveKit fix"
git push
```
Railway → twinn-live-api → Variables:
- Add `ADMIN_PASSWORD` = a new strong password you invent.
  Never send it in chat or a screenshot.
- Set `AUTO_SEED_DEMO` = `false` (stops demo reset on every restart).
- `AUTO_MIGRATE` stays `true`.
Deploy, wait for Success. Verify:
- `/health` shows `admin_sync: "active"`
- Admin login works with the new password, fails with the demo password.

## 3. Build the APK
```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
npm install --legacy-peer-deps
eas build --platform android --profile preview
```
Preview profile already points at the hosted Railway backend
(https/wss), ShopOn name/icon, package `live.twinn.app`.

## 4. Test before sharing
Install on your phone, turn Wi-Fi OFF (mobile data), check:
splash → login → 10 products → open live → bid.
Seller camera on other phones also needs the LiveKit Cloud address
in the backend; products, bidding and chat work regardless.

If Gradle still fails, paste the `e:` Kotlin lines just above
`FAILURE:` in the Run gradlew log.

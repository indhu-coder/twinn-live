# ShopOn cumulative — account sections (2026-12-19)
Supersedes minimal-viewer-grant zip. Apply ONLY this one. Camera/live/token fixes included.

## What changed
Account black page (profile header, View Profile, Sell in Seconds, Referrals/Rewards, full menu, Help & Legal, Sign out), Profile (cover/avatar, followers/following, Messages/Edit profile, Shop/Shows/Reviews/Clips), Edit profile (cover/avatar, display name, username, bio), Payments & Shipping, Add Payment Method (prototype, no card stored), Addresses + Add Address form, Notification Settings (buyer/seller/general toggles + live email/SMS).
Backend: username/bio/cover_url/notification_prefs, user_addresses table, migration 0008, /api/account/profile + addresses endpoints.

## Apply
1. Close Expo. Unzip over D:\Twinn.live\whatnot-commercial (overwrite).
2. PowerShell there: git status — must list backend/app/account.py, backend/app/auth.py, backend/app/models.py, backend/app/main.py, backend/alembic/versions/0008_account_sections.py, mobile/src/screens/AccountScreen.tsx, ProfileScreen.tsx, EditProfileScreen.tsx, PaymentsShippingScreen.tsx, AddPaymentMethodScreen.tsx, AddressesScreen.tsx, AddAddressScreen.tsx, NotificationSettingsScreen.tsx, mobile/src/components/AccountChrome.tsx, mobile/app/profile.tsx (+ other new routes). No .env listed — if it is, STOP.
3. git add backend mobile; git commit -m "account sections"; git push. Railway auto-migrates (AUTO_MIGRATE=true) — wait deployment Success, health ok.
4. Expo same PowerShell: set EXPO_PUBLIC_API_URL / EXPO_PUBLIC_WS_URL to Railway, npx expo start --web --clear. Hard-refresh, fresh login.
5. Verify: Account tab black layout, View Profile, Edit profile save username/bio, Add Address save, Notification toggles save, Payments & Shipping. Camera still live both sides.
6. APK: cd mobile; npm install --legacy-peer-deps; eas build --platform android --profile preview.

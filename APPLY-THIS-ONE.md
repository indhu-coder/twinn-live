# ShopOn v1.0.13 — listing photo auto-fill (apply this one)

Supersedes v1.0.12 IPA package. Includes everything before it
(themes, loader, skeleton, chatbot, recommendations, camera-off
fix, IPA config). Do not apply older packages after this one.

## What's new
- Seller Studio listing editor: capture/upload a product photo and
  **title + description auto-populate**, category too if empty.
- Fully editable: tap the title/description fields and type over.
- **Regenerate suggestion** button for another wording.
- Never overwrites text you typed: if title/description already
  have your words, you get "Use suggestion (replace mine)" /
  "Keep mine" — your call.
- Honest basis + confidence shown (high/medium/low). This is free
  local heuristics — photo filename keywords, dominant colour
  sampled in browser, category rules, condition/type templates.
  It is NOT AI vision; check brand/size/condition before saving.
  Camera captures (no filename) use colour + templates, so expect
  low/medium confidence and edit the title.
- Optional future vision hook: set `EXPO_PUBLIC_LISTING_VISION=on`
  only after a backend `POST /api/shows/listing-suggest` exists.
  No key in the app; failure falls back to local suggestion.
- Footer **ShopOn v1.0.13**, versionCode/buildNumber 14.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial`, replace files.
2. `git status` — expect changed vs v1.0.12:
   `APPLY-THIS-ONE.md`, `mobile/app.json`, new
   `mobile/src/listingSuggest.ts`,
   `mobile/src/components/ListingPhotoCapture.tsx`,
   `mobile/src/screens/SellerStudioScreen.tsx`,
   `mobile/src/screens/AccountScreen.tsx`
   (+ any uncommitted earlier files). No `.env`, no dump/celerybeat.
3. Commit, push. Netlify manual deploy only (builds stopped).
4. Verify: Seller Studio → Add listing → Upload a photo named like
   `nike-red-shoes.jpg` → title/description fill, edit them,
   Regenerate, type your own title then add another photo →
   suggestion asks before replacing. Dark + light.
5. APK: `cd mobile`, `npm install --legacy-peer-deps`,
   `eas build --platform android --profile preview`, uninstall old,
   footer v1.0.13, camera capture auto-fill test.

Prepared remotely; not tested on your machine/phone.

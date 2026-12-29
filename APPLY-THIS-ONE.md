# ShopOn v1.0.14 — AI photo identification + seller categories (apply this one)

Supersedes v1.0.13. Includes everything before it (themes, loader,
skeleton, chatbot, recommendations, camera-off fix, IPA config).
Do not apply older packages after this one.

## What's new
- **Real AI identification:** capture/upload a product photo in
  Seller Studio and the backend asks Gemini vision what it is.
  A book is identified as a book — cover title/author read when
  legible, category **Books**, proper description from visible
  facts only. No invented brand/author/size/condition.
- **Fake lines removed:** no more "Featured Product",
  "Live auction Pick", "[edit to add]". If AI is unavailable or
  unsure, title/description stay blank with an honest message
  (only a meaningful photo filename may fill the title).
- **Seller custom categories:** sample categories (Collectibles,
  Sneakers, Watches, Fashion, Electronics, Home & Living, Books)
  are starting suggestions only, not a limit. Type any new name
  (Toys, Jewellery, Plants…) in the Category field and tap
  **Add category** — it saves to your categories, reappears in
  future listings, and buyers get a filter tab once products use
  it. AI may also propose a new category; you confirm/edit it
  before saving. Saving a listing also saves its category.
- Suggestion stays fully editable; typed text is protected
  ("Use suggestion (replace mine)" / "Keep mine").
- Footer **ShopOn v1.0.14**, versionCode/buildNumber 15.
- New backend migration `0011_seller_categories` (seller
  categories table). Hosted Railway runs it on deploy
  (AUTO_MIGRATE already on).

## One-time: free Gemini key (only you can do this)
1. Go to Google AI Studio (aistudio.google.com), sign in,
   **Get API key → Create API key**. Free tier, no card.
   If it asks for billing/card, stop and tell Pepper — do not pay.
2. Railway → your backend service → **Variables** → add
   `GEMINI_API_KEY` = the key. Paste it ONLY in Railway.
   Never paste it in chat, never in the app, never commit it.
3. Optional: `GEMINI_MODEL` (default `gemini-2.5-flash-lite`).
   Only change it if Pepper tells you.
4. Redeploy the Railway service so the new variable + migration
   take effect. Free tier is rate-limited; if the limit is hit,
   the app says so honestly and you type details manually.
   Note: Google's free tier may use sent photos to improve its
   products — product photos only, nothing private.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial`, replace files.
2. `git status` — expect exactly these vs v1.0.13:
   - modified: `APPLY-THIS-ONE.md`, `backend/app/models.py`,
     `backend/app/shows.py`, `mobile/app.json`,
     `mobile/src/components/Recommendations.tsx`,
     `mobile/src/listingSuggest.ts`,
     `mobile/src/recommendations.ts`,
     `mobile/src/screens/AccountScreen.tsx`,
     `mobile/src/screens/SellerStudioScreen.tsx`,
     `mobile/src/shows.ts`
   - new: `backend/alembic/versions/0011_seller_categories.py`,
     `backend/app/listing_suggest.py`,
     `backend/tests/test_listing_vision_categories.py`
   No `.env`, no dump/celerybeat, no keystore. If git shows
   anything else, stop and show Pepper before committing.
3. Commit, push. Railway redeploys backend (migration runs).
   Netlify manual deploy only (builds stopped) if you want the
   iPhone link updated.
4. Browser test (hosted backend):
   ```powershell
   cd D:\Twinn.live\whatnot-commercial\mobile
   $env:EXPO_PUBLIC_API_URL="https://twinn-live-api-production-f2d13016.up.railway.app"
   $env:EXPO_PUBLIC_WS_URL="wss://twinn-live-api-production-f2d13016.up.railway.app"
   npx expo start --web --clear
   ```
   Open http://localhost:8081, hard-refresh, footer v1.0.14.
5. Verify:
   - Seller Studio → Add listing → capture that **book** with the
     cover filling the frame → "Identifying your product…" →
     title/description/category **Books** fill in. Edit anything.
   - Category field → type `Toys` → **Add category "Toys"** →
     chip appears; open another listing → Toys still there.
   - Save a listing in a custom category → buyer Home/Categories
     shows that tab with the product.
   - Type your own title, add another photo → suggestion asks
     before replacing.
6. APK (after browser test passes): `cd mobile`,
   `npm install --legacy-peer-deps`,
   `eas build --platform android --profile preview`,
   uninstall old ShopOn, install new, footer v1.0.14,
   seller Allow camera + buyer Watch test.

## Honest status
Prepared and tested remotely: backend tests with a mocked Gemini
response (book → Books, missing key, provider error, invalid
image, custom category create/dedupe/list), full backend suite,
web export. Real Gemini identification is NOT proven until your
key is in Railway and you capture the book. Not tested on your
machine/phone yet.

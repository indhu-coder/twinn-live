# ShopOn v1.0.15 — Import listing from product URL (apply this one)

Supersedes v1.0.14 and everything before. Apply only this zip.

## What changed
- Seller Studio listing editor: **Import from product URL** — paste a
  product page link (Nike, Amazon, any shop) or a direct image link,
  tap **Import from URL**. Backend safely fetches the page
  (SSRF-guarded: public addresses only, redirects rechecked, size
  limits), extracts the main image + title/price metadata, and Gemini
  identifies the image: photo, title, description, category filled,
  fully editable, typed text protected (Use suggestion / Keep mine).
- Page price is shown as a **Use page price** chip only — never set
  automatically. Tap it or type your own price.
- Honest errors: site blocked / no image found / invalid link say so,
  with manual fallback. No fake details, ever. Page descriptions are
  not copied; description is generated from the image + page title.
- Camera/upload AI identification (book -> Books) and seller custom
  categories from v1.0.14 unchanged. Direct Image URL field unchanged.
- Footer **ShopOn v1.0.15**, versionCode/buildNumber 16.
- No new migration, no new dependency, no new Railway variable
  (GEMINI_API_KEY already added stays as is).

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. `git status --short` must list exactly these 9 files:
   - M APPLY-THIS-ONE.md
   - M backend/app/listing_suggest.py
   - M backend/app/shows.py
   - M mobile/app.json
   - M mobile/src/listingSuggest.ts
   - M mobile/src/screens/AccountScreen.tsx
   - M mobile/src/screens/SellerStudioScreen.tsx
   - ?? backend/app/listing_import.py
   - ?? backend/tests/test_listing_import_url.py
   Nothing else — especially no `.env`, dump, celerybeat or keystore.
   If anything extra shows, stop and report before committing.
3. Stage named files only, commit, push:
   ```
   git add APPLY-THIS-ONE.md backend/app/listing_suggest.py backend/app/shows.py backend/app/listing_import.py backend/tests/test_listing_import_url.py mobile/app.json mobile/src/listingSuggest.ts mobile/src/screens/AccountScreen.tsx mobile/src/screens/SellerStudioScreen.tsx
   git commit -m "product url import v1.0.15"
   git push
   ```
4. Railway redeploys automatically from the push. No variable or
   migration step needed.

## Verify (browser, hosted backend)
```
cd D:\Twinn.live\whatnot-commercial\mobile
$env:EXPO_PUBLIC_API_URL="https://twinn-live-api-production-f2d13016.up.railway.app"
$env:EXPO_PUBLIC_WS_URL="wss://twinn-live-api-production-f2d13016.up.railway.app"
npx expo start --web --clear
```
Open http://localhost:8081, hard-refresh (Ctrl+Shift+R), footer
**ShopOn v1.0.15**. Seller Studio -> new listing -> paste
`https://www.nike.in/nike-react-domain-3/p/29403288` ->
**Import from URL**. Expect: shoe photo, Nike Domain 3 title,
Sneakers category, page-price chip (₹13,995). Then retest book
capture still identifies as Books.

Honest note: verified remotely with mocked fetch + mocked Gemini
(174 backend tests passed, 5 pre-existing Redis errors; web export
ok). Real Nike fetch + Gemini is proven only after this deploy/test —
some sites block datacenter imports; if Nike blocks, the app says so
honestly and manual photo/details still work.

Then APK once: `npm install --legacy-peer-deps` in mobile,
`eas build --platform android --profile preview`, uninstall old
ShopOn, install new, footer v1.0.15, seller Allow camera +
buyer Watch test.

# ShopOn v1.0.16 — URL import fills title + description too (apply this one)

Supersedes v1.0.15 and everything before. Apply only this zip.

## What changed
- Fix: product URL import could list the image only, with title and
  description blank, when AI identification was unavailable (free
  limit / provider error / low signal). The page title was fetched
  and then discarded. Now title, description and category ALWAYS
  fill from the product page when AI is unavailable:
  - Title cleaned from the page ("Buy Nike Domain 3 Low Cricket
    Shoes Online | Nike India" -> "Nike Domain 3 Low Cricket Shoes").
  - Category from product keywords / your own categories
    (cricket shoes -> Sneakers).
  - Description written from page facts only (title, brand, colour
    shown, style, page price) — page description text is never
    copied, size/condition are never invented.
  - The card says where details came from: "Auto-filled from the
    product page" vs "Auto-filled by AI from your photo", with the
    honest reason when AI was unavailable. Everything stays
    editable, typed text protected (Use suggestion / Keep mine).
- AI identification is still tried first and preferred when it works.
- Direct image links: a meaningful file name may fill the title;
  description stays blank for you to type (never invented).
- Page price still shows as a **Use page price** chip only — never
  set automatically.
- Camera/upload AI identification (book -> Books) and seller custom
  categories unchanged.
- Footer **ShopOn v1.0.16**, versionCode/buildNumber 17.
- No new migration, no new dependency, no new Railway variable.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. `git status --short` must list exactly these 7 files:
   - M APPLY-THIS-ONE.md
   - M backend/app/listing_import.py
   - M backend/tests/test_listing_import_url.py
   - M mobile/app.json
   - M mobile/src/listingSuggest.ts
   - M mobile/src/screens/AccountScreen.tsx
   - M mobile/src/screens/SellerStudioScreen.tsx
   Nothing else — especially no `.env`, dump, celerybeat or keystore.
   If anything extra shows, stop and report before committing.
3. Stage named files only, commit, push:
   ```
   git add APPLY-THIS-ONE.md backend/app/listing_import.py backend/tests/test_listing_import_url.py mobile/app.json mobile/src/listingSuggest.ts mobile/src/screens/AccountScreen.tsx mobile/src/screens/SellerStudioScreen.tsx
   git commit -m "url import title description v1.0.16"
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
**ShopOn v1.0.16**. Seller Studio -> new listing -> paste
`https://www.nike.in/nike-react-domain-3/p/29403288` ->
**Import from URL**. Expect ALL of: shoe photo, title
"Nike Domain 3 Low Cricket Shoes", a description (colour/style/
page price when the page provides them), Sneakers category, and
the page-price chip (₹13,995). Then retest book capture still
identifies as Books.

Honest note: verified remotely with mocked fetch + mocked Gemini
(179 backend tests passed, 5 pre-existing Redis errors; web export
ok). Real Nike fetch is proven only after this deploy/test — if
Nike blocks the import entirely, the app says so honestly and
manual photo/details still work.

Then APK once: `npm install --legacy-peer-deps` in mobile,
`eas build --platform android --profile preview`, uninstall old
ShopOn, install new, footer v1.0.16, seller Allow camera +
buyer Watch test.

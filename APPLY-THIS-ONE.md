# ShopOn v1.0.10 — skeleton screens + ShopOn Assistant chatbot (apply this one)

Supersedes v1.0.9. Frontend only — no backend change, no migration.
Address/category recommendations, dark/light themes, custom branded
loader and all flows preserved.

## What changed
- Professional skeleton screens: grey placeholder shapes matching the
  real layout, so content replaces them with no layout shift.
  - Home: product tiles (6) + live-show cards (4) while loading.
  - Categories: category tiles (6).
  - Activity: Purchases / Bids / Sales list rows (4).
  - Account: Addresses list rows (3), Profile shop grid (4).
  - Seller Studio: listings queue rows (4) on first load,
    shipping settings rows (2); post-show Orders rows (3).
- Theme-aware: dark grey shapes on black, light grey on white.
  Subtle shimmer pulse; static if the phone/browser asks for
  reduced motion. Screen readers hear one "Loading …" message,
  never the grey shapes.
- Branded ShopOn loader stays for splash, live feed and buttons
  (login / bid / Go Live) — skeletons are only for lists/grids.
- Refresh/polling never flashes skeletons over existing content;
  they show only on first load with nothing on screen yet.
- ShopOn Assistant chatbot: floating yellow Help button on Home and
  Account opens a chat sheet (dark/light, sleek fonts). Rule-based
  local answers — free, no API key, honestly labelled automated
  help, not a human / general AI. Covers bidding, selling & Go Live,
  camera, giveaways, shipping, account, themes, currency, orders.
  Quick-reply chips, typing indicator, and product recommendations
  from the current demo catalog (try "Recommend sneakers" or
  "Products under ₹1,000") as tappable cards opening the live show.
- Footer ShopOn v1.0.10, versionCode/buildNumber 11.

## Apply
1. Unzip over `D:\Twinn.live\whatnot-commercial`, replace files.
2. `git status --short` — expect changed: `APPLY-THIS-ONE.md`,
   `mobile/app.json`, `mobile/src/theme.ts`,
   `mobile/src/components/Skeleton.tsx` (new),
   `mobile/src/components/HelpChat.tsx` (new),
   `mobile/src/helpBot.ts` (new),
   `mobile/src/screens/HomeFeedScreen.tsx`,
   `mobile/src/screens/CategoriesScreen.tsx`,
   `mobile/src/screens/ActivityScreen.tsx`,
   `mobile/src/screens/AddressesScreen.tsx`,
   `mobile/src/screens/ProfileScreen.tsx`,
   `mobile/src/screens/SellerStudioScreen.tsx`,
   `mobile/src/screens/PostShowOrdersScreen.tsx`,
   `mobile/src/screens/AccountScreen.tsx`.
   Plus any v1.0.9 files not yet committed. No `.env`,
   no dump.rdb / celerybeat files.
3. Commit, push. No Railway change needed (frontend only).
   Netlify builds are stopped to save credits — manual deploy
   only when demoing the iPhone link.
4. Browser verify (dark + light, hard-refresh / slow network):
   Home grey tiles → products with no jump; Categories tiles;
   Activity Purchases rows; Account → Addresses rows;
   Seller Studio → Listings queue rows. Splash + login/bid
   buttons still show the ShopOn branded loader.
   Tap Help (Home + Account): chips answer, typing dots show,
   "Recommend sneakers" cards tap into the live show.
5. APK: `cd mobile`, `npm install --legacy-peer-deps`,
   `eas build --platform android --profile preview`, uninstall
   old, footer v1.0.10, check skeletons, Help chat + buyer Watch /
   seller Allow camera still work.

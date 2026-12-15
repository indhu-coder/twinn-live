# twinn.live — APPLY THIS ONE (v2, 2026-12-15)

This single zip replaces ALL of today's update zips (frontend redesign,
social login, buyer-role/seller-camera, demo refresh/reset, stale-LIVE
fix, remove-twin-avatar, 10 demo products, products-visible). If you
already applied some of them, applying this over the top is harmless.
There are NO twin avatars anywhere in this build.

## Apply

1. Close the app windows: FastAPI, Celery Worker, Celery Beat, Expo.
   (MySQL, Redis, LiveKit can stay up.)
2. Delete the old twin-avatar file if it exists (unzip cannot delete files):
   ```powershell
   Remove-Item "D:\Twinn.live\whatnot-commercial\mobile\src\components\TwinStage.tsx" -ErrorAction SilentlyContinue
   ```
3. Unzip this zip over `D:\Twinn.live\whatnot-commercial`, replacing files.
   Your backend `.env` is not in this zip and stays untouched.
4. In the backend folder:
   ```powershell
   cd D:\Twinn.live\whatnot-commercial\backend
   alembic upgrade head
   python -m scripts.seed_demo
   ```
   Expect `item_count: 10` (includes Nike Air Zoom Sneakers #6 with image).
5. Restart everything (your start-stack script is fine now that the old
   windows are closed — it skips anything already running, so closing
   first is what makes the new code load). Expo with `--clear`.
6. Hard-refresh the browser: Ctrl+Shift+R. Log in again.

## Verify (whole flow, ~2 minutes)

- [ ] Buyer Home: "Products in the demo show" shows 10 cards with images
      and descriptions, including the Nike sneakers photo.
- [ ] Buyer: no "Go live" / "Sell" options anywhere.
- [ ] Seller: camera option available for live streaming; "Reset demo
      show" visible in Seller Studio.
- [ ] No twin avatar inside any page.
- [ ] Seller pins an item → Buyer sees it live → bid within 60s →
      timer ends → amount freezes, winner name shows, order appears.
- [ ] Seller ends the show → Buyer Home/Categories flip to Ended /
      "No shows live" within ~10 seconds, no manual refresh.
- [ ] Next item can be pinned after a sale.

If a product image still shows a placeholder, send a screenshot plus
the F12 console error — that names the blocked image host.

# Item-image auction upgrade

Adds an item-image window to the live auction flow: sellers see item
image cards and tap one to start its auction; buyers see the same image
cards and tap **Join auction** to jump to bidding.

## Apply

1. Close the FastAPI, Celery Worker, Celery Beat, and Expo windows.
   MySQL, Redis, and LiveKit can stay running.
2. Unzip this file over your project folder
   (`D:\Twinn.live\whatnot-commercial`), replacing files. It contains no
   `.env` — your existing backend `.env` stays untouched.
3. Apply the database migration (adds `auction_items.image_url`):

   ```powershell
   cd D:\Twinn.live\whatnot-commercial\backend
   alembic upgrade head
   ```

4. Re-run the demo seed so the two demo items get their images (and the
   demo buyer payment flag is refreshed):

   ```powershell
   python -m scripts.seed_demo
   ```

5. Restart FastAPI, Celery Worker, Celery Beat, and Expo. Start Expo
   with cache cleared so the new screens load:

   ```powershell
   cd D:\Twinn.live\whatnot-commercial\mobile
   npx expo start --web --port 8081 --clear
   ```

6. Hard-refresh the browser (Ctrl+Shift+R) and log in again.

## How it works

- **Seller:** In Seller Studio, each auction item form now has an
  **Image URL** field with a live preview. After scheduling a show (or
  clicking **Use seeded demo show**), the **Choose an item to auction**
  window shows every item as an image card with title, starting price,
  and status. Tap a draft card to select it, then tap
  **Start auction for selected item**. The old
  **Pin and start next item** button still starts the next queued item.
- **Buyer:** The live room shows an **Items in this auction** window
  with the same image cards and statuses (Live now / Upcoming / Sold /
  Ended). The pinned item is highlighted, its image shows in the pinned
  card, and **Join auction** scrolls straight to the bid button.
- Items without an image (or with a broken image link) show a clean
  placeholder card instead of a broken image.

## Notes / limitations

- Images are by **URL only** in this upgrade — there is no upload from
  the device yet. Paste a public `http://` or `https://` image link.
  The demo items use placeholder images from placehold.co; replace them
  with real product photos when ready.
- Keep `PAYMENTS_DEMO_MODE=true` in the backend `.env` for the local
  demo settlement, as before. Never enable it in production.

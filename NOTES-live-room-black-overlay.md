# Live room black overlay + neutral backdrop

Frontend only. Twinn branding, no twin avatars, fixed 60s timer,
buyer gating and yellow home preserved. Backend untouched.

## What changed

- **Desktop backdrop neutral**: outside the 430px phone column is now
  charcoal `#26262a` with soft layered bands (gradient feel), not
  yellow. Yellow stays inside the opening/login and Home screens.
- **Live room black immersive stage** (web + native): product
  image / seller camera fills the upper stage on black, layered
  translucent bands fake a bottom dark gradient, black header.
- **Top-left**: seller avatar/name, show title, red LIVE pill
  (ENDED/SOLD/NOT LIVE states kept), 60s sudden-death chip, status line.
- **Top-right**: yellow **🎁 Giveaway** pill. Opens a bottom sheet.
  Backend already has a real giveaway: seller-only
  `POST /api/shows/{id}/giveaway` during a live show picks an active
  viewer, awards a free order item and publishes a `GIVEAWAY` socket
  event. The seller button in the sheet calls it for real; errors
  (show not live, no active viewers) are shown honestly. Buyers see
  whether a giveaway has run yet. The socket hook now handles the
  `GIVEAWAY` event with a system chat message + toast.
- **Right action rail** over the live view, circular translucent
  dark buttons, 52px touch targets, clear of the bid bar:
  - 💛 yellow heart — tap sends floating yellow hearts + local count
  - 🚀 Boost — prototype: buyer "Boost sent", seller highlights the
    pinned card. No payment is taken or faked.
  - ✂️ Clip — "Clip saved (prototype)" toast
  - 👛 Wallet — opens Account (saved payment methods)
  - 🛍️ Shop — web scrolls to Show Store/Queue; native opens the
    shop sheet with this show's products (host can Pin & start there)
- **Left chat overlay**: translucent dark bubbles bottom-left,
  system messages as yellow bubbles, auto-scrolls, limited height,
  does not cover the rail or bid bar. Chat composer sits directly
  above the sticky bid bar / swipe-to-bid.
- **Pinned product card** compact overlay bottom-left: thumbnail,
  title, current/frozen price, countdown, PINNED/SOLD status.
- **Below the stage** (web): dark Show Store / Bid history tabs,
  white product gallery card for readability, item description card.
  Host pin/start from the queue and camera controls (dark strip under
  the stage) remain accessible; buyers never see host controls.
- **Sticky bid bar** retained: Waiting for item… / Bid ₹X / Sold
  states, now on black.

## Apply

Apply over `twinn-frontend-mobile-yellow-apply-this-one.zip`:

1. Close Expo.
2. Unzip over `D:\Twinn.live\whatnot-commercial`.
3. Restart Expo with `--clear`, hard-refresh (Ctrl+Shift+R).
4. No FastAPI/Celery restart, no migration.

Prepared remotely, not tested on your Windows machine.

## Verify

- Desktop browser: backdrop outside the phone column is neutral
  charcoal, **not yellow**; opening/Home inside are still yellow
  with white cards.
- Live room: black background, product/camera fills the stage.
- Top-right 🎁 Giveaway pill opens the sheet; as seller during a
  live show with a buyer watching, "Run giveaway now" awards it and
  chat announces it.
- Right rail: 💛 heart floats yellow hearts; Boost/Clip show
  prototype toasts; Wallet opens Account; Shop opens the store.
- Chat bubbles sit bottom-left over the black stage; sending chat
  works from the composer above the bid bar.
- Pinned card bottom-left shows thumb/title/price/timer; bid bar
  still shows Waiting/Bid/Sold correctly; buyer sees no host
  controls, seller camera + pin/start still work.

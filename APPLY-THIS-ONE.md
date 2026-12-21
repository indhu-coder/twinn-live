# ShopOn cumulative — chat, bidding & winner list fix (2026-12-21)

Apply ONLY this zip. Supersedes live-crash-fix2 and all earlier packages.

## What was wrong
- WebSocket URL fell back to ws://localhost:8000 when EXPO_PUBLIC_WS_URL was
  not set in the Expo window, while REST used hosted Railway — chat/bid/winner
  realtime silently dead in browser demo. WS URL now derives from API URL.
- bid_accepted events carried no bidder name/id fields the UI reads, so
  leading/winning lines and bid history had no name.
- Seller chat identity was resolved via presence (sellers are excluded from
  presence), losing name/avatar. Chat now resolves the authenticated user.
- No winner list existed in the live room for either role.
- Buyer video had a persistent status/diagnostics chip over the stage.

## Fixes
- Chat: optimistic echo with dedupe, transparent left overlay always visible
  (incl. seller setup), reconnecting indicator only while socket down.
- Bids: bidder name/avatar on bid_accepted + bid_result, leading line,
  outbid toast, bid history with names, system chat per bid.
- Winners: 🏆 Winners list (item — winner · amount) above composer for
  seller AND buyer, updates each item, stays after show end; sold chat line,
  Won overlay even if name arrives late; orders/activity unchanged.
- Buyer video: no status/diagnostics overlay; only brief Tap-to-unmute
  (auto-hides 6s) and compact Reconnect pill on hard failure. Seller
  status/diagnostics compact only.

## Apply
1. Unzip over D:\Twinn.live\whatnot-commercial (overwrite).
2. git status must list: backend/app/auction/api.py,
   backend/app/auction/engine.py, backend/tests/test_chat_winner_events.py,
   mobile/src/api.ts, mobile/src/hooks/useAuctionSocket.ts,
   mobile/src/components/LiveCamera.web.tsx,
   mobile/src/components/LiveRoomChrome.tsx,
   mobile/src/screens/LiveRoomScreen.web.tsx,
   mobile/src/screens/LiveRoomScreen.native.tsx. No .env.
3. Commit + push. Railway deploy Success (backend changed).
4. Browser demo, one PowerShell window:
   cd D:\Twinn.live\whatnot-commercial\mobile
   $env:EXPO_PUBLIC_API_URL="https://twinn-live-api-production-f2d13016.up.railway.app"
   $env:EXPO_PUBLIC_WS_URL="wss://twinn-live-api-production-f2d13016.up.railway.app"
   npx expo start --web --clear
   (WS var now optional — derived from API URL — but harmless to set.)

## Verify two windows
- Window 1: Demo Seller. Sell → Reset demo → open live show → Allow camera
  & go live → pin item.
- Window 2 Incognito: Demo Buyer → tap product.
- Chat both ways: messages appear left transparent in BOTH windows.
- Buyer bids: seller+buyer see bid chat line, leading name, price move;
  Bid history (More → Bid history / store tab) lists bidder + amount.
- Buyer video: seller video plays with NO message over it; tap-to-unmute
  only briefly if audio blocked.
- Timer ends: Sold chat line, Won overlay, 🏆 Winners list in both windows.
- Pin next item, repeat; end show: winners list stays, orders in
  Activity (buyer Purchases) and seller Post-show orders.

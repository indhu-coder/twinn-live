# ShopOn — apply this one (2026-12-21 chat overlay + feed scroll)

Supersedes `shopon-cumulative-apply-this-one-2026-12-21-golive-listing-photos.zip`
and every earlier package. APK is ON HOLD until you say ready.

## What changed

1. **Chat/bid messages no longer overlay each other** (seller + buyer,
   web + native). Chat is now in flow inside the bottom stack,
   directly above the Say-something composer — transparent, left,
   fixed max height (88px), newest at the bottom. Bid/system/sold
   messages are single-line, sequential, inside that same chat zone.
   Nothing is absolutely positioned over the composer any more.
2. **No accumulative Winners list in the room.** Removed entirely.
   Winner = one sold chat line + Won overlay + pinned SOLD card.
   Winner history lives in Activity/Orders only.
3. **No page indicator.** The "1 / 2 · scroll for next show" pill is
   removed (both roles, web + native). Vertical scroll between shows
   works silently. Back chevron stays top-right.
4. **Vertical feed scrolls to next show again.** Web: scroll-snap
   changed mandatory → proximity and `pagingEnabled` removed (that
   combo snapped small wheel/trackpad scrolls back to the same
   page); explicit overflow/touch-action on the feed container; the
   live room no longer mounts a nested ScrollView in feed mode (it
   captured wheel/touch); chat is display-only (`pointerEvents:
   none`) so wheel/swipe over chat scrolls the feed. Native:
   FlatList paging only (snapToInterval conflict removed),
   nestedScrollEnabled. Composer, rail, bid and other controls stay
   tappable; everywhere else scrolls.
5. **Zones at phone height:** right rail anchored above the bottom
   stack and compacted (Shop/Wallet no longer cover pinned price or
   Bid), pinned card reserves right rail space, host "pin lots"
   note removed (Next item / Go Live button only).
6. **Cleanup included:** Profile Messages button removal (file was
   missing from the last push) and `.gitignore` now covers
   `dump.rdb` + `celerybeat-schedule-wal`. After pushing, remove the
   junk already in the repo once:
   `git rm --cached dump.rdb backend/celerybeat-schedule-wal`

Everything from the go-live/listing-photos package is preserved:
Go Live tap only, 8 sequential listing photo slots tap-to-cover,
no saved chats/messages, no demo payment verification, vertical
feed products, chat/winner single line, buyer video clean,
crash-fix2 lazy LiveKit.

## Apply

1. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
2. Commit ALL changed files, check no `.env`:
   ```powershell
   cd D:\Twinn.live\whatnot-commercial
   git add -A
   git status
   git commit -m "chat overlay + feed scroll fix"
   git push
   ```
   Changed areas: `LiveRoomChrome.tsx`, `LiveFeedChrome.tsx`,
   `LiveRoomScreen.web.tsx`, `LiveRoomScreen.native.tsx`,
   `LiveFeedScreen.web.tsx`, `LiveFeedScreen.native.tsx`,
   `ProfileScreen.tsx`, `.gitignore`, `APPLY-THIS-ONE.md`.
3. Railway deployment Success (frontend-only change; backend
   redeploys unchanged).
4. Browser two-window verify (seller + buyer incognito, hosted env
   in one PowerShell window, Expo web `--clear`, hard-refresh):
   chat + bid lines sequential above composer, no overlap, no
   Winners list, sold = one line + Won overlay, no page indicator,
   mouse wheel / swipe scrolls full-page to next show and back,
   composer/rail/bid still tappable.
5. Netlify: set site visibility Public, then Deploys shows the new
   commit Published (clear-cache redeploy if it looks old).

APK build only when you say ready.

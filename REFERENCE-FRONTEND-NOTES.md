# Reference frontend video notes (2026-12-14)

User uploaded a 3:32 screen recording and asked for her application frontend to be like it, then said "we will catch up tomorrow". Code/backend is running; tomorrow's work is frontend.

Reference video: `~/workspace/user/media_library/video/c1/c1e04f7aa04e080237b479f144fc086df4bfd36d123dbbc4ac4343200f412039.mp4`

## Screens/flow seen in the video
- Join/Login: Sign up / Log in tabs, Continue with Google/Facebook/Apple, email-or-username + password, black Log in pill, Forgot password.
- Account settings: avatar + seller name/email/member since, Seller badge, full name, country dropdown, email, Save changes; Saved payment methods (test card, Save card).
- Home feed: Search bar, chat/bell/gift icons; category chips (For You, Trending, Watches, Sneakers); 2-column live show cards with gradient/product image, red "Live • 128" pill, seller avatar/name/rating, show title, category tags.
- Bottom tab bar: Home, Categories, Sell (+), Activity, Account.
- Seller Studio: "Create a show and it goes live at the top of the feed instantly"; missing/blank product images repair card with yellow CTA; Show title, Category dropdown, First lot title, Listing type (Auction item timed bidding), Starting price, Buy Now price optional, Product video link / upload video, Product image link, commission note, black "Go live" pill.
- Live room (seller): Product image / My camera preview toggle, Duration chips 10s/15s/30s, Sudden Death checkbox (timer never extends), Pin to Screen, yellow Start Auction, yellow hint banner ("Pin this lot to showcase it, then start the auction" / "Item pinned — buyers can see it now"), Show Store button, Bid history / Show Queue tabs, Add to queue (lot title, price, Auction dropdown, Add), queue list with Pin buttons and pinned marker, Chat with System messages, toast confirmations.
- Activity: Purchases / Bids / Offers / Saved / Sales tabs, empty states, Find Friends.

## Design language
- Light theme, white background, black pill primary buttons, bright yellow accent CTAs/highlights, red LIVE pills, rounded cards/inputs, bottom tab navigation, mobile-first single column with 2-col feed grid.

## Tomorrow plan
- Rebuild twinn.live frontend in this style/flow (Twinn branding, not Whatnot branding) wired to the existing running backend: login, home live feed, categories, seller studio create/go-live, live room pin/start/queue/chat/bid, activity, account.
- Keep all backend fixes: fixed timer, sold-to buyer name, next item while settlement backgrounds, 5 demo items, item gallery.
- Confirm with user: exact copy vs inspired, currency (video shows £; her demo shows ₹), duration options (10/15/30 vs current 60s), social login scope.

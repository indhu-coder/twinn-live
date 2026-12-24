# ShopOn iOS IPA build guide (beginner, exact steps)

Current config: ShopOn v1.0.12, iOS build 13, bundle ID
`live.twinn.app`, Expo SDK 54 / React Native 0.81.5, icon
1024x1024 opaque, camera/microphone/photo privacy strings set,
EAS preview = internal IPA, production = App Store/TestFlight IPA.
Backend baked in: Railway HTTPS/WSS (same as APK).

## First understand: IPA is not APK
- Android APK: send file, friends install directly.
- iOS IPA: Apple signing locks it. A random IPA link will NOT
  install on any iPhone. Only three real routes:
  1. **TestFlight (recommended)** — needs Apple Developer Program
     **US$99/year**. Invite testers by email/link, they install
     the TestFlight app then ShopOn. Up to 100 internal testers
     (your team), up to 10,000 external (Apple beta review first).
  2. **Ad hoc internal IPA (EAS preview)** — also needs the
     $99/year account, and every test iPhone's device ID must be
     registered before building. Max 100 devices/year. Fiddly.
  3. **App Store** — $99/year + full Apple review.
- Free route stays: Netlify web link in iPhone Safari →
  Share → Add to Home Screen. No IPA, no fee. Camera works in
  Safari (not WhatsApp/Instagram in-app browser).

## Step 1 — Apple Developer enrollment ($99/year)
1. Go to developer.apple.com → Account → sign in with your
   Apple ID (use an Apple ID you control long-term; enable
   two-factor authentication, Apple requires it).
2. Enroll → Individual (simplest; app shows your legal name as
   seller) or Organization (needs D-U-N-S number, company name
   shown). Individual is fine for prototype/TestFlight.
3. Pay US$99/year by card. Approval usually hours to 2 days.
   No approval = no IPA signing, no TestFlight. There is no
   free Apple signing for other people's iPhones.
4. After approval, sign in at appstoreconnect.apple.com once
   and accept agreements (Agreements, Tax, and Banking →
   free apps agreement) or EAS submit will fail.

## Step 2 — One-time project setup (Windows PowerShell)
```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
npm install --legacy-peer-deps
npm install -g eas-cli
eas login
eas whoami
```
First iOS build asks to log in to your Apple account and let
EAS create certificates/provisioning profiles — say **yes** to
EAS managing credentials. Never share Apple ID password, .p12,
or provisioning files in chat/GitHub. EAS stores them in your
Expo account.

## Step 3 — TestFlight build (recommended route)
```powershell
cd D:\Twinn.live\whatnot-commercial\mobile
eas build --platform ios --profile production
```
- EAS builds in the cloud (no Mac needed), queue can take a
  while on free EAS tier.
- Result is an `.ipa` on the EAS build page. That file alone
  does not install on phones — submit it to TestFlight:
```powershell
eas submit --platform ios --profile production
```
- First submit: EAS asks for Apple ID login and creates the
  App Store Connect app record for bundle `live.twinn.app`
  if missing (name ShopOn — if name taken, pick e.g.
  "ShopOn Live Shopping"; bundle ID never changes).
- Wait for Apple processing (minutes to a few hours), then
  appstoreconnect.apple.com → My Apps → ShopOn → TestFlight.
- Internal testers: Users and Access → add people (they need
  App Store Connect roles), then TestFlight → Internal Testing
  → add build + testers. No Apple review for internal.
- External testers: TestFlight → External Testing → create
  group → add build → submit for Beta App Review (usually
  1-2 days) → share public TestFlight link.
- Testers install TestFlight app, open invite/link, install
  ShopOn. Builds expire after 90 days; upload a new build
  (bump buildNumber) to continue.

## Step 4 — Ad hoc IPA (only if you insist on a file)
```powershell
eas device:create
eas build --platform ios --profile preview
```
Register each iPhone first (QR/link flow), then build, then
testers open the EAS install link on that registered iPhone.
Unregistered iPhone = install fails. This is why TestFlight
is easier for sharing.

## Step 5 — App Store release (later, not prototype yet)
Before submitting for review, Apple will check:
- Privacy policy URL (public web page) + App Privacy labels
  (account email, user content/photos, identifiers; no
  tracking unless added).
- Demo account for reviewer (demo seller/buyer quick-fill
  helps; explain prototype payments in review notes).
- Real payments: selling real goods needs proper payment
  flow; demo/no-charge prototype must be clearly explained,
  otherwise rejection risk. In-app purchases rules apply to
  digital goods, physical goods use external payment.
- Sign in with Apple: required if you offer third-party
  social login (Google/Facebook) for real accounts. Current
  buttons are prototype demo chooser — before real social
  login ships, add Apple sign-in.
- Screenshots (6.9" iPhone), description, keywords, support
  URL, age rating, category (Shopping).
- No crashes: test camera Allow/Watch, bidding, chat, theme
  toggle on a real iPhone via TestFlight first.
Then: App Store Connect → prepare version 1.0.12 → select
build → submit for review (typically 1-3 days, can reject
with reasons to fix).

## Costs summary
- Apple Developer Program: US$99/year (unavoidable for IPA).
- EAS: free tier queue; paid only for priority/more builds.
- TestFlight/App Store hosting: included in $99.
- Backend/hosting: unchanged free tiers (Railway/Neon/
  Upstash/LiveKit/Netlify credits).

## Blockers right now
1. No Apple Developer enrollment yet = cannot sign IPA.
   This is a payment/identity step only you can do.
2. App Store Connect app record not created (EAS submit
   creates it after enrollment).
3. Privacy policy URL + screenshots needed only for external
   TestFlight/App Store, not internal testing.
4. Native iOS camera (LiveKit/WebRTC) untested on real
   iPhone until first TestFlight build — test seller Allow +
   buyer Watch first thing.

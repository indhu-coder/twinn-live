# ShopOn - apply this one (2026-12-17, live notifications)

ONE cumulative package. Supersedes the admin/avatar/transparent-chat
zip and every earlier zip. Apply only this, whether or not you
applied any of those. Prepared remotely, not yet tested on your
Windows machine.

## New: go-live notifications (email + SMS)
- Follow is real now: tap Follow in a seller live room. Followers
  are notified when that seller goes live (first item pinned).
  Later pins in the same show do not re-notify. Demo reset re-arms
  it for the next run. The seller also gets a confirmation.
- Account -> Live notifications: phone number, Email toggle
  (on by default), SMS toggle. Seller Studio shows how many
  followers will be notified.
- Demo buyer already follows the demo seller after seeding.
- Admin panel -> Live notifications: provider status and the log
  (sent / skipped / failed with reason, destinations masked).

## Turn sending on (values go in backend .env only, never chat)
Email (works first): add SMTP_HOST, SMTP_PORT, SMTP_USER,
SMTP_PASSWORD, SMTP_FROM. Optional: SMTP_USE_TLS, APP_BASE_URL
(public site URL used for the join link in messages).
SMS: either TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM,
or SMS_WEBHOOK_URL (receives POST JSON {"to","message"}; optional
SMS_WEBHOOK_TOKEN). India: transactional SMS to Indian numbers
needs DLT registration and an approved template with the provider,
so email is the quick win; SMS logs as skipped until configured.
Restart FastAPI (and Celery worker) after editing .env. Until
providers are set, go-live still works and every alert is logged
as skipped with the reason - nothing is silently lost.
Local note: notifications run through Celery locally, so keep the
Celery worker running; free single-service hosting runs them
in-process automatically.

## Also includes everything before
- Profile pictures for seller/buyer, admin panel, transparent chat.
- Currency options + regional estimate below rupee amounts.
- Seller camera one-tap allow-and-go-live, buyer subscribe-only.
- ENDED everywhere after end, sleek fonts, working bid button.
- Yellow ShopOn splash, black tiles, vertical live feed, rail,
  black Giveaway, viewer counts.
- Demo admin is prototype-only: change/remove before public link.
- Camera needs http://localhost:8081 or HTTPS; LiveKit on 7880.

## Apply
1. Close Expo AND FastAPI. MySQL/Redis/LiveKit stay running.
2. Unzip over D:\Twinn.live\whatnot-commercial (overwrite).
3. In D:\Twinn.live\whatnot-commercial\backend run:
   alembic upgrade head
   python -m scripts.seed_demo
   Expect item_count: 10 and an admin_email line. Migration 0007
   adds phone/notification prefs, follows, notification log.
4. Restart FastAPI and Celery worker (new notification task).
5. Restart Expo with --clear, hard-refresh, log in again.

## Verify
1. Buyer: Account -> Live notifications, email toggle on, save.
   (Demo buyer already follows demo seller; or tap Follow in the
   seller live room.)
2. Seller: Studio shows follower count. Pin first item to go live.
3. Admin: Live notifications log shows follower email + seller
   confirmation rows - sent if SMTP is set, otherwise skipped
   with "email not configured" reason. Pin a second item: no new
   rows (no spam).
4. Add SMTP values to backend .env, restart FastAPI + Celery,
   reset demo, go live again: rows should read sent and the email
   should arrive.
Send one video: buyer follow/settings -> seller go live -> admin
notification log.

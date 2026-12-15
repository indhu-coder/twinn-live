# Twinn Live — FREE prototype deploy (chosen path)

Goal: a public link anyone can open, for **₹0/month**. This supersedes
the paid Railway recommendation in `DEPLOY-WEB-GUIDE.md` for the
prototype phase.

| Piece | Free service | Why |
|---|---|---|
| Frontend | Netlify free | Expo web export, shareable `*.netlify.app` link |
| Backend API | Render free web service | Docker, HTTPS/WSS included; sleeps when idle |
| Database | Neon free Postgres | 1 GB, scale-to-zero, no 30-day expiry |
| Redis | Upstash free | 250 MB, 500k commands/month, TLS `rediss://` |
| Camera streaming | LiveKit Cloud free | 5,000 participant-min/month |

**The trick that makes free work:** Render free has no background
worker, so Celery cannot run. With `FREE_SINGLE_SERVICE=true` the
FastAPI process itself runs the settlement dispatcher in-process
(every second it settles expired auctions with the same logic/locks
as Celery). One service does everything while it is awake.

---

## Step 0 — Push code to a private GitHub repo

Render and Netlify deploy from git. Create a **private** GitHub repo,
push this project (`.env` files are git-ignored — verify with
`git status` that no `.env` is staged). Never commit secrets.

## Step 1 — Neon (database)

1. Sign up at neon.tech (GitHub login works), create a project
   (region closest to you, e.g. Singapore).
2. Copy the connection string. It looks like
   `postgresql://user:pass@ep-....aws.neon.tech/dbname?sslmode=require`.
   Paste it **as-is** wherever `DATABASE_URL` is asked — the backend
   converts it to asyncpg + SSL automatically.

## Step 2 — Upstash (Redis)

1. Sign up at upstash.com, create a Redis database (regional,
   closest region, TLS enabled).
2. Copy the **`rediss://`** URL (with password). That is `REDIS_URL`.

## Step 3 — LiveKit Cloud (camera)

1. Sign up at livekit.io/cloud, create a project.
2. Note the project URL (`wss://....livekit.cloud`) = `LIVEKIT_URL`,
   and create an API key/secret pair =
   `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`.

## Step 4 — Render (backend)

1. Sign up at render.com (GitHub login), **New → Blueprint**, pick
   the repo. `render.yaml` creates one free web service
   (`twinn-live-api`, Singapore, Docker, health check `/health`).
2. When prompted, paste env values (they are `sync: false`, stored
   only in Render, never in git):
   - `DATABASE_URL` — Neon string from Step 1
   - `REDIS_URL` — Upstash `rediss://` URL from Step 2
   - `JWT_SECRET` — a fresh long random string (generate locally,
     e.g. PowerShell `[guid]::NewGuid().ToString() + [guid]::NewGuid().ToString()`;
     do not reuse your local one, do not share it)
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` — Step 3
   - `FREE_SINGLE_SERVICE=true` and `PAYMENTS_DEMO_MODE=true` are
     already set by the blueprint.
3. Deploy. First build takes a few minutes. Your API is at
   `https://twinn-live-api.onrender.com` (name may vary).
4. Verify: open `https://<your-render>.onrender.com/health` →
   `{"status":"ok","free_single_service":"true"}`.

## Step 5 — Migrate + seed the hosted database

Render free has no shell/one-off jobs, so run this **from your own
machine** against the hosted Neon DB. In PowerShell, in `backend\`:

```powershell
$env:DATABASE_URL = "<paste Neon connection string>"
$env:REDIS_URL = "<paste Upstash rediss:// URL>"
alembic upgrade head
python -m scripts.seed_demo   # expect item_count: 10
Remove-Item Env:DATABASE_URL, Env:REDIS_URL
```

This creates tables and the 10 demo products in Neon, and arms the
demo buyer's payment flag in Upstash. Re-run the seed any time to
reset the demo (or use Reset demo show in Seller Studio).

## Step 6 — Netlify (frontend link)

1. Netlify → Add new site → Import from GitHub → same repo.
   `netlify.toml` already sets build command + publish dir + SPA
   redirect.
2. Site settings → Environment variables, add:
   - `EXPO_PUBLIC_API_URL` = `https://<your-render>.onrender.com`
   - `EXPO_PUBLIC_WS_URL` = `wss://<your-render>.onrender.com`
   (Build-time vars: changing them requires a redeploy.)
3. Deploy. Rename the site to e.g. `twinn-live` →
   **https://twinn-live.netlify.app** is your shareable link.

## Step 7 — Smoke test (phone, mobile data, not Wi-Fi)

- Open the Netlify link. **First load may take ~1 minute** while
  Render wakes from sleep — that is the free-tier trade-off.
- Sign up as buyer → Home shows 10 products with images.
- Second browser/incognito: Demo Seller → Sell → Reset demo →
  pin item → buyer bids → timer to zero → “Sold to …” and order
  appears (in-process settlement, no Celery).
- Seller camera: My camera → Go live with camera → buyer sees video.
- End show → buyer tabs flip to Ended / “No shows live”.

## Honest free-tier limits

- **Render sleep:** free service sleeps after ~15 min without
  traffic; next visit waits ~1 min. While people are using it
  (HTTP/WebSocket traffic), it stays awake and auctions settle
  normally. Do not schedule a demo start without opening the link
  a minute early to wake it.
- **Neon:** scale-to-zero; first query after idle adds a short wake.
  1 GB storage is plenty for the prototype.
- **Upstash:** 500k commands/month. The 1-second dispatcher plus
  auction traffic fits a prototype; heavy public use would exhaust
  it (then settlement pauses until reset/upgrade — data is safe).
- **LiveKit free:** 5,000 participant-minutes/month hard cap
  (≈8 hours with 10 viewers). Camera stops when exhausted;
  bidding/chat keep working.
- **Netlify free:** monthly credit cap; site pauses rather than
  billing if exhausted.
- **Public prototype:** demo accounts and demo payment mode are open
  to anyone with the link. Fine for sharing/testing; before real
  users, rotate secrets, turn demo mode off, add rate limiting.

## Alternative: Oracle Always Free VM (always-on, more work)

Oracle Cloud Always Free (Ampere ARM VM, up to 4 OCPU/24 GB) can run
the whole stack with Docker Compose, always on, truly ₹0. Catches:
card required at signup, ARM capacity is often unavailable in
popular regions, idle instances can be reclaimed, and you are the
sysadmin (TLS via Caddy, firewall, updates, backups, LiveKit UDP).
Choose this later if Render sleep becomes a problem and you are
comfortable with Linux; the Render path above is the fastest to a
shareable link.

## APK after

Same hosted backend: set `EXPO_PUBLIC_API_URL`/`WS_URL` in
`mobile/eas.json` preview profile to the Render URLs, then follow
`APK-BUILD-GUIDE.md`. The APK and web link share one backend.

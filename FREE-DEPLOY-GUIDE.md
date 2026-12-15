# Twinn Live — FREE prototype deploy (chosen path)

Goal: a public link anyone can open, for **₹0/month**. This supersedes
the paid Railway recommendation in `DEPLOY-WEB-GUIDE.md` for the
prototype phase.

| Piece | Free service | Why |
|---|---|---|
| Frontend | Netlify free | Expo web export, shareable `*.netlify.app` link |
| Backend API | Railway Free plan | $5 usage/month, no card; Docker, HTTPS/WSS; sleeps when idle |
| Database | Neon free Postgres | 1 GB, scale-to-zero, no 30-day expiry |
| Redis | Upstash free | 250 MB, 500k commands/month, TLS `rediss://` |
| Camera streaming | LiveKit Cloud free | 5,000 participant-min/month |

**The trick that makes free work:** the free plan runs one service
only, so Celery cannot run as a separate worker. With `FREE_SINGLE_SERVICE=true` the
FastAPI process itself runs the settlement dispatcher in-process
(every second it settles expired auctions with the same logic/locks
as Celery). One service does everything while it is awake.

---

## Step 0 — Push code to a private GitHub repo

Railway and Netlify deploy from git. Create a **private** GitHub repo,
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

## Step 4 — Railway (backend, Free plan, no card)

Render was dropped as primary host: it demanded card details plus a
$1 verification hold even on the free plan. Railway's Free plan is
$5 of usage/month with **no card**; when the $5 is used up the
service stops until the next cycle instead of billing you.

1. Sign in at railway.app with GitHub.
2. **New Project → Deploy from GitHub repo** → pick `twinn-live`.
   `railway.json` + `Dockerfile.railway` in the repo root configure
   the Docker build, start command (binds Railway's `$PORT` on
   0.0.0.0), `/health` healthcheck and restart-on-failure.
   If Railway instead scans the repo and fails to detect an app,
   open the service **Settings**: set builder to Dockerfile and
   Dockerfile path to `Dockerfile.railway`, start command
   `sh -c "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"`,
   healthcheck path `/health`. (Do NOT set Root Directory to
   `backend` with this Dockerfile — it expects repo-root context.)
3. Region: if selectable, choose **Singapore**
   (Settings → Region / deploy region).
4. **Variables** tab — add all 8 (stored only in Railway, never
   in git, never paste them into chat):
   - `FREE_SINGLE_SERVICE` = `true`
   - `PAYMENTS_DEMO_MODE` = `true`
   - `DATABASE_URL` — Neon string from Step 1, pasted as-is
   - `REDIS_URL` — Upstash `rediss://` URL from Step 2
   - `JWT_SECRET` — fresh long random string (PowerShell
     `[guid]::NewGuid().ToString() + [guid]::NewGuid().ToString()`;
     do not reuse your local one, do not share it)
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` — Step 3
5. **Settings → Networking → Generate Domain** to get the public
   `https://<name>.up.railway.app` URL. No port in the URL —
   Railway terminates HTTPS/WSS on 443.
6. Usage safety: account/project usage settings → set a usage
   limit/alert at $5 so you get warned before the free allowance
   runs out. On the Free plan there is no card, so overage stops
   the service rather than charging.
7. Deploy/redeploy after adding variables. Verify:
   `https://<your-railway>.up.railway.app/health` →
   `{"status":"ok","free_single_service":"true"}`.
   First hit after idle may take a while (sleep wake, below).

## Step 5 — Migrate + seed the hosted database

Run migrate + seed **from your own machine** against the hosted
Neon DB (no hosted shell needed). Secrets stay in your terminal —
never paste them into chat. In PowerShell, in `backend\`:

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
   - `EXPO_PUBLIC_API_URL` = `https://<your-railway>.up.railway.app`
   - `EXPO_PUBLIC_WS_URL` = `wss://<your-railway>.up.railway.app`
   (No port number — Railway serves HTTPS/WSS on 443.)
   (Build-time vars: changing them requires a redeploy.)
3. Deploy. Rename the site to e.g. `twinn-live` →
   **https://twinn-live.netlify.app** is your shareable link.

## Step 7 — Smoke test (phone, mobile data, not Wi-Fi)

- Open the Netlify link. **First load may be slow** while
  Railway wakes the service from sleep — that is the free-tier trade-off.
- Sign up as buyer → Home shows 10 products with images.
- Second browser/incognito: Demo Seller → Sell → Reset demo →
  pin item → buyer bids → timer to zero → “Sold to …” and order
  appears (in-process settlement, no Celery).
- Seller camera: My camera → Go live with camera → buyer sees video.
- End show → buyer tabs flip to Ended / “No shows live”.

## Honest free-tier limits

- **Railway Free usage cap:** $5 of usage/month, up to 3 services
  (we run 1), about 0.5 GB RAM / 1 vCPU. When the $5 runs out the
  service stops until the next cycle — no card, no surprise bill,
  but the link is down until then. A prototype with light traffic
  that sleeps when idle should fit; always-on traffic would not.
- **Railway sleep:** the service sleeps about 5–10 min after its
  last outbound traffic; the next visit waits for a cold start.
  While people are using it (HTTP/WebSocket traffic) it stays
  awake and auctions settle normally. Settlement safety: if sleep
  or a restart interrupts an auction expiry, the in-process
  dispatcher's pending-settlement scan (every 60 s while awake)
  re-drives orphaned settlements from their snapshots after wake,
  so a sold item still settles — just possibly after the next
  wake instead of instantly. Open the link a minute before a demo
  to wake it.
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
Choose this later if Railway sleep/caps become a problem and you
are comfortable with Linux; the Railway path above is the fastest
to a shareable link.

## Alternative: Render free (card verification warning)

`render.yaml` is kept in the repo. Render free web services are
$0 (750 instance-hours/month, sleep after ~15 min idle), but in
practice Render demanded card details plus a temporary $1
verification authorization during deploy even with the free plan
selected. Only use it if you are willing to add a card; the
Railway path above needs none.

## APK after

Same hosted backend: set `EXPO_PUBLIC_API_URL`/`WS_URL` in
`mobile/eas.json` preview profile to the Railway URLs, then follow
`APK-BUILD-GUIDE.md`. The APK and web link share one backend.

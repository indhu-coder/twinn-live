# Twinn Live — shareable web link via Netlify (APK after)

> **Update (2026-12-15): free path chosen.** For the prototype, follow
> `FREE-DEPLOY-GUIDE.md` instead (Netlify + Railway Free + Neon +
> Upstash + LiveKit Cloud, ₹0/month, in-process settlement via
> `FREE_SINGLE_SERVICE=true`). This guide remains the paid
> always-on upgrade path (paid Railway/Render) for when the prototype outgrows
> free tiers.


Goal: a public link anyone can open, e.g. `https://twinn-live.netlify.app`.

**The one thing to understand first:** Netlify only hosts the frontend
(the Expo web export). The backend — FastAPI, database, Redis, Celery
worker+beat, LiveKit — must be hosted publicly with HTTPS/WSS, or the
shared link will load a pretty login screen that cannot log in, bid, or
stream for anyone. Host the backend **first** (Part A), then Netlify
(Part B).

Prices checked December 2026; confirm on each provider's pricing page
before paying.

---

## Recommended path (cheapest sensible prototype)

**Railway (Hobby) for the backend + LiveKit Cloud (free Build) + Netlify (free).**

| Piece | Service | Est. monthly |
|---|---|---|
| FastAPI web | Railway service from `backend/Dockerfile` | usage-based |
| Celery worker + Beat (combined, one replica) | Railway service, same image, worker start command | usage-based |
| Postgres | Railway Postgres template | usage-based |
| Redis | Railway Redis template | usage-based |
| LiveKit | LiveKit Cloud **Build (free)**: 5,000 WebRTC participant-min/month, 50 GB transfer, hard cap (no overage billing) | $0 |
| Frontend | Netlify free (300 credits/month ≈ 15 GB traffic or ~20 deploys, hard cap) | $0 |

Railway Hobby is $5/month including $5 of usage; usage is ~$10/GB-RAM-month
and ~$20/vCPU-month metered per second. A lightly used prototype
(web + worker + Postgres + Redis ≈ 1–1.3 GB RAM total, low CPU) lands
around **$12–20/month total**. Set a Railway usage limit/alert so a
surprise bill can't happen.

Why Railway over the alternatives for this prototype:

- **Render** (fixed prices, predictable): web $7 + worker $7 + Postgres $6
  + Key Value/Redis $10 = **$30/month**. Free web service sleeps after
  15 min idle (~1 min wake — kills the "share the link" first impression
  and drops WebSockets), free Postgres **expires after 30 days** and is
  deleted, free Redis is 25 MB in-memory only, and background workers
  have **no free tier at all**. Paid Render is fine but pricier here.
- **Fly.io**: Machines from $2.19/month (256 MB) / $3.69 (512 MB),
  Managed Postgres Developer $4 (pauses after 15 min without a client —
  first request after idle stalls), Redis via Upstash (pay-per-request
  or ~$10 fixed). Can total ~$12–20, but more CLI/Docker/fly.toml
  moving parts and region pricing; India egress is pricier.
- **Hetzner VPS** (~€5.49/month ex-VAT entry box, 2 vCPU/4 GB — cheapest
  raw compute): run everything with Docker Compose + Caddy for TLS.
  You become the sysadmin: OS updates, backups, firewall, LiveKit
  UDP/TURN ports if self-hosting LiveKit. Best budget option if you're
  comfortable with Linux; otherwise Railway is worth the difference.
- **LiveKit self-hosted** on Railway/Render is awkward: WebRTC needs
  UDP port ranges + TURN, which most PaaS don't expose. LiveKit Cloud
  free tier avoids all of that. Ship plan is $50/month when you outgrow
  5,000 participant-minutes (≈ 83 hours of one viewer, or ~8 hours with
  10 viewers — plenty for prototype demos).

Database note: your local DB is MySQL, but the backend already supports
Postgres (`asyncpg` is in `pyproject.toml`, models handle both dialects,
`docker-compose.yml` already uses Postgres). Use hosted **Postgres** —
cheaper/easier on every host above. The hosted database starts empty:
you run migrations + seed there (Part A, step 4). Your local MySQL data
does not migrate; demo data is re-seeded.

---

## Part A — Host the backend (Railway)

1. Push the project to a **private** GitHub repo (never commit `.env`).
   Alternatively use the Railway CLI to deploy from your machine.
2. Railway → New Project → add services:
   - **Postgres** (template)
   - **Redis** (template)
   - **api** — from repo, root directory `backend`, Dockerfile build.
     Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
     (the Dockerfile CMD already does this). Generate a public domain
     for it — this is your API domain, e.g. `twinn-api.up.railway.app`.
   - **worker** — same repo/image, root directory `backend`.
     Start command:
     `celery -A app.celery_app:celery_app worker -B --loglevel=info`
     `-B` embeds Beat (the every-second auction-expiry dispatcher) in
     the worker. **Run exactly one worker replica** — two Beats would
     double-dispatch (settlement is idempotent, but don't).
     No public domain for the worker.
3. LiveKit Cloud: create a free Build project at livekit.io, note its
   `wss://…livekit.cloud` URL and API key/secret.
4. Environment variables — set on **both** api and worker services
   (Railway shared variables help). Names only; values are yours:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `postgresql+asyncpg://<user>:<pass>@<host>:<port>/<db>` — build it from the Railway Postgres credentials. **The `+asyncpg` driver prefix is required**; a plain `postgresql://` URL from the dashboard will crash the async engine. |
   | `REDIS_URL` | Railway Redis private URL (`redis://…`) |
   | `JWT_SECRET` | A **new** long random secret for production (not your local one). Changing it logs everyone out. |
   | `LIVEKIT_URL` | `wss://<your-project>.livekit.cloud` |
   | `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | From LiveKit Cloud project settings |
   | `PAYMENTS_DEMO_MODE` | `true` for the public prototype (demo capture only; see Security) |
   | `SHIPPING_WEBHOOK_SECRET` | Long random value |
   | `STRIPE_SECRET_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Leave unset in demo mode; only set real **test-mode** keys if you wire real payments |

   CORS: the API currently allows all origins (`allow_origins=["*"]`,
   credentials off), so the Netlify domain works with no change.
   Tighten this to your Netlify domain before real users/payments.
5. Migrate + seed the hosted database. From your Windows machine with
   the hosted `DATABASE_URL`/`REDIS_URL` set in that terminal only
   (or Railway's shell/one-off command on the api service):

   ```powershell
   cd D:\Twinn.live\whatnot-commercial\backend
   $env:DATABASE_URL = "postgresql+asyncpg://…"   # hosted values
   $env:REDIS_URL = "redis://…"                    # hosted values
   alembic upgrade head
   python -m scripts.seed_demo
   ```

   Expect `item_count: 5`. (The seed prints demo credentials — that's
   fine, they're public prototype accounts; see Security.)
6. Verify before touching Netlify:
   - `https://<api-domain>/health` → `{"status":"ok"}`
   - `https://<api-domain>/api/shows` → JSON with the demo show
   - Worker logs show Celery ready + beat dispatching every second
     without errors.

## Part B — Netlify frontend

`netlify.toml` at the project root already contains the build command,
publish directory, Node 20, and the SPA redirect. Verified locally:
`expo export --platform web` produces `mobile/dist/index.html` with
absolute asset paths (`/_expo/static/js/…`), which work under the
`/* → /index.html` fallback.

1. Netlify → Add new site → Import from Git (your private repo), or
   drag-and-drop only if you export locally first (Git import is
   better: every push redeploys). **Base directory: leave empty**
   (repo root) — `netlify.toml` handles the rest:
   - Build command: `cd mobile && npm ci --legacy-peer-deps && npx expo export --platform web`
     (`--legacy-peer-deps` is required: the LiveKit Expo plugin's peer
     range conflicts with the pinned React Native LiveKit version.)
   - Publish directory: `mobile/dist`
2. Site configuration → Environment variables — set **before** first
   deploy (they are baked into the JS bundle at build time):

   | Variable | Value |
   |---|---|
   | `EXPO_PUBLIC_API_URL` | `https://<api-domain>` |
   | `EXPO_PUBLIC_WS_URL` | `wss://<api-domain>` |

   Changing either later requires a **redeploy** to take effect.
   Never put secrets in `EXPO_PUBLIC_*` — anyone can read them in the
   browser. These two are just URLs.
3. Deploy. Then Site configuration → Change site name to
   `twinn-live` → your link is `https://twinn-live.netlify.app`
   (if taken, pick a close variant). Custom domain later if wanted.
4. Netlify free-plan reality: 300 credits/month hard cap — a production
   deploy costs 15 credits and bandwidth 20 credits/GB, so roughly
   15 GB of traffic/month. Fine for sharing a prototype; the site
   pauses (no surprise bill) if credits run out.

## Part C — Smoke test (phone, mobile data, Wi-Fi off)

Use a phone **not** on your home network — this proves it's truly public.

- [ ] Open `https://twinn-live.netlify.app` — login screen loads
- [ ] Buyer: Continue with Google → Demo Buyer → home feed shows demo show
- [ ] Seller (second phone/incognito): Demo Seller → Sell tab visible;
      Buyer has **no** Sell tab / Go live
- [ ] Seller: Use seeded demo show → Pin & start item 1
- [ ] Buyer: join live room, bid inside the 60 s timer; price updates
      live on both screens (proves WSS through the hosted API)
- [ ] Timer hits zero → SOLD, "Sold to … for ₹X", frozen amount;
      Seller starts item 2 immediately; order appears in Post-show orders
- [ ] Seller: My camera → Go live with camera → Buyer sees seller video
      (proves LiveKit Cloud wss + TURN from a real network)
- [ ] Refresh mid-show on Buyer — state recovers, no localhost errors
      in browser console

## Part D — APK after (reuses this backend)

The hosted backend is the same one the APK will use — no second deploy.
When ready (see `APK-BUILD-GUIDE.md`): update `mobile/eas.json`
preview/production env from the `api.twinn.live` placeholders to
`https://<api-domain>` / `wss://<api-domain>`, then
`eas build -p android --profile preview` for the shareable APK link.

## Security notes for a public prototype

- **Demo accounts are public.** Anyone with the link can sign in as
  Demo Seller/Buyer (that's the point of the prototype buttons) and
  anyone can create shows/bid. Don't put anything real in it.
- `PAYMENTS_DEMO_MODE=true` means fake capture for demo payment
  methods only — no real money moves, but also don't claim it does.
- Use a **fresh production `JWT_SECRET`** (not your local one) and
  fresh LiveKit keys; rotate if the link is shared widely.
- There is **no rate limiting** on login/bidding/chat yet, and CORS is
  wide open. Acceptable for a shared prototype link; fix both before
  real users, real payments, or a public launch.
- Keep the GitHub repo private; `.env` never leaves your machine.
  Hosted secrets live only in Railway/LiveKit dashboards.
- Set Railway usage alerts/limits and watch LiveKit participant
  minutes — free tiers hard-stop rather than bill, which is safe but
  can pause your demo mid-share if exhausted.

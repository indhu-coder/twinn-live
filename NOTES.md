# Railway Free deploy — apply notes

Render demanded card + $1 verification even on the free plan, so the
free backend host is now **Railway Free** ($5 usage/month, no card).
Neon + Upstash + LiveKit Cloud + Netlify are unchanged.

## 1. Apply + push FIRST (Railway deploys from GitHub)

Unzip over `D:\Twinn.live\whatnot-commercial`, then in PowerShell:

```powershell
cd D:\Twinn.live\whatnot-commercial
git add railway.json Dockerfile.railway .dockerignore FREE-DEPLOY-GUIDE.md DEPLOY-WEB-GUIDE.md
git status   # confirm: no .env staged, only the files above
git commit -m "Railway free deploy config"
git push
```

## 2. Railway steps

1. railway.app → sign in with GitHub.
2. **New Project → Deploy from GitHub repo** → `twinn-live`.
   `railway.json` selects `Dockerfile.railway` (repo-root context),
   start command binding `$PORT`, `/health` healthcheck,
   restart on failure. If detection fails: service Settings →
   builder Dockerfile, path `Dockerfile.railway`, healthcheck
   `/health`. Do NOT set Root Directory to `backend`.
3. Region Singapore if selectable.
4. **Variables** tab — add 8: `FREE_SINGLE_SERVICE=true`,
   `PAYMENTS_DEMO_MODE=true`, `DATABASE_URL` (Neon, as-is),
   `REDIS_URL` (Upstash `rediss://`), `JWT_SECRET` (fresh, generated
   locally), `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
   Secrets only in Railway — never in chat or git.
5. **Settings → Networking → Generate Domain** →
   `https://<name>.up.railway.app` (no port).
6. Set a $5 usage limit/alert. Free plan has no card: when the $5
   allowance is used up the service stops until next cycle.
7. Verify `https://<name>.up.railway.app/health` →
   `{"status":"ok","free_single_service":"true"}`.

## 3. Migrate + seed (from your machine, secrets stay local)

In `backend\` PowerShell: set `$env:DATABASE_URL` (Neon) and
`$env:REDIS_URL` (Upstash), run `alembic upgrade head`, then
`python -m scripts.seed_demo` (expect `item_count: 10`), then
`Remove-Item Env:DATABASE_URL, Env:REDIS_URL`. Full block in
`FREE-DEPLOY-GUIDE.md` Step 5.

## 4. Netlify

`EXPO_PUBLIC_API_URL=https://<name>.up.railway.app`,
`EXPO_PUBLIC_WS_URL=wss://<name>.up.railway.app` (no port), redeploy.

Limits: service sleeps ~5–10 min after last outbound traffic (cold
start on next visit; open link a minute before demos). If sleep
interrupts an auction expiry, the settlement dispatcher's 60s
pending scan re-drives it after wake. ~0.5 GB RAM / 1 vCPU.

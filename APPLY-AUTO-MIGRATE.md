# ShopOn hosted auto-migrate + seed — apply notes

No more migrating Neon from your Windows machine. The Railway
container now migrates and seeds itself on startup when told to.

## Apply

1. Close Expo and FastAPI locally (not strictly needed, but keeps
   the folder quiet while unzipping).
2. Unzip over `D:\Twinn.live\whatnot-commercial` (overwrite).
3. Commit + push (Railway builds from GitHub):

   ```powershell
   cd D:\Twinn.live\whatnot-commercial
   git status
   git add .
   git commit -m "Hosted auto-migrate and seed"
   git push
   ```

   Check `git status` first: no `.env` in the list.
4. Railway → twinn-live-api service → **Variables** → add:
   - `AUTO_MIGRATE` = `true`
   - `AUTO_SEED_DEMO` = `true`
5. Click **Deploy** / apply changes. Watch Deployments: build →
   deploy → healthcheck. First start takes a little longer
   (migration + seed run before the app answers).

## Verify

- `https://twinn-live-api-production-f2d13016.up.railway.app/health`
  should return:
  `{"status":"ok",...,"auto_migrate":"true","auto_seed_demo":"true","migrate":"ok","seed":"ok"}`
- `.../api/shows` should return the demo show JSON (not 500).
- Deploy Logs should show `AUTO_MIGRATE: database at head` and
  `AUTO_SEED_DEMO: demo refreshed (item_count=10, ...)`.

If health returns 503 with `"migrate":"error"`, read the Deploy
Logs — the alembic error is printed there and in
`bootstrap_error`. Fix the cause (usually DATABASE_URL shape) and
redeploy; migration retries 3 times automatically for Neon
cold-start connection resets.

## ⚠️ After first success: turn seeding OFF

`AUTO_SEED_DEMO=true` resets the demo show on **every** container
start/restart (10 items back to draft, demo orders/bids cleared).
Once `/health` shows `"seed":"ok"` and products load:

- Railway Variables → set `AUTO_SEED_DEMO` = `false` → Deploy.
- `AUTO_MIGRATE=true` can stay on: already-at-head is a no-op,
  and future migrations then apply themselves on deploy.

## Notes

- Defaults are off, so local development is unchanged; local
  `alembic upgrade head` / seed scripts still work as before.
- Migration/seed run in the entrypoint before uvicorn starts, so
  the free single-service settlement dispatcher starts after them.
- No secrets in this zip; DATABASE_URL/REDIS_URL stay only in
  Railway Variables.

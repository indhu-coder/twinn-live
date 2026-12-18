# ShopOn admin lockdown — apply this before sharing the APK/link widely

**Why urgent:** the hosted Railway backend is public, and the demo
seller/buyer quick-fill password is inside the mobile app. Until now
the seeded admin (`admin@twinn.live`) used that same demo password,
so anyone with the APK could log in as admin. This package makes the
admin password come **only** from a new `ADMIN_PASSWORD` environment
variable. Without it, the admin account is locked (deactivated, admin
flag removed, password randomized) on every backend start — even if
`AUTO_SEED_DEMO` is already `false`.

**Backend-only. No APK rebuild needed.** Demo buyer/seller quick-fill
keeps working exactly as before.

## Steps

1. **Unzip** `shopon-admin-lockdown-2026-12-17.zip` over
   `D:\Twinn.live\whatnot-commercial`, overwriting when asked.
   Only `backend\...` files plus this note change.

2. **Check git status** in `D:\Twinn.live\whatnot-commercial`:
   ```
   git status
   ```
   You should see only the backend files from this zip (and this
   note). **No `.env` file must appear.** If a `.env` shows up, stop
   and do not commit it.

3. **Commit and push:**
   ```
   git add backend/app/demo_reset.py backend/app/bootstrap.py backend/app/main.py backend/app/admin.py backend/scripts/seed_demo.py backend/scripts/entrypoint.py backend/tests/test_admin_lockdown.py backend/tests/test_bootstrap.py APPLY-ADMIN-LOCKDOWN.md
   git commit -m "Lock down admin account behind ADMIN_PASSWORD"
   git push
   ```
   If Railway auto-deploys this push before step 4, that is safe:
   the admin simply stays locked until the variable is added.

4. **Railway → your backend service → Variables → add:**
   - `ADMIN_PASSWORD` = a **new, strong password you invent**
     (at least 10 characters; 16+ recommended, different from the
     demo password and from your other passwords).
   - **Never send this password in chat or in a screenshot.**
   - Keep `AUTO_SEED_DEMO` exactly as it is for this one deploy.

5. **Deploy** (adding the variable usually triggers a redeploy by
   itself; if not, use Railway's Deploy/Redeploy button) and wait
   for it to finish.

6. **Verify:**
   - Open `https://<your-railway-domain>/health` — it should say
     `"status": "ok"` and `"admin_sync": "active"`.
     (`"locked"`/`"absent"` means `ADMIN_PASSWORD` is missing or
     shorter than 10 characters; `"error"` with HTTP 503 means check
     the Railway deploy logs.)
   - Log in as `admin@twinn.live` with your **new** password — works.
   - Log in as `admin@twinn.live` with the **demo** password — must
     fail with "Invalid email or password".
   - Demo buyer and demo seller quick-fill login — still works.

7. **After success:** set `AUTO_SEED_DEMO=false` in Railway
   Variables (so restarts stop resetting the demo show), let it
   redeploy, and re-check `/health` + admin login once. The admin
   lockdown still runs on every start either way.

## Local machine

Local admin now works the same way: add `ADMIN_PASSWORD=<your local
admin password>` to `backend\.env` (never share that file), then
restart the backend and/or re-run the demo seed. Without it, local
seeding locks the admin instead of giving it the demo password.
There is no known-password fallback anymore.

## Notes

- To change the admin password later: edit `ADMIN_PASSWORD` in
  Railway Variables and redeploy. Removing it locks the admin.
- Admin routes already re-check `is_admin`/`is_active` in the
  database on every request, so a locked admin loses access
  immediately. One small window: an admin token issued *before*
  this deploy stays valid until it expires (max 1 hour). If you
  want zero window, also change `JWT_SECRET` in Railway Variables
  at the same time — everyone just logs in again.
- Do this **before** sharing the APK or web link widely.

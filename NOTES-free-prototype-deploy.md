# Free prototype deploy — apply notes

Unzip over `D:\Twinn.live\whatnot-commercial` (over cumulative v2 +
category fix). No migration, no frontend change. Local behavior is
unchanged until `FREE_SINGLE_SERVICE=true` is set (only Render sets
it, via `render.yaml`).

Then follow `FREE-DEPLOY-GUIDE.md` step by step:
GitHub private repo → Neon → Upstash → LiveKit Cloud → Render
blueprint → migrate/seed from your machine → Netlify env + deploy →
phone smoke test.

Local restart not required for this zip, but if you restart the
stack anyway everything works as before (Celery path locally).

# Deploy fallbacks

Lankawa runs on Vercel. When the Vercel project is disabled (HTTP 402 on every
route), the same build can run anywhere the `Dockerfile` runs. There are three
deployment paths.

## 1. Vercel Git integration (preferred)

Connect `ArdenoStudio/lankawa` in Vercel → Project → Settings → Git, production
branch `main`. Every push to `main` deploys automatically. Needs no repository
secrets; the connection lives in Vercel.

## 2. Vercel via GitHub Actions

`.github/workflows/deploy-vercel.yml` deploys with the Vercel CLI when these
repository secrets exist:

| Secret | Value |
|--------|-------|
| `VERCEL_TOKEN` | vercel.com/account/tokens |
| `VERCEL_ORG_ID` | Project → Settings → General → Team/Org ID |
| `VERCEL_PROJECT_ID` | Project → Settings → General → Project ID |

Without them the workflow warns and skips.

## 3. Fly.io

`fly.toml` uses the existing `Dockerfile` (standalone Next server, port 3000,
`sin` region, auto-stop at min 0). `.github/workflows/deploy-fly.yml` deploys on
push to `main` and on manual dispatch when `FLY_API_TOKEN` is set:

```bash
flyctl apps create lankawa        # once, or let the first deploy create it
flyctl auth token                 # paste into GitHub → Settings → Secrets
```

Then run **Actions → Deploy Fly → Run workflow** or push to `main`.

## Runtime environment

Both hosts read the same optional variables (see `.env.example`):

- `OCTANE_API_BASE`, `VEHICLE_SNAPSHOT_BASE`, `PROPERTYLK_API_URL`,
  `FOOD_API_BASE`, `LIFE_API_BASE`, `FLOOD_API_BASE` — upstream adapters, each
  with a working default.
- `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` —
  persistence; the app serves live data without them.
- `CRON_SECRET` — required by `/api/cron/*`; without it those routes return 401.
- `RESEND_API_KEY`, `BRIEF_FROM_EMAIL`, `NEXT_PUBLIC_SITE_URL` — morning brief.

Check any deployment with `GET /api/v1/status` and `GET /api/v1/dependencies`.

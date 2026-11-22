# Deployment

## Topology

```
          ┌──────────── CDN / TLS (Caddy, Nginx, Cloudflare) ────────────┐
 www.  →  Landing (static)           app. → Frontend (nginx, proxies /api) │
                                      api. → FastAPI (uvicorn ×N) ─── PostGIS 16
                                              └─ renewals worker (hourly)  │
                                              └─ /data/storage volume (or S3)
```

## 1. Configure

```bash
cp .env.example .env
```
| Variable | Required | Notes |
|---|---|---|
| `ENV` | ✔ | `production` enables HSTS and refuses the default JWT secret |
| `JWT_SECRET` | ✔ | ≥ 32 random chars (`python -c "import secrets;print(secrets.token_urlsafe(48))"`) |
| `DATABASE_URL` |  | Empty → SQLite file `storage/agrosyntra.db` (single machine, nothing to install; schema created on start). For servers with many users: `postgresql+psycopg://user:pass@host:5432/agrosyntra` — PostGIS ≥ 3.3, schema via `alembic upgrade head` |
| `CORS_ORIGINS` | ✔ | JSON list of web origins, e.g. `["https://app.example.com","https://www.example.com"]` |
| `PUBLIC_WEB_URL` | ✔ | Used for Stripe success/cancel redirects |
| `STORAGE_DIR` |  | Index PNGs, zone rasters, note photos. Mount a persistent volume. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |  | Enable card payments, saved cards for renewals, refunds |
| `STAC_URL`, `OPEN_METEO_URL`, `OPEN_METEO_ARCHIVE_URL` |  | Defaults are public endpoints |
| `OPENWEATHER_API_KEY` | ✔ for weather | OpenWeatherMap key (current weather + 5-day/3-hour forecast). New keys can take up to ~2 h to activate |
| `WEATHER_PROVIDER` |  | `openweathermap` (default when a key is set) or `open-meteo` |

Frontend build args: `VITE_API_URL` (empty when served behind the same origin), `VITE_BASEMAP_URL`, `VITE_BASEMAP_ATTRIBUTION`.
Landing build args: `VITE_API_URL` (public API origin), `VITE_APP_URL` (web app origin).

## 2. Run on a server (no Docker)

[`Platform/deploy/cloud`](../deploy/cloud/README.md) sets up an Ubuntu 24.04 server from cloud-init: PostgreSQL 16 +
PostGIS, a Python venv for the API (systemd `agrosyntra-api`, `alembic upgrade head` before each start), Node 22 to
build the web app and landing page, and Caddy for HTTPS and the static files. Every push to `main` redeploys by itself.

```bash
sudo systemd-run --pty --wait -p User=agrosyntra -p EnvironmentFile=/opt/agrosyntra/.env -p WorkingDirectory=/opt/agrosyntra/Backend \
  /opt/agrosyntra-venv/bin/python -m app.cli create-owner owner@example.com    # asks for the password (≥12 chars)
```

### Verify a deployment
```bash
cd Backend && .venv/Scripts/python -m pytest -q                # full backend suite (SQLite, or TEST_DATABASE_URL)
Backend/.venv/Scripts/python Platform/scripts/smoke_stack.py  # end-to-end checks against the running platform
```

## 3. Stripe
1. Dashboard → Developers → Webhooks → endpoint `https://api.example.com/api/v1/billing/stripe/webhook`,
   events `checkout.session.completed`, `checkout.session.async_payment_succeeded`.
2. Put the signing secret in `STRIPE_WEBHOOK_SECRET`.
3. Test with `stripe listen --forward-to localhost:8000/api/v1/billing/stripe/webhook` and test cards.
Without Stripe keys, customers can still pay by **bank transfer**: an invoice is issued and the owner marks it paid
in *Admin → Invoices*, which activates the plan / credits.

## 4. Scheduled work
`agrosyntra-renewals.timer` runs `python -m app.cli renew` hourly (renews free plans, invoices & charges paid plans,
marks past-due, downgrades to Free after the 7-day grace period).

## 5. Scaling notes
- API is stateless except: the login rate limiter (in-process → use Redis when running >1 replica) and
  background jobs (time series, zones) which run in-process via FastAPI `BackgroundTasks`. For heavy use, move
  `app.services.jobs.run` to a queue worker (RQ/Celery/Arq) — the job table and state machine already support it.
- `storage.py` is a local-filesystem store; swap for S3/GCS by re-implementing `put/get/delete`.
- Raster reads are HTTP range requests to AWS us-west-2 — deploy the API in or near that region for best latency.

## 6. Licences you must check before going live
- **Basemap**: the default Esri World Imagery tile URL requires an Esri/ArcGIS licence for commercial use;
  use your own licensed provider (MapTiler, Mapbox, Esri, …) via `VITE_BASEMAP_URL`.
- **OpenWeatherMap**: check your plan’s call limits — forecasts are cached 30 min per ~100 m location.
- **Open-Meteo** (fallback forecast + season history): free API is non-commercial; buy a plan for commercial deployments.
- **Sentinel-2**: free & open (Copernicus) — attribute “Contains modified Copernicus Sentinel data”.

## 7. Mobile release
See [`Mobile/flutter/README.md`](../../Mobile/flutter/README.md). Build with `--dart-define=API_URL=https://api.example.com`,
then `flutter build appbundle` (Play) / `flutter build ipa` (App Store).

## 8. Backups
`agrosyntra-backup.timer` dumps the database (`pg_dump -Fc`, checked with `pg_restore --list` before it replaces
anything) and archives the stored files every day at 02:00 UTC, keeping `BACKUP_KEEP_DAYS` days (default 14) in
`/var/backups/agrosyntra`. `/var/backups/agrosyntra/last-ok` holds the time of the last good backup.

- **Run one now:** `systemctl start agrosyntra-backup`
- **List / restore:** `bash Platform/deploy/backup/restore.sh` lists the backups; `bash Platform/deploy/backup/restore.sh 20261115-0200`
  stops the API, replaces the database and files with that backup and starts it again (asks for `yes` first).
- **Off the server:** backups on the same disk die with the server. Set `BACKUP_RSYNC_TARGET` (for example a Hetzner
  Storage Box, `u123456@u123456.your-storagebox.de:agrosyntra/`, `BACKUP_RSYNC_PORT=23`) and put a private key allowed
  there in `/root/.ssh/id_ed25519` on the server; every backup is then copied there. Or turn on the
  provider's volume snapshots.
- **Test a restore** on a spare server at least once before launch and after big migrations.

## 9. Errors
Every unexpected API error (with its traceback and the reference shown to the user) and every error in users'
browsers (window errors, unhandled promises, screens that failed to draw) is listed in **Admin → Errors** for 30 days;
the same error within a day is one row with a count. Browser reports carry the error, the page path without its query
string and the build, nothing about the user. For alerts, set `SENTRY_DSN` (and `RELEASE`): both kinds are then also
sent to Sentry. The API's traceback log is also kept in `storage/logs/api-errors.log`.

# Testing

## Backend — inside the production image (recommended)

```bash
docker compose --profile test run --rm api-test      # builds the API image with dev deps, starts db-test, runs pytest
docker compose --profile test stop db-test
```
Runs on Python 3.12 with the exact pinned `requirements.txt` against `postgis/postgis:16-3.4` — the same
environment as production. Opt-in live tests: `AGS_LIVE=1` (real Sentinel-2) and `OPENWEATHER_API_KEY=…`
(real OpenWeatherMap) are passed through from your shell / `.env`.

## Backend — local venv

```bash
cd Backend
docker compose --profile test up -d db-test          # or any PostGIS on localhost:5433, see below
.venv/Scripts/python -m pytest -q                     # bin/python on macOS/Linux
.venv/Scripts/ruff check app tests
```

Without Docker, any PostgreSQL ≥ 15 with PostGIS ≥ 3.3 works: create database `agrosyntra_test` owned by
`agrosyntra`/`agrosyntra` on `localhost:5433`, or point `TEST_DATABASE_URL` at your own. The suite **drops and
re-creates the `public` schema** of that database on every run — never point it at real data.

| File | Needs | Covers |
|---|---|---|
| `test_units.py` (15) | nothing | Argon2/JWT, RBAC matrix, geometry validation/repair, GeoJSON + Shapefile import, index maths & PNG, Earth Search scale/offset, zoning on a synthetic gradient, grid/zone sampling, soil advice, prescription totals + exports, NDVI anomalies |
| `test_api.py` (19) | PostGIS | auth & refresh rotation, rate limit, tenant isolation, RBAC, plan limits, imports/exports, metered analysis (deduct / cache / refund / 402), prescriptions, sampling, trials, operations, PDFs, photos, owner admin, pricing, credits, refunds, audit, suspension, renewals, cancel-at-period-end, platform tagging |
| `test_jobs.py` (7 + 1 live) | PostGIS | **time-series job** (6 scenes × 2 indices, credits, PNGs, re-run reuse, insights), flaky scenes skipped, catalog outage → job failed + credits refunded, plan gating; **zone job** (3 ordered zones, area conservation, west→east gradient, raster PNG) → zone sampling → prescription; all-cloudy → failed + refund. Live: real time-series + zone jobs via the API |
| `test_weather.py` (8 + 1 live) | PostGIS for 3 | OpenWeatherMap normalization (units, local time zone, daily aggregation), FAO-56 Ra & Hargreaves ET₀, 3-hour spray windows, provider selection, key accepted as bare key or pasted sample URL, API with PostgreSQL cache (2 upstream calls, then cached), missing key → 400, rejected key → 502, tenant isolation, season GDD/rain. Live: real OWM current + forecast |
| `test_stripe.py` (3) | PostGIS | card checkout parameters, **signed** webhook (tampered signature rejected), plan activation, idempotent re-delivery, saved card → off-session renewal, declined renewal → past due, Stripe refund, card payments disabled without keys. Stripe's HTTP layer is stubbed; signature verification is real |

In `test_jobs.py` only satellite I/O is replaced (`search_scenes`, `read_bands` return synthetic rasters on the field’s
real UTM grid); the job runner, zoning, vectorization, PostGIS and storage are production code.

## Full stack (Docker Compose)

```bash
docker compose up -d --build --wait
Backend/.venv/Scripts/python Platform/scripts/smoke_stack.py
```
23 checks against the running containers: health, OpenAPI, nginx SPA + deep links + security headers, homepage
production build, `/api` proxy, CORS allow/deny, register → field → credits, **live Sentinel-2 NDVI inside the
container**, PNG from the storage volume, weather, owner CLI, admin RBAC, per-platform usage, renewals worker,
Alembic head. Uses `127.0.0.1` because another local dev server on `::1` can shadow Docker’s port mapping.

## Frontend & Landing

```bash
cd Frontend && npm run typecheck && npm test && npm run build
cd Landing && npm run build
```

## Mobile

```bash
cd Mobile && flutter analyze && flutter test
```

## Results log

| Date | Suite | Result |
|---|---|---|
| 2026-10-23 | Backend unit (15) | ✅ pass |
| 2026-10-23 | Backend integration (19), native PostgreSQL 16.15 + PostGIS 3.6.2 | ✅ pass (one test-data bug fixed) |
| 2026-10-23 | Background jobs (7) + weather (7) + Stripe (3) | ✅ pass — Stripe tests caught a real bug: stripe-python 16 webhook objects aren’t dicts, so every paid checkout would have failed to activate; fixed |
| 2026-10-23 | Live background jobs via API (real Sentinel-2) | ✅ time series + zone build, 50 s |
| 2026-10-23 | Full suite **inside the production image** (Py 3.12, pinned deps, postgis 16-3.4) | ✅ 51 passed, 2 skipped (opt-in live tests) in 59 s |
| 2026-10-23 | Docker Compose clean first boot + smoke test | ✅ 23/23 with the OpenWeatherMap key configured |
| 2026-10-23 | Live Sentinel-2 NDVI/NDMI/NDWI on a 15 ha field | ✅ NDVI 0.50, NDMI 0.08, NDWI −0.46 (2026-08-31), identical inside the container |
| 2026-10-23 | Live productivity zones (3 seasons, 6 scenes) | ✅ 3 zones, 14.83 / 14.86 ha, 37 s |
| 2026-10-23 | Frontend typecheck + vitest (3) + build · HomePage build | ✅ pass |
| 2026-10-23 | Live OpenWeatherMap (current + 5-day/3-hour forecast) | ✅ pass |
| 2026-10-23 | Full suite inside the production image **with both live tests enabled** | ✅ 54 passed, 0 skipped in 54 s |
| 2026-10-23 | Mobile | ⏳ not compiled — Flutter SDK not installed |

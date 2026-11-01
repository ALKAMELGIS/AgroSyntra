# AgroSyntra — phased implementation plan

Legend: ✅ built & verified · 🧪 built, not yet verified by a test or live run ·
🟡 built, needs external setup / device build · ⏳ planned, not built

> 2026-10-23: 54 backend tests (including live Sentinel-2 and OpenWeatherMap) pass inside the
> production Docker image; the Compose stack boots clean and passes the end-to-end smoke test. See [TESTING.md](TESTING.md).

## Phase 0 — Foundations
- ✅ Monorepo: `Backend/`, `Frontend/`, `HomePage/`, `Mobile/`, `DesignSystem/`, `docs/`
- ✅ Design tokens: one `tokens.json` → CSS (web) + Dart (mobile)
- ✅ Docker Compose: PostGIS 16, API, renewals worker, web, homepage — clean first boot verified, all services healthy, 23/23 smoke checks; `api-test` runs the suite inside the production image
- ✅ Alembic initial migration (frozen DDL generated from the models) — applied by every test run

## Phase 1 — Identity, tenancy, RBAC
- ✅ Argon2id hashing, JWT access tokens (unit-tested)
- ✅ Rotating refresh tokens with reuse detection, logout, password change
- ✅ Organizations, memberships, invitations, 5 roles, permission matrix (matrix ✅ unit-tested)
- ✅ Tenant isolation via verified `X-Org-Id` + 404 on other tenants’ IDs
- ✅ Login/registration rate limiting, audit log
- ⏳ Email verification, password-reset email (needs SMTP), MFA, SSO

## Phase 2 — Farms, fields, seasons (GIS core)
- ✅ Geometry validation/repair, geodesic area, GeoJSON + zipped-Shapefile parsing (unit-tested)
- ✅ Farms, fields (PostGIS), seasons, crop per season, import/export API, plan limits
- ✅ Web GIS workspace (MapLibre): satellite basemap, field list with thumbnails, polygon drawing, import (type-checked & built; not yet clicked through against a live API)

## Phase 3 — Remote sensing
- ✅ Sentinel-2 L2A scene search (Earth Search STAC) — **verified live**
- ✅ NDVI / NDMI / NDWI from COGs, SCL cloud masking, field clipping, PNG + stats — **verified live**
- ✅ Metered analysis endpoint, caching, observation storage
- ✅ Time-series and zone-map background jobs — success, partial failure, outage → refund (tests) and live against real Sentinel-2 via the API
- ✅ MapSwipe comparison component (built)

## Phase 4 — Precision agronomy
- ✅ Productivity zones from multi-season normalised NDVI — **verified live** (3 seasons, 6 scenes) and unit-tested
- ✅ Prescription totals & savings, GeoJSON + Shapefile export (unit-tested)
- ✅ Grid and zone-based soil-sampling point generation (unit-tested); rule-based soil recommendations
- ✅ Zone-map, prescription, sampling-plan, lab-result and trial APIs
- ⏳ ISOXML (ISO 11783-10) task export, yield-monitor data import, manual zone editing

## Phase 5 — Operations, weather, decision support, reports
- ✅ Operations log, scouting notes with photo upload
- ✅ Weather via **OpenWeatherMap** (current + 5-day/3-hour forecast, Hargreaves ET₀, 3-hour spray windows, PostgreSQL cache); Open-Meteo as fallback provider. Season rain/GDD from the Open-Meteo archive (OWM history is a separate paid plan). Tested with recorded payloads and live against OpenWeatherMap
- ✅ Decision support: anomaly detection, growth trend, moisture stress, heterogeneity (unit-tested; statistical/rule-based, not ML)
- ✅ PDF field reports and invoices
- ⏳ LLM-written narrative summaries

## Phase 6 — Subscriptions, payments, credits
- ✅ Plans Free/Basic/Professional/Enterprise, admin-editable prices/limits/features/credits
- ✅ Plan changes, renewals job, past-due → downgrade, cancel at period end
- ✅ Invoices (sequential numbers, PDF), manual bank-transfer settlement, refunds with credit reversal
- ✅ Stripe Checkout, saved cards, off-session renewals, signed webhooks, card refunds — tested with a stubbed Stripe API and real signature verification
- 🟡 Not yet exercised against Stripe’s real test mode — needs your `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`
- ✅ Credit wallet, append-only ledger, automatic deduction + refund on failure, credit packs, usage tracking

## Phase 7 — Owner admin panel
- ✅ Overview (MRR, revenue, users, orgs, area), users, organizations, roles, plan override, credits, plans &
  pricing, credit packs, credit costs, subscriptions, renewals trigger, invoices, payments/refunds, usage by
  platform, platform settings, audit log (API ✅ via integration tests; admin UI built but not yet clicked through)

## Phase 8 — Mobile (Flutter, Android + iOS)
- 🟡 Login, org switch, field list, satellite map with index overlay, GPS notes with camera/gallery,
  soil-sample collection with distance/bearing, weather sheet — **source only, not compiled** (no Flutter SDK)
- ⏳ Offline cache & background sync, push notifications

## Phase 4b — Field workspace, productivity v2, VRA v2 (2026-10-31)
- ✅ Fixed: prescription creation (NameError), cross-field band cache, shared zone PNG deletion, unvalidated rates,
  stale analyses after boundary edits, overlapping/gapped zone polygons (now an exact coverage of the field)
- ✅ Map-first workspace: top bar (farm, season, crop, field search, imagery date, account), farm-grouped explorer with
  filters/favourites/visibility, layer manager (visibility + opacity), hover, docked detail panel, bottom analytics,
  mobile bottom sheet; boundary vertex editing, split, merge, archive, groups — all on the single MapLibre map
- ✅ Productivity v2: NDVI/NDRE/EVI/MSAVI/GNDVI, quantile/k-means/Jenks/equal interval/custom, per-season weighting,
  minimum observations, crop-calendar season windows, scene gallery with include/exclude, stable-area %, versions,
  merge/split/reclassify, comparison, single-date vegetation zones, imported zone layers (alembic 0005)
- ✅ VRA v2: seeding/fertilization/spraying/irrigation/multiple, min/max/price/notes, live server preview, per-zone
  quantities & cost, trial control strips applied in totals + exports, Shapefile/GeoJSON/CSV/GeoTIFF, export re-validation
- ✅ Jobs: cooperative cancel, automatic failure + refund of jobs whose process died
- ⏳ ISOXML, yield-monitor import, background worker process

## Phase 9 — Hardening (next)
- ⏳ Run `docker compose --profile test run --rm api-test` in CI (GitHub Actions)
- ⏳ End-to-end browser tests (Playwright) of the workspace and admin panel
- ⏳ Queue worker for jobs, Redis rate limiter, S3 storage, observability (OpenTelemetry)

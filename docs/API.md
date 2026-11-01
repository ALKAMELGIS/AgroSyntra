# API reference

Base URL: `/api/v1` · Interactive docs: `/docs` (Swagger) and `/redoc` · Full schema: [`openapi.json`](openapi.json)
(95 paths, 123 operations).

## Conventions

| Header | Purpose |
|---|---|
| `Authorization: Bearer <access_token>` | 15-minute JWT from `/auth/login`, `/auth/register` or `/auth/refresh` |
| `X-Org-Id: <uuid>` | Tenant context — required on every tenant-scoped route; must be one of the caller’s memberships |
| `X-Client-Platform: web\|android\|ios` | Recorded with usage events and sessions |

Errors: `{"detail": {"code": "...", "message": "..."}}` — `401 unauthorized`, `402 insufficient_credits`,
`403 forbidden | plan_limit`, `404 not_found` (also for other tenants’ resources), `409 conflict`,
`422 validation_error`, `429 rate_limited`, `502 upstream_error` (Sentinel / weather / Stripe).

Metered routes deduct credits **before** running and refund automatically on failure. Costs: `GET /credit-costs`.

## Auth
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | `{email, password(≥10), full_name, org_name}` → tokens; creates org + Free plan + 20 credits |
| POST | `/auth/login` | rate-limited per IP+email |
| POST | `/auth/refresh` | rotates the refresh token; reuse of an old token revokes all sessions |
| POST | `/auth/logout` | revokes a refresh token |
| GET/PATCH | `/auth/me` | profile + memberships with effective permissions |
| POST | `/auth/change-password` | revokes all refresh tokens |

## Organizations & team
`POST /orgs` · `GET/PATCH /orgs/current` · `GET /orgs/current/members` ·
`PATCH|DELETE /orgs/current/members/{user_id}` · `POST|GET /orgs/current/invitations` ·
`DELETE /orgs/current/invitations/{id}` · `POST /invitations/accept {token}`

## Farms, seasons, fields
`GET|POST /farms` · `PATCH|DELETE /farms/{id}` (fields are kept) · `GET|POST /seasons` · `PATCH /seasons/{id}` · `DELETE /seasons/{id}?force` (409 while crop records use it)
`GET|POST /field-groups` · `PATCH|DELETE /field-groups/{id}`
`GET /fields?season_id&farm_id&group_id&status&q` · `POST /fields {name, geometry(GeoJSON Polygon|MultiPolygon, WGS84), farm_id, group_id, status active|fallow|archived, irrigation, soil_type}`
`POST /fields/import?farm_id` (multipart `file`: .geojson/.json or zipped Shapefile) · `GET /fields/export.geojson?ids=a,b`
`GET|PATCH|DELETE /fields/{id}` — a `geometry` PATCH drops stored index observations and marks zone maps `stale`
`GET /fields/{id}/export?format=geojson|shp` · `POST /fields/{id}/split {line, names[]}` · `POST /fields/merge {field_ids[], name}`
`PUT|DELETE /fields/{id}/favorite` (per user) · `PUT /fields/{id}/crops` · `DELETE /fields/{id}/crops/{season_id}` · `GET /fields/{id}/summary`

## Remote sensing
| Method | Path | Credits |
|---|---|---|
| GET | `/fields/{id}/scenes?start&end&max_cloud` | 0 — Sentinel-2 L2A scenes (one per date, least cloudy tile) |
| POST | `/fields/{id}/analysis {scene_id, index: ndvi\|ndmi\|ndwi, stretch: absolute\|relative}` | 1 (cached → 0) |
| GET | `/fields/{id}/observations?index&start&end` | 0 |
| GET | `/observations/{id}/image.png` | 0 — RGBA PNG; place with the observation’s `corners` (TL, TR, BR, BL) |
| POST | `/fields/{id}/timeseries {start, end, indices[], max_cloud, max_scenes}` → job | 3 |
| GET | `/jobs/{id}` · `/jobs` | 0 — status `queued|running|succeeded|failed|cancelled`; jobs whose process died are failed + refunded |
| POST | `/jobs/{id}/cancel` | 0 — stops at the next checkpoint; credits refunded |

## Precision agriculture
| Method | Path | Credits |
|---|---|---|
| POST | `/fields/{id}/zone-maps {n_zones 2–7, method quantile\|kmeans\|jenks\|equal_interval\|custom, custom_breaks[], index ndvi\|ndre\|evi\|msavi\|gndvi, years, per_year, max_cloud, min_obs_fraction, weighting season\|scene, months[m1,m2], use_crop_seasons, scene_ids[], class_names[]}` → job | 5 |
| GET | `/fields/{id}/zone-candidates?years&max_cloud&month_start&month_end&use_crop_seasons` — scenes per season window (no pixels read) | 0 |
| POST | `/fields/{id}/vegetation-zones {scene_id, index, n_zones, method}` → job (single-date status, `source=vegetation`) | 5 |
| POST | `/fields/{id}/zone-maps/import` (multipart `file`, `attribute`, `name`) — custom GIS layer clipped to the field | 0 |
| GET | `/fields/{id}/zone-maps` · `/zone-maps/{id}` (GeoJSON, params, stats: stable %, seasons used/available, candidates) · `/zone-maps/{id}/image.png` | 0 |
| POST | `/zone-maps/{id}/edit {op merge\|split\|reclassify\|replace\|rename, zone_ids[], zone_class, line, features, class_names}` → new version | 0 |
| GET | `/zone-maps/{a}/compare/{b}` (area cross-tab + agreement %) · `/zone-maps/{id}/export?format=geojson\|csv\|shp` · `DELETE ?force` | 0 |
| POST | `/fields/{id}/prescriptions {zone_map_id, name, kind planting\|fertilizer\|crop_protection\|irrigation\|multiple, products[{name, unit, standard_rate, rates{zone: rate}, min_rate, max_rate, price_per_unit, currency, notes}], trial, zone_notes, notes}` | 0 |
| POST | `/prescriptions/preview` (same body) → summary: quantities per zone, cost, coverage, errors, warnings | 0 |
| GET/PUT/DELETE | `/prescriptions/{id}` | 0 |
| GET | `/prescriptions/{id}/export?format=shp\|geojson\|csv\|tif&resolution_m` — re-validated; 422 `invalid_prescription` if not exportable | 2 |
| POST | `/fields/{id}/sampling-plans {strategy grid\|zones, zone_map_id, cell_size_ha, points_per_zone, buffer_m, start_number}` | 1 |
| GET | `/fields/{id}/sampling-plans` · `/sampling-plans/{id}` (points, zone averages, recommendations) | 0 |
| PATCH | `/sample-points/{id} {status, collected_lon, collected_lat, depth_cm, results{ph, om, n, p, k…}}` | 0 |
| GET | `/sampling-plans/{id}/export?format=geojson\|csv` | 0 |
| — | `/trials`, `/trials/{id}`, `/trials/{id}/treatments`, `/trials/{id}/plots`, `/trials/{id}/observations` | 0 |

## Operations, notes, weather, insights, reports, analytics
`GET|POST /operations` · `PUT|DELETE /operations/{id}` · `GET|POST /notes` · `PATCH|DELETE /notes/{id}` ·
`POST /notes/{id}/photos` (JPEG/PNG/WebP/HEIC ≤ 20 MB, ≤ 10 per note) · `GET /notes/{id}/photos/{i}` ·
`GET /fields/{id}/weather` (current, 3-hourly/hourly steps, daily, spray windows; `provider` = `openweathermap` | `open-meteo`, `step_hours`) · `GET /fields/{id}/weather/season?start&base_temp` ·
`GET /fields/{id}/insights` · `GET /fields/{id}/report.pdf` (2 credits) · `GET /analytics/overview`

## Billing & credits
`GET /plans` (public) · `GET /credit-packs` (public) · `GET /credit-costs` (public) · `GET /billing` ·
`POST /billing/change-plan {plan_code, interval month|year, method stripe|manual}` → `checkout_url` (Stripe) or open invoice ·
`POST /billing/cancel` · `POST /billing/resume` · `POST /billing/credit-packs/{id}/buy {method}` ·
`POST /billing/invoices/{id}/pay` · `GET /billing/invoices` · `GET /billing/invoices/{id}/pdf` ·
`GET /billing/credits/transactions` · `GET /billing/subscription/history` · `POST /billing/stripe/webhook` (Stripe-signed)

## Owner admin (`is_superadmin` only)
`GET /admin/overview` · `GET /admin/analytics/usage?days` · `GET /admin/users?q&page&size` · `GET|PATCH /admin/users/{id}` ·
`GET /admin/organizations` · `GET|PATCH /admin/organizations/{id}` · `PATCH /admin/organizations/{id}/members/{user_id}` ·
`POST /admin/organizations/{id}/subscription` · `POST /admin/organizations/{id}/credits {amount, note}` ·
`POST /admin/credit-transactions/{id}/refund` · `GET|POST /admin/plans` · `PATCH /admin/plans/{id}` ·
`GET|POST /admin/credit-packs` · `PUT /admin/credit-packs/{id}` · `GET /admin/subscriptions` · `POST /admin/billing/run-renewals` ·
`GET /admin/invoices` · `POST /admin/invoices/{id}/mark-paid|void` · `GET /admin/payments` · `POST /admin/payments/{id}/refund` ·
`GET /admin/settings` · `PUT /admin/settings/{key}` · `GET /admin/audit?action&org_id`

## Example

```bash
TOKEN=$(curl -s localhost:8000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"..."}' | jq -r .access_token)
ORG=$(curl -s localhost:8000/api/v1/auth/me -H "Authorization: Bearer $TOKEN" | jq -r '.memberships[0].org_id')
curl -s localhost:8000/api/v1/fields -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG"
```

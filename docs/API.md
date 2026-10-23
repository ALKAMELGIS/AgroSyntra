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
`GET|POST /farms` · `PATCH|DELETE /farms/{id}` · `GET|POST /seasons` · `DELETE /seasons/{id}`
`GET /fields?season_id&farm_id&q` · `POST /fields {name, geometry(GeoJSON Polygon|MultiPolygon, WGS84)}`
`POST /fields/import` (multipart `file`: .geojson/.json or zipped Shapefile) · `GET /fields/export.geojson`
`GET|PATCH|DELETE /fields/{id}` · `PUT /fields/{id}/crops` · `DELETE /fields/{id}/crops/{season_id}` · `GET /fields/{id}/summary`

## Remote sensing
| Method | Path | Credits |
|---|---|---|
| GET | `/fields/{id}/scenes?start&end&max_cloud` | 0 — Sentinel-2 L2A scenes (one per date, least cloudy tile) |
| POST | `/fields/{id}/analysis {scene_id, index: ndvi\|ndmi\|ndwi, stretch: absolute\|relative}` | 1 (cached → 0) |
| GET | `/fields/{id}/observations?index&start&end` | 0 |
| GET | `/observations/{id}/image.png` | 0 — RGBA PNG; place with the observation’s `corners` (TL, TR, BR, BL) |
| POST | `/fields/{id}/timeseries {start, end, indices[], max_cloud, max_scenes}` → job | 3 |
| GET | `/jobs/{id}` · `/jobs` | 0 |

## Precision agriculture
| Method | Path | Credits |
|---|---|---|
| POST | `/fields/{id}/zone-maps {n_zones 2–7, method quantile\|kmeans, years, per_year, max_cloud}` → job | 5 |
| GET | `/fields/{id}/zone-maps` · `/zone-maps/{id}` (GeoJSON) · `/zone-maps/{id}/image.png` · DELETE | 0 |
| POST | `/fields/{id}/prescriptions {zone_map_id, name, kind, products[{name, unit, standard_rate, rates{zone: rate}}]}` | 0 |
| GET/PUT/DELETE | `/prescriptions/{id}` | 0 |
| GET | `/prescriptions/{id}/export?format=shp\|geojson` | 2 |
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

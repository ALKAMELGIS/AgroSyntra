# Architecture

```
AgroSyntra/
├── Backend/        FastAPI · SQLAlchemy 2 · GeoAlchemy2 · PostGIS · rasterio
│   ├── app/core        config, security (Argon2id, JWT), permissions (RBAC), rate limiting
│   ├── app/db          engine/session, declarative base
│   ├── app/models      ORM models grouped by domain
│   ├── app/schemas     Pydantic request/response models
│   ├── app/api         dependencies + versioned routers (/api/v1/...)
│   ├── app/services    domain logic (sentinel, indices, zoning, sampling, credits, billing, payments, weather, reports, insights)
│   ├── alembic/        migrations
│   └── tests/          pytest (real PostGIS)
├── Frontend/       Next.js 16 · React 19 · TypeScript · MapLibre GL — farmer/agronomist workspace + /admin owner panel
├── Frontend/site/        Next.js 16 · React 19 — public landing page, prerendered HTML (pricing from API)
├── Mobile/         android/ (WebView app) · flutter/ (Android & iOS field app)
├── Platform/       scripts · deploy · docs · e2e · ml  (design tokens: Frontend/design-tokens)
```

## Multi-tenancy

- `organizations` are tenants. A `user` belongs to many organizations through `memberships(role)`.
- Every tenant-owned table has a non-null `org_id` FK and index.
- The client sends `X-Org-Id`. `get_org_context` loads the membership for (`user`, `org`) and
  rejects the request if it does not exist or the org is suspended. Repositories always filter
  by `ctx.org.id`; a resource ID from another tenant returns **404**, not 403, to avoid
  leaking existence.
- Platform owners (`users.is_superadmin`) access cross-tenant data **only** via `/api/v1/admin/*`.
  All admin mutations are written to `audit_logs`.

## RBAC

| Permission | owner | admin | agronomist | operator | viewer |
|---|---|---|---|---|---|
| org:manage | ✔ | ✔ | | | |
| members:manage | ✔ | ✔ | | | |
| billing:manage | ✔ | ✔ | | | |
| billing:read | ✔ | ✔ | ✔ | | |
| fields:read | ✔ | ✔ | ✔ | ✔ | ✔ |
| fields:write | ✔ | ✔ | ✔ | | |
| analysis:run | ✔ | ✔ | ✔ | | |
| prescriptions:write | ✔ | ✔ | ✔ | | |
| sampling:write | ✔ | ✔ | ✔ | ✔ | |
| trials:write | ✔ | ✔ | ✔ | | |
| operations:write | ✔ | ✔ | ✔ | ✔ | |
| notes:write | ✔ | ✔ | ✔ | ✔ | |
| reports:create | ✔ | ✔ | ✔ | | |

Source of truth: `Backend/app/core/permissions.py`.

## Credits

`credit_wallets` (one per org) + append-only `credit_transactions` (`grant`, `purchase`,
`charge`, `refund`, `adjustment`, `expire`). Paid actions use `credits.metered(...)`:
the wallet row is locked (`SELECT … FOR UPDATE`), the cost is deducted and committed, the
action runs, and if it raises, a compensating `refund` transaction is written. Costs live in
`platform_settings["credit_costs"]` and are editable in the admin panel.

## Remote sensing pipeline

1. STAC search (`sentinel-2-l2a`) intersecting the field, sorted by date, filtered by cloud cover.
2. For each band (`green`, `red`, `nir`, `swir16`, `scl`) read only the field window from the COG
   over HTTP (`/vsicurl/`), resampled to the 10 m grid.
3. Apply scale/offset from STAC `raster:bands`, mask SCL classes 0,1,3,8,9,10,11, mask outside polygon.
4. Compute index, statistics, and a colorized RGBA PNG; return the PNG's 4 corner coordinates
   for a MapLibre `image` source.
5. Observations are persisted in `index_observations` for time series and insights.

## Clients

- All clients send `X-Client-Platform: web|android|ios` → recorded in `usage_events` for admin analytics.
- Same REST API and tokens across platforms → synchronized cross-platform access.

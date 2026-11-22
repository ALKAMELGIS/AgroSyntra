# AgroSyntra

Precision-agriculture platform — satellite crop monitoring, productivity zones, variable-rate prescriptions,
soil sampling, field trials, operations, weather and analytics — for **Web**, **Android** and **iOS**,
with multi-tenant accounts, subscriptions, a credit wallet and an owner admin panel.

| Folder | What | Stack |
|---|---|---|
| [`Backend/`](Backend) | REST API, GIS & remote-sensing engine, billing | FastAPI · SQLAlchemy 2 · PostGIS · rasterio |
| [`Frontend/`](Frontend) | Pro web workspace + `/admin` owner panel | React 18 · TypeScript · Vite · MapLibre GL |
| [`Landing/`](Landing) | Public landing page (live pricing, legal pages) | React · TypeScript · Vite |
| [`Mobile/`](Mobile) | Android app and Flutter field app | Android · Flutter |
| [`Platform/`](Platform) | Launch scripts, deployment, docs, end-to-end tests, ML training | PowerShell · Bash · Playwright |

The full tree and where to change what: [STRUCTURE.md](STRUCTURE.md).

On Windows, double-click `AgroSyntra.vbs` (or `start.cmd`): it installs what is missing, starts everything and keeps
the folder updated from GitHub.

No Docker anywhere: on a computer the database is SQLite by default (one file) or a local PostgreSQL; on a server,
[`Platform/deploy/cloud`](Platform/deploy/cloud) installs PostgreSQL + PostGIS, the API and Caddy as plain services.

- Web app: http://localhost:5173 · Landing page: http://localhost:5174 · API docs: http://localhost:8000/docs
- First owner: `cd Backend && .venv/Scripts/python -m app.cli create-owner you@example.com`

## Local development

```bash
# database: nothing to start for SQLite; for PostgreSQL set DATABASE_URL in Backend/.env
# API
cd Backend && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt   # (bin/ on macOS/Linux)
alembic upgrade head && uvicorn app.main:app --reload
# web (proxies /api to :8000)
cd Frontend && npm install && npm run dev
# landing page
cd Landing && npm install && npm run dev
```

## Documentation
- [Phased plan & status](Platform/docs/PHASES.md)
- [Launch plan: Hostinger, Supabase, blockers, cost](Platform/docs/LAUNCH_PLAN.md) · [Scaling plan: isolation, owner centre, capacity, risks, code tree](Platform/docs/SCALING_PLAN.md) (Arabic)
- [Architecture, tenancy, RBAC, credits](Platform/docs/ARCHITECTURE.md)
- [API reference](Platform/docs/API.md) · machine-readable [`openapi.json`](Platform/docs/openapi.json)
- [Deployment](Platform/docs/DEPLOYMENT.md) · [Testing](Platform/docs/TESTING.md) · [Security](Platform/docs/SECURITY.md)
- [Design system](Platform/docs/DESIGN_SYSTEM.md) · [Workflow analysis (clean-room)](Platform/docs/WORKFLOW_ANALYSIS.md)

## Data & attributions
Contains modified Copernicus Sentinel data (via Element 84 Earth Search on AWS Open Data). Weather by Open-Meteo.
Basemap imagery is configurable — make sure your tile provider’s licence covers your use.

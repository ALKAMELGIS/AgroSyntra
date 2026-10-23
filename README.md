# AgroSyntra

Precision-agriculture platform — satellite crop monitoring, productivity zones, variable-rate prescriptions,
soil sampling, field trials, operations, weather and analytics — for **Web**, **Android** and **iOS**,
with multi-tenant accounts, subscriptions, a credit wallet and an owner admin panel.

| Folder | What | Stack |
|---|---|---|
| [`Backend/`](Backend) | REST API, GIS & remote-sensing engine, billing | FastAPI · SQLAlchemy 2 · PostGIS · rasterio |
| [`Frontend/`](Frontend) | Pro web workspace + `/admin` owner panel | React 18 · TypeScript · Vite · MapLibre GL |
| [`HomePage/`](HomePage) | Public marketing site (live pricing) | React · TypeScript · Vite |
| [`Mobile/`](Mobile) | Field app for Android & iOS | Flutter · MapLibre |
| [`DesignSystem/`](DesignSystem) | “Syntra UI” tokens → CSS + Dart | Node script |
| [`docs/`](docs) | Plan, architecture, API, deployment, testing | — |

## Quick start (Docker)

```bash
cp .env.example .env          # set JWT_SECRET
docker compose up -d --build
docker compose exec api python -m app.cli create-owner you@example.com
```

- Web app: http://localhost:5173 · HomePage: http://localhost:5174 · API docs: http://localhost:8000/docs

## Local development

```bash
# database only
docker compose up -d db
# API
cd Backend && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt   # (bin/ on macOS/Linux)
alembic upgrade head && uvicorn app.main:app --reload
# web (proxies /api to :8000)
cd Frontend && npm install && npm run dev
# homepage
cd HomePage && npm install && npm run dev
```

## Documentation
- [Phased plan & status](docs/PHASES.md)
- [Architecture, tenancy, RBAC, credits](docs/ARCHITECTURE.md)
- [API reference](docs/API.md) · machine-readable [`docs/openapi.json`](docs/openapi.json)
- [Deployment](docs/DEPLOYMENT.md) · [Testing](docs/TESTING.md) · [Security](docs/SECURITY.md)
- [Design system](docs/DESIGN_SYSTEM.md) · [Workflow analysis (clean-room)](docs/WORKFLOW_ANALYSIS.md)

## Data & attributions
Contains modified Copernicus Sentinel data (via Element 84 Earth Search on AWS Open Data). Weather by Open-Meteo.
Basemap imagery is configurable — make sure your tile provider’s licence covers your use.

# Backend

The AgroSyntra API: accounts and organisations, fields, Sentinel-2 imagery and indices, zones and prescriptions,
irrigation, weather, sensors, machinery, the AI advisor, reports and billing. Python 3.12 · FastAPI · SQLAlchemy 2 ·
PostgreSQL + PostGIS (SQLite on a single computer).

| Path | What it holds |
|---|---|
| `app/main.py` | the FastAPI app: routers, error handling, startup |
| `app/api/v1/` | HTTP endpoints, one file per area; `router.py` mounts them |
| `app/services/` | the logic behind the endpoints (one module per job; sub-packages for Deere, fleet, sensors, reports) |
| `app/models/` | database tables, grouped by area (`agro.py` fields and seasons, `precision.py` zones, `billing.py` …) |
| `app/schemas/` | request and response shapes |
| `app/core/` | `config.py` (every setting, read from `.env`), security, permissions, errors |
| `alembic/` | migrations: `alembic upgrade head` |
| `tests/` | `python -m pytest -q` (SQLite by default; `TEST_DATABASE_URL` for PostgreSQL) |

Run locally: `python -m venv .venv`, install `requirements-dev.txt`, `alembic upgrade head`, then
`uvicorn app.main:app --reload`. Admin commands: `python -m app.cli --help`.

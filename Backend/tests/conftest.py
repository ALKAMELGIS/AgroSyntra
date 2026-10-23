import os
import uuid

import pytest

# Point the app at the test database before anything imports settings.
os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://agrosyntra:agrosyntra@localhost:5433/agrosyntra_test"))
os.environ.setdefault("STORAGE_DIR", os.path.join(os.path.dirname(__file__), ".storage"))
os.environ.setdefault("JWT_SECRET", "test-secret-test-secret-test-secret-123")


def _db_available() -> bool:
    from sqlalchemy import create_engine, text

    try:
        with create_engine(os.environ["DATABASE_URL"]).connect() as c:
            c.execute(text("SELECT 1"))
        return True
    except Exception:  # noqa: BLE001
        return False


DB = _db_available()
needs_db = pytest.mark.skipif(not DB, reason="PostGIS test database not reachable (set TEST_DATABASE_URL)")


@pytest.fixture(scope="session")
def migrated():
    if not DB:
        pytest.skip("no database")
    from alembic.config import Config
    from sqlalchemy import create_engine, text

    from alembic import command

    eng = create_engine(os.environ["DATABASE_URL"])
    with eng.begin() as c:
        c.execute(text("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"))
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "alembic"))
    command.upgrade(cfg, "head")
    yield


@pytest.fixture()
def client(migrated):
    from fastapi.testclient import TestClient

    from app.core.ratelimit import limiter
    from app.main import app

    limiter.reset()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def db(migrated):
    from app.db.session import SessionLocal

    s = SessionLocal()
    yield s
    s.close()


class Account:
    def __init__(self, client, email: str, token: str, org_id: str):
        self.client, self.email, self.token, self.org_id = client, email, token, org_id

    @property
    def h(self):
        return {"Authorization": f"Bearer {self.token}", "X-Org-Id": self.org_id}


@pytest.fixture()
def make_account(client):
    def make(org_name="Green Acres", email=None, password="super-secret-pass"):
        email = email or f"u{uuid.uuid4().hex[:10]}@example.com"
        r = client.post("/api/v1/auth/register", json={"email": email, "password": password, "full_name": "Test", "org_name": org_name})
        assert r.status_code == 201, r.text
        tok = r.json()["access_token"]
        me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()
        return Account(client, email, tok, me["memberships"][0]["org_id"])

    return make


@pytest.fixture()
def owner(client, db):
    """Platform super-admin."""
    from app.models import User

    acc_email = f"owner{uuid.uuid4().hex[:8]}@agrosyntra.app"
    r = client.post("/api/v1/auth/register", json={"email": acc_email, "password": "owner-password-123", "org_name": "HQ"})
    tok = r.json()["access_token"]
    u = db.query(User).filter_by(email=acc_email).one()
    u.is_superadmin = True
    db.commit()
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()
    return Account(client, acc_email, tok, me["memberships"][0]["org_id"])


FIELD = {"type": "Polygon", "coordinates": [[[32.000, 48.500], [32.0068, 48.500], [32.0068, 48.5027], [32.000, 48.5027], [32.000, 48.500]]]}

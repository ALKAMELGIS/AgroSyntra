import os
import uuid

import pytest

# Point the app at the test database before anything imports settings.
os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://agrosyntra:agrosyntra@localhost:5433/agrosyntra_test"))
os.environ.setdefault("STORAGE_DIR", os.path.join(os.path.dirname(__file__), ".storage"))
os.environ.setdefault("JWT_SECRET", "test-secret-test-secret-test-secret-123")
os.environ.setdefault("MONITORING_ENABLED", "false")
os.environ.setdefault("LOCAL_OWNER", "false")
os.environ.setdefault("AGS_AUTO_RESTART", "0")


def _db_available() -> bool:
    from sqlalchemy import create_engine, text

    try:
        with create_engine(os.environ["DATABASE_URL"]).connect() as c:
            c.execute(text("SELECT 1"))
        return True
    except Exception:  # noqa: BLE001
        return False


DB = _db_available()
needs_db = pytest.mark.skipif(not DB, reason="test database not reachable (set TEST_DATABASE_URL)")
SQLITE = os.environ["DATABASE_URL"].startswith("sqlite")


@pytest.fixture(scope="session")
def migrated():
    if not DB:
        pytest.skip("no database")
    from alembic.config import Config
    from sqlalchemy import create_engine, text

    from alembic import command

    if SQLITE:  # a fresh file, schema from the models
        from app.db.session import engine
        from app.db.sqlite_support import ensure_schema

        engine.dispose()
        path = os.environ["DATABASE_URL"].split("///", 1)[1]
        for suffix in ("", "-wal", "-shm"):
            if os.path.exists(path + suffix):
                os.remove(path + suffix)
        ensure_schema(engine)
        yield
        return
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


# ------------------------------------------------------------------ fake Sentinel-2 (synthetic 10 m rasters on the field's UTM grid)
from datetime import date, timedelta  # noqa: E402

import numpy as np  # noqa: E402
from affine import Affine  # noqa: E402
from rasterio.features import geometry_mask  # noqa: E402


def _scenes_between(start: date, end: date, tile="MGRS-36UVU"):
    out, d, i = [], start + timedelta(days=5), 0
    while d <= end and i < 6:
        out.append(
            {
                "id": f"S2X_TEST_{d:%Y%m%d}_{i}",
                "date": d.isoformat(),
                "datetime": f"{d}T09:00:00Z",
                "cloud_cover": 2.0 + i,
                "mgrs_tile": tile,
                "thumbnail": None,
                "processing_baseline": "05.10",
                "boa_offset_applied": True,
                "assets": {},
            }
        )
        d += timedelta(days=17)
        i += 1
    return sorted(out, key=lambda s: s["date"], reverse=True)


def fake_read_bands(scene, geom4326, names):
    """West→east productivity gradient; overall vigor varies by acquisition date."""
    from app.services import geo, indices

    gp, crs = geo.to_utm(geom4326)
    minx, miny, maxx, maxy = gp.buffer(20).bounds
    transform = Affine(10, 0, np.floor(minx / 10) * 10, 0, -10, np.ceil(maxy / 10) * 10)
    w, h = int(np.ceil((maxx - transform.c) / 10)), int(np.ceil((transform.f - miny) / 10))
    inside = geometry_mask([gp], out_shape=(h, w), transform=transform, invert=True)
    x = np.linspace(0, 1, w, dtype=np.float32)[None, :].repeat(h, 0)
    vigor = 0.6 + 0.15 * np.sin(int(scene["date"][5:7]))  # month-dependent, field mean always vegetated (> 0.3)
    ndvi = np.clip(vigor * (0.6 + 0.8 * x), 0.05, 0.95)
    red = np.full((h, w), 0.06, np.float32)
    nir = (red * (1 + ndvi) / (1 - ndvi)).astype(np.float32)
    bands = {
        "red": red,
        "nir": nir,
        "green": np.full((h, w), 0.08, np.float32),
        "swir16": (nir * 0.7).astype(np.float32),
        "blue": np.full((h, w), 0.04, np.float32),
        "nir08": nir,
        "swir22": (nir * 0.5).astype(np.float32),
        "rededge1": ((nir + red) / 2.2).astype(np.float32),
        "rededge2": ((nir + red) / 1.6).astype(np.float32),
        "rededge3": ((nir + red) / 1.25).astype(np.float32),
        "scl": np.full((h, w), 4, np.uint8),
    }
    return indices.BandStack({k: bands[k] for k in [*names, "scl"]}, inside, inside.copy(), transform, crs, gp)


@pytest.fixture()
def fake_sentinel(monkeypatch):
    from app.services import indices, sentinel

    monkeypatch.setattr(sentinel, "search_scenes", lambda g, s, e, max_cloud=40, limit=50: _scenes_between(s, e))
    monkeypatch.setattr(indices, "read_bands", fake_read_bands)

    def get_scene(sid):
        d = sid.split("_")[2]
        iso = f"{d[:4]}-{d[4:6]}-{d[6:]}"
        return {
            "id": sid,
            "date": iso,
            "datetime": f"{iso}T09:00:00Z",
            "cloud_cover": 2.0,
            "mgrs_tile": "MGRS-36UVU",
            "thumbnail": None,
            "processing_baseline": "05.10",
            "boa_offset_applied": True,
            "assets": {},
        }

    monkeypatch.setattr(sentinel, "get_scene", get_scene)


@pytest.fixture(autouse=True)
def _fresh_band_cache():
    """The decoded-band cache is process-wide; tests that count reads must not see another test's scenes."""
    from app.services import indices

    indices._BAND_STACK_CACHE.clear()
    yield


@pytest.fixture(autouse=True)
def _fresh_catalogue_cache():
    """Scene searches / scenes are cached in-process: every test starts from an empty cache."""
    import shutil

    from app.services import indices, sentinel

    sentinel.clear_cache()
    indices._GRID.clear()
    with indices._cache_lock:
        indices._BAND_STACK_CACHE.clear()
    shutil.rmtree(indices._band_dir(), ignore_errors=True)
    yield


@pytest.fixture(autouse=True)
def _no_trial_by_default(request, monkeypatch):
    """New farms start on a 14-day trial; the older tests were written for a farm that starts on the free plan.
    Tests marked @pytest.mark.trial keep the trial."""
    if request.node.get_closest_marker("trial") is None:
        from app.services import settings_store

        monkeypatch.setitem(settings_store.DEFAULTS, "trial_days", 0)

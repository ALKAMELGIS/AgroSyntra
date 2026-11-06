"""SQLite mode: schema built from the models, kept up to date, geometry and time zones read back like PostgreSQL."""
import os
from datetime import UTC, datetime

import pytest

from tests.conftest import SQLITE

pytestmark = pytest.mark.skipif(not SQLITE, reason="SQLite mode only (TEST_DATABASE_URL=sqlite:///...)")


def test_schema_is_idempotent_and_adds_new_columns(tmp_path):
    from sqlalchemy import text

    from app.db.session import make_engine
    from app.db.sqlite_support import ensure_schema

    eng = make_engine(f"sqlite:///{tmp_path / 'a.db'}")
    first = ensure_schema(eng)
    assert "fields" in first["new_tables"] and "field_layers" in first["new_tables"]
    with eng.begin() as c:  # an older file: a column this release added is missing
        c.execute(text('ALTER TABLE field_layers DROP COLUMN "ramp"'))
    again = ensure_schema(eng)
    assert again["new_tables"] == [] and again["new_columns"] == ["field_layers.ramp"]
    assert ensure_schema(eng) == {"new_tables": [], "new_columns": []}
    with eng.connect() as c:
        assert c.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert c.execute(text("PRAGMA foreign_keys")).scalar() == 1
    eng.dispose()
    assert os.path.exists(tmp_path / "a.db")


def test_geometry_uuid_and_time_round_trip(client, make_account, db):
    from shapely.geometry import shape
    from sqlalchemy import select

    from app.models import Field
    from app.services import geo
    from tests.conftest import FIELD

    a = make_account()
    f = client.post("/api/v1/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()
    row = db.scalar(select(Field).where(Field.id == f["id"]))  # a string id is accepted, like PostgreSQL
    g = geo.from_db(row.geom)
    assert g.geom_type == "MultiPolygon" and abs(g.area - shape(FIELD).area) < 1e-12
    assert row.created_at.tzinfo is not None and abs((datetime.now(UTC) - row.created_at).total_seconds()) < 120


def test_first_account_owns_a_single_machine_install(client, make_account, db):
    """LOCAL_OWNER: the installation's first account is promoted at start-up: admin, top plan, no limits."""
    from sqlalchemy import select

    from app.models import Membership, User
    from app.services import billing

    make_account()
    # the owner: an existing platform admin if there is one, else the first account
    first = (db.scalar(select(User).where(User.is_superadmin.is_(True)).order_by(User.created_at))
             or db.scalar(select(User).order_by(User.created_at)))
    billing.ensure_local_owner(db)
    db.refresh(first)
    assert first.is_superadmin
    org_id = db.scalar(select(Membership.org_id).where(Membership.user_id == first.id))
    plan = billing.current_plan(db, org_id)
    assert plan.code == "enterprise" and plan.limits["max_area_ha"] is None
    assert billing.ensure_local_owner(db) is None  # already the owner: nothing changes

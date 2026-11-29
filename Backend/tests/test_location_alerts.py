"""Location alerts: a sensor that stopped reporting and planned work that is late, each tied to its field's Location
ID (once per station per day, once per job); alerts carry the location for the map; the NDVI outlook is given only
when the images show a clear trend."""

import uuid
from datetime import UTC, date, datetime, timedelta

from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"


def test_silent_sensor_and_late_work_alerts_carry_the_location(client, make_account):
    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import Alert, Field, Operation, SensorConnection, SensorStation
    from app.services import monitoring

    a = make_account()
    f = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Pivot 1", "geometry": FIELD}).json()
    org, fid = uuid.UUID(a.org_id), uuid.UUID(f["id"])
    now, today = datetime.now(UTC), date.today()
    with SessionLocal() as db:
        c = SensorConnection(org_id=org, provider="fieldclimate")
        db.add(c)
        db.flush()
        for ext, hours in (("A", 30), ("B", 2), ("C", None)):
            db.add(SensorStation(org_id=org, connection_id=c.id, provider="fieldclimate", external_id=ext, name=f"Station {ext}", field_id=fid,
                                 last_communication=(now - timedelta(hours=hours)) if hours else None))
        db.add(Operation(org_id=org, field_id=fid, kind="spraying", status="planned", planned_date=today - timedelta(days=3)))
        db.add(Operation(org_id=org, field_id=fid, kind="harvest", status="planned", planned_date=today - timedelta(days=1)))  # not late yet
        db.add(Operation(org_id=org, field_id=fid, kind="tillage", status="done", planned_date=today - timedelta(days=9)))
        db.commit()
        fields = list(db.scalars(select(Field).where(Field.org_id == org)))
        assert monitoring._location_alerts(db, org, fields, today) == 2
        assert monitoring._location_alerts(db, org, fields, today) == 0  # deduplicated
        al = {x.kind: x for x in db.scalars(select(Alert).where(Alert.org_id == org))}
    assert al["sensor_silent"].severity == "warning" and al["sensor_silent"].data["location_id"] == f["location_id"] and al["sensor_silent"].data["silent_hours"] == 30
    assert f["location_id"] in al["sensor_silent"].title and "Station A" in al["sensor_silent"].title
    assert al["operation_overdue"].data["days_late"] == 3 and al["operation_overdue"].data["operation"] == "spraying"
    items = client.get(f"{BASE}/alerts", headers=a.h).json()["items"]
    mine = [x for x in items if x["kind"] in ("sensor_silent", "operation_overdue")]
    assert len(mine) == 2 and all(x["location_id"] == f["location_id"] and len(x["bbox"]) == 4 for x in mine)


def test_ndvi_outlook_only_with_a_clear_trend(client, make_account):
    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services.advisor_agent import ndvi_outlook

    a = make_account()
    fs = [client.post(f"{BASE}/fields", headers=a.h, json={"name": n, "geometry": FIELD}).json()["id"] for n in ("Rising", "Few", "Noisy")]
    today = date.today()
    with SessionLocal() as db:
        for i, d in enumerate((28, 21, 14, 7, 0)):  # +0.02 a week, exactly
            db.add(IndexObservation(org_id=a.org_id, field_id=fs[0], scene_id=f"R{i}", acquired_on=today - timedelta(days=d), index="ndvi", mean=0.50 + 0.02 * i, valid_fraction=0.9))
        for i, d in enumerate((20, 10)):
            db.add(IndexObservation(org_id=a.org_id, field_id=fs[1], scene_id=f"F{i}", acquired_on=today - timedelta(days=d), index="ndvi", mean=0.6, valid_fraction=0.9))
        for i, (d, v) in enumerate(((28, 0.6), (21, 0.4), (14, 0.62), (7, 0.41), (0, 0.6))):
            db.add(IndexObservation(org_id=a.org_id, field_id=fs[2], scene_id=f"N{i}", acquired_on=today - timedelta(days=d), index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()
        up = ndvi_outlook(db, uuid.UUID(fs[0]))
        assert up["available"] and up["images"] == 5 and up["slope_per_week"] == 0.02 and up["r2"] == 1.0
        assert up["ndvi_in_14_days"] == 0.62  # 0.58 today + 2 weeks × 0.02
        few = ndvi_outlook(db, uuid.UUID(fs[1]))
        assert not few["available"] and "4 needed" in few["reason"]
        noisy = ndvi_outlook(db, uuid.UUID(fs[2]))
        assert not noisy["available"] and "no clear trend" in noisy["reason"]

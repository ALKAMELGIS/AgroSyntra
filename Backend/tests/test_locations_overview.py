"""Locations: every field side by side by Location ID with its satellite trend, alerts, sensors, late work and advice;
why a place needs attention; an Excel export; the agent's comparison table; other organizations see nothing."""

import io
import uuid
from datetime import date, timedelta

from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"


def test_locations_side_by_side(client, make_account):
    from openpyxl import load_workbook

    from app.db.session import SessionLocal
    from app.models import AgentRecommendation, IndexObservation, Operation
    from app.services import agent_tables

    a, b = make_account(), make_account()
    good = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Good", "geometry": FIELD}).json()
    bad = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Bad", "geometry": FIELD}).json()
    client.post(f"{BASE}/fields", headers=b.h, json={"name": "Theirs", "geometry": FIELD})
    today = date.today()
    soon = min(today + timedelta(days=6), date(today.year, 12, 31))  # still this year: the cost counts in cost_this_year
    with SessionLocal() as db:
        for i, d in enumerate((40, 30, 20, 10, 0)):
            db.add(IndexObservation(org_id=a.org_id, field_id=good["id"], scene_id=f"G{i}", acquired_on=today - timedelta(days=d), index="ndvi", mean=0.60 + 0.01 * i, valid_fraction=0.9))
            db.add(IndexObservation(org_id=a.org_id, field_id=bad["id"], scene_id=f"B{i}", acquired_on=today - timedelta(days=d), index="ndvi", mean=0.70 - 0.04 * i, valid_fraction=0.9))
        db.add(Operation(org_id=a.org_id, field_id=bad["id"], kind="spraying", status="planned", planned_date=today - timedelta(days=4)))
        db.add(Operation(org_id=a.org_id, field_id=good["id"], kind="harvest", status="planned", planned_date=soon, cost=300, currency="USD"))
        db.add(AgentRecommendation(org_id=uuid.UUID(a.org_id), field_id=uuid.UUID(bad["id"]), location_id=bad["location_id"], kind="irrigation", text="Irrigate 25 mm"))
        db.commit()
    r = client.get(f"{BASE}/locations", headers=a.h).json()
    rows = {x["name"]: x for x in r["rows"]}
    assert set(rows) == {"Good", "Bad"} and r["totals"]["locations"] == 2 and r["totals"]["attention"] == 1
    g, x = rows["Good"], rows["Bad"]
    assert g["location_id"] == good["location_id"] and g["ndvi"] == 0.64 and g["attention"] == [] and g["next_work"]["kind"] == "harvest"
    assert g["cost_this_year"] == {"USD": 300.0} and g["outlook"]["available"] and len(g["bbox"]) == 4
    assert x["ndvi"] == 0.54 and x["ndvi_change_30d"] == -0.12 and x["late_work"] == 1 and x["advice_waiting"] == 1
    assert x["attention"] == ["late_work", "ndvi_falling", "outlook_down", "advice_waiting"]
    assert r["totals"]["ndvi_mean"] == 0.59
    assert client.get(f"{BASE}/locations", headers=b.h).json()["totals"]["locations"] == 1

    ws = load_workbook(io.BytesIO(client.get(f"{BASE}/locations/export?lang=ar", headers=a.h).content)).active
    assert ws["A1"].value == "رمز الموقع" and ws.sheet_view.rightToLeft and ws.max_row == 3
    bad_row = next(row for row in ws.iter_rows(min_row=2, values_only=True) if row[1] == "Bad")
    assert bad_row[0] == bad["location_id"] and "عمل مخطط متأخر" in bad_row[-1]

    with SessionLocal() as db:
        tb = agent_tables.table(db, uuid.UUID(a.org_id), "locations", "en")
    assert tb["rows"][0]["field"] == "Bad" and "Planned work is late" in tb["rows"][0]["attention"]  # places needing attention first

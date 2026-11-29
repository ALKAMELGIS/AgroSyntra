"""Location ID: every field gets a permanent LOC number in its organization, shown on fields and greenhouses, read
from questions, and used by the agent to gather one location's whole context and to point the map at it."""

import uuid
from datetime import date, timedelta

from tests.conftest import FIELD, needs_db
from tests.test_whatsapp import _forecast

pytestmark = needs_db
BASE = "/api/v1"


def test_location_ids_and_the_agents_location_context(client, make_account, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import IndexObservation, Operation
    from app.models.agro import location_id, parse_location_id
    from app.services import advisor_agent, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a, b = make_account(), make_account()
    ids = [client.post(f"{BASE}/fields", headers=a.h, json={"name": n, "geometry": FIELD}).json() for n in ("North", "South", "East")]
    assert [f["location_id"] for f in ids] == ["LOC-0001", "LOC-0002", "LOC-0003"]
    other = client.post(f"{BASE}/fields", headers=b.h, json={"name": "Theirs", "geometry": FIELD}).json()
    assert other["location_id"] == "LOC-0001"  # numbered per organization
    listed = {f["name"]: f["location_id"] for f in client.get(f"{BASE}/fields", headers=a.h).json()}
    assert listed == {"North": "LOC-0001", "South": "LOC-0002", "East": "LOC-0003"}
    # a greenhouse is a field, so it carries its field's Location ID
    gh = client.post(f"{BASE}/greenhouses", headers=a.h, json={"name": "House 1", "code": "GH-1", "center": [32.0, 48.5], "length_m": 30, "width_m": 10}).json()
    assert gh["location_id"] == "LOC-0004"
    # written in many ways in a question
    assert [parse_location_id(t) for t in ("LOC-0042", "what about loc 42?", "LOC42", "لماذا LOC-7 ضعيف", "no id here")] == [42, 42, 42, 7, None]
    assert location_id(42) == "LOC-0042" and location_id(None) is None

    south = ids[1]["id"]
    with SessionLocal() as db:
        today = date.today()
        for i, v in enumerate((0.70, 0.52)):
            db.add(IndexObservation(org_id=a.org_id, field_id=south, scene_id=f"S{i}", acquired_on=today - timedelta(days=20 - 12 * i), index="ndvi", mean=v, valid_fraction=0.9))
        db.add(Operation(org_id=a.org_id, field_id=south, kind="irrigation", status="done", completed_date=today - timedelta(days=3), cost=120, currency="USD"))
        db.add(Operation(org_id=a.org_id, field_id=south, kind="spraying", status="planned", planned_date=today - timedelta(days=2)))
        db.commit()
        ctx = {"db": db, "org_id": a.org_id, "focus_id": None}
        loc = advisor_agent._t_location(ctx, {"field": "loc-2"})
        assert loc["location_id"] == "LOC-0002" and loc["feature"]["name"] == "South" and len(loc["feature"]["bbox"]) == 4
        assert loc["satellite"]["ndvi"]["latest"]["mean"] == 0.52 and loc["satellite"]["ndvi"]["change_vs_10d_earlier"] == -0.18
        assert loc["operations"]["done_30d"] == [{"kind": "irrigation", "date": (today - timedelta(days=3)).isoformat()}]
        assert loc["operations"]["planned"][0]["kind"] == "spraying" and loc["operations"]["planned"][0]["overdue"] is True
        assert loc["operations"]["cost_this_year"] == {"USD": 120.0}
        assert "days" in loc["weather_next_3_days"] and loc["machinery"] == [] and "greenhouse" not in loc
        assert advisor_agent._t_location(ctx, {"field": "LOC-0004"})["greenhouse"]["code"] == "GH-1"
        # another organization's Location ID is not found here
        assert "error" in advisor_agent._t_location({"db": db, "org_id": b.org_id, "focus_id": None}, {"field": "LOC-0002"})
        # the card names the locations the answer is about (only real ones of this org), for the map, and its confidence
        card = advisor_agent._finish(db, a.org_id, None, {"headline": "South is falling", "locations": ["LOC-0002", "LOC-0099", "North"], "confidence": {"level": "medium", "reason": "NDVI 8 days old"}})
        assert [x["location_id"] for x in card["locations"]] == ["LOC-0002", "LOC-0001"]
        assert card["locations"][0]["field_id"] == south and len(card["locations"][0]["bbox"]) == 4
        assert card["confidence"] == {"level": "medium", "reason": "NDVI 8 days old"}
        assert "confidence" not in advisor_agent._finish(db, a.org_id, None, {"headline": "x", "confidence": {"level": "certain"}})
        assert uuid.UUID(card["locations"][1]["field_id"])


def test_fields_without_a_location_id_are_numbered_after_the_highest(client, make_account):
    from sqlalchemy import update

    from app.db.session import SessionLocal
    from app.models import Field
    from app.models.agro import backfill_location_ids

    a = make_account()
    f1, f2, f3 = (client.post(f"{BASE}/fields", headers=a.h, json={"name": n, "geometry": FIELD}).json()["id"] for n in ("A", "B", "C"))
    with SessionLocal() as db:
        db.execute(update(Field).where(Field.id.in_([uuid.UUID(f1), uuid.UUID(f3)])).values(loc_seq=None))
        db.commit()
        assert backfill_location_ids(db) >= 2
        seqs = {str(f.id): f.loc_seq for f in db.query(Field).filter(Field.org_id == a.org_id)}
    assert seqs[f2] == 2 and sorted([seqs[f1], seqs[f3]]) == [3, 4]
    assert backfill_location_ids(SessionLocal()) == 0

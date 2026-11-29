"""The agent's recommendations: stored per location from its answers, accepted or rejected with a reason, the outcome
recorded with the field's NDVI before and after, summed up as a track record the agent reads; other organizations see
nothing."""

import uuid
from datetime import UTC, date, datetime, timedelta

from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"


def test_recommendations_decisions_outcomes_and_track_record(client, make_account):
    from app.db.session import SessionLocal
    from app.models import AgentRecommendation, IndexObservation
    from app.services import advisor_agent, agent_actions, recommendations

    a, b = make_account(), make_account()
    f = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Pivot 1", "geometry": FIELD}).json()
    theirs = client.post(f"{BASE}/fields", headers=b.h, json={"name": "Theirs", "geometry": FIELD}).json()
    card = {
        "headline": "Pivot 1 is short of water", "body": "NDMI fell 0.08 in 10 days.",
        "facts": [{"label": "NDMI", "value": "0.12"}], "sources": [{"label": "NDMI", "kind": "farm"}], "confidence": {"level": "medium", "reason": "image 4 days old"},
        "actions": [
            {"text": "Irrigate 25 mm on Pivot 1", "kind": "task", "op": "irrigation", "field_id": f["id"], "field": "Pivot 1"},
            {"text": "Open the zones", "kind": "zones", "field_id": f["id"], "field": "Pivot 1"},
            {"text": "Look at their field", "kind": "map", "field_id": theirs["id"]},  # another org's field: not stored
            {"text": "General advice", "kind": "none"},
        ],
    }
    with SessionLocal() as db:
        res = agent_actions.attach(db, uuid.UUID(a.org_id), None, {"card": card}, question="Does Pivot 1 need water?")
    acts = res["card"]["actions"]
    assert acts[0]["rec_id"] and acts[0]["location_id"] == f["location_id"] and acts[1]["rec_id"]
    assert "rec_id" not in acts[2] and "rec_id" not in acts[3]

    recs = client.get(f"{BASE}/assistant/recommendations", headers=a.h).json()
    assert {r["kind"] for r in recs} == {"irrigation", "zones"}
    irr = next(r for r in recs if r["kind"] == "irrigation")
    assert irr["status"] == "proposed" and irr["location_id"] == f["location_id"] and irr["field"] == "Pivot 1"
    assert irr["confidence"] == "medium" and irr["question"] == "Does Pivot 1 need water?" and irr["evidence"]["facts"][0]["value"] == "0.12"
    assert client.get(f"{BASE}/assistant/recommendations", headers=b.h).json() == []
    assert client.post(f"{BASE}/assistant/recommendations/{irr['id']}/decide", headers=b.h, json={"status": "accepted"}).status_code == 404

    # the outcome only after acceptance; then the field's NDVI before and ≥5 days after the decision is measured
    assert client.post(f"{BASE}/assistant/recommendations/{irr['id']}/outcome", headers=a.h, json={"result": "improved"}).status_code == 409
    d = client.post(f"{BASE}/assistant/recommendations/{irr['id']}/decide", headers=a.h, json={"status": "accepted"}).json()
    assert d["status"] == "accepted" and d["decided_at"]
    with SessionLocal() as db:
        today = date.today()
        r = db.get(AgentRecommendation, uuid.UUID(irr["id"]))
        r.decided_at = datetime.now(UTC) - timedelta(days=12)
        for days, v in ((14, 0.52), (2, 0.61)):
            db.add(IndexObservation(org_id=a.org_id, field_id=f["id"], scene_id=f"S{days}", acquired_on=today - timedelta(days=days), index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()
    o = client.post(f"{BASE}/assistant/recommendations/{irr['id']}/outcome", headers=a.h, json={"result": "improved", "note": "Canopy closed again"}).json()
    assert o["outcome"] == "improved" and o["measured"]["before"]["mean"] == 0.52 and o["measured"]["after"]["mean"] == 0.61 and o["measured"]["change"] == 0.09

    zones = next(r for r in recs if r["kind"] == "zones")
    client.post(f"{BASE}/assistant/recommendations/{zones['id']}/decide", headers=a.h, json={"status": "rejected", "feedback": "Zones are out of date after the new boundary"})
    st = client.get(f"{BASE}/assistant/recommendations/stats", headers=a.h).json()
    by = {s["kind"]: s for s in st["by_kind"]}
    assert by["irrigation"]["acceptance_rate"] == 1.0 and by["irrigation"]["success_rate"] == 1.0
    assert by["zones"]["acceptance_rate"] == 0.0 and st["total"] == {"given": 2, "decided": 2, "outcomes": 1}

    # what the agent reads: the track record in its farm context, and the location's own past recommendations
    with SessionLocal() as db:
        tr = recommendations.track_record(db, uuid.UUID(a.org_id), uuid.UUID(f["id"]))
        assert tr["recent_rejections"] == [{"location_id": f["location_id"], "kind": "zones", "advice": "Open the zones", "why_rejected": "Zones are out of date after the new boundary"}]
        mine = {x["kind"]: x for x in tr["this_location"]}
        assert mine["irrigation"]["outcome"] == "improved" and mine["irrigation"]["ndvi_change"] == 0.09
        loc = advisor_agent._t_location({"db": db, "org_id": uuid.UUID(a.org_id), "focus_id": None}, {"field": f["location_id"]})
        assert {x["kind"] for x in loc["past_recommendations"]} == {"irrigation", "zones"}

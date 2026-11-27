"""Exact duplicate operations are removed once, real repeated work stays."""

from datetime import date

from app.models import Operation
from app.services.op_dedupe import dedupe_operations


def test_only_exact_duplicates_go(client, make_account):
    from app.db.session import SessionLocal

    a = make_account()
    field = {"type": "Polygon", "coordinates": [[[36.0, 50.0], [36.01, 50.0], [36.01, 50.01], [36.0, 50.01], [36.0, 50.0]]]}
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Dup", "geometry": field}).json()["id"]
    body = {"field_id": fid, "kind": "scouting", "status": "planned", "planned_date": "2026-11-20", "notes": "north-west"}
    for _ in range(5):
        assert client.post("/api/v1/operations", headers=a.h, json=body).status_code == 201
    # the same job on other days (irrigation rounds) and one with other notes: kept
    for d in ("2026-11-21", "2026-11-22"):
        client.post("/api/v1/operations", headers=a.h, json={**body, "planned_date": d})
    client.post("/api/v1/operations", headers=a.h, json={**body, "notes": "south"})
    db = SessionLocal()
    try:
        dry = dedupe_operations(db, org_id=a.org_id)
        assert dry["removed"] == 4 and dry["groups"] == 1
        assert db.query(Operation).filter(Operation.field_id == fid).count() == 8  # dry run changes nothing
        done = dedupe_operations(db, org_id=a.org_id, apply=True)
        db.commit()
        assert done["removed"] == 4
        left = db.query(Operation).filter(Operation.field_id == fid).all()
        assert len(left) == 4
        assert sorted(str(o.planned_date) for o in left if o.notes == "north-west") == ["2026-11-20", "2026-11-21", "2026-11-22"]
        assert dedupe_operations(db, org_id=a.org_id)["removed"] == 0  # safe to run again
        assert all(isinstance(o.planned_date, date) for o in left)
    finally:
        db.close()

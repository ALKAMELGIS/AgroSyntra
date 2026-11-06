"""Deleting a field removes every layer, analysis, image, job and record that belongs to it — and nothing of other fields."""
import uuid
from datetime import date

from sqlalchemy import func, select

from tests.conftest import FIELD, needs_db

BASE = "/api/v1"


def _shifted(dx: float) -> dict:
    return {"type": FIELD["type"], "coordinates": [[[x + dx, y] for x, y in ring] for ring in FIELD["coordinates"]]}


@needs_db
def test_deleting_a_field_leaves_nothing_behind(client, make_account, db):
    from shapely.geometry import Point

    from app.models import (Alert, FieldLayer, IndexObservation, Job, Note, Prescription, ReportSchedule, Zone, ZoneMap)
    from app.services import field_purge, geo, storage

    a = make_account()
    org = uuid.UUID(a.org_id)
    gone = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Gone", "geometry": FIELD}).json()["id"]
    kept = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Kept", "geometry": _shifted(0.05)}).json()["id"]
    gid, kid = uuid.UUID(gone), uuid.UUID(kept)

    def analyses(fid):
        key = storage.put(f"orgs/{org}/imagery/{fid}", b"png", "png")
        storage.put_at(storage.sibling(key, "c"), b"png")
        db.add(IndexObservation(org_id=org, field_id=fid, scene_id=f"S-{fid}", acquired_on=date(2026, 10, 1), index="ndvi",
                                mean=0.5, valid_fraction=1.0, image_key=key))
        zkey = storage.put(f"orgs/{org}/zones/{fid}", b"png", "png")
        zm = ZoneMap(org_id=org, field_id=fid, name="z", source="layer", method="jenks", n_zones=3, scenes=[], params={}, stats={}, image_key=zkey)
        db.add(zm)
        db.flush()
        db.add(Zone(org_id=org, zone_map_id=zm.id, zone_class=1, geom=geo.to_db(geo.from_db(geo.to_db(geo.validate_field_geometry(FIELD)[0]))), area_ha=1.0))
        db.add(Prescription(org_id=org, field_id=fid, zone_map_id=zm.id, name="rx", kind="fertilizer", products=[]))
        lkey = storage.put(f"orgs/{org}/layers/{fid}", b"npz", "npz")
        db.add(FieldLayer(org_id=org, field_id=fid, kind="ec", name="EC", attribute="EC_SH", unit="mS/m", method="grid", stats={},
                          value_range=[0, 1], ramp=[], points=[], grid_key=lkey, image_key=lkey))
        pkey = storage.put(f"orgs/{org}/notes/{fid}", b"jpg", "jpg")
        db.add(Note(org_id=org, field_id=fid, geom=geo.to_db(Point(55.0, 24.0)), text="n", photos=[pkey]))
        db.add(Alert(org_id=org, field_id=fid, kind="new_image", title="t", dedupe_key=f"d-{fid}"))
        db.add(Job(org_id=org, kind="timeseries", status="succeeded", params={"field_id": str(fid)}))
        return [key, storage.sibling(key, "c"), zkey, lkey, pkey]

    gone_files, kept_files = analyses(gid), analyses(kid)
    db.add(ReportSchedule(org_id=org, name="both", kind="field", field_ids=[gone, kept], format="pdf", lang="en", frequency="weekly"))
    db.add(ReportSchedule(org_id=org, name="only gone", kind="field", field_ids=[gone], format="pdf", lang="en", frequency="weekly"))
    db.commit()

    planned = field_purge.plan(db, gid)["delete"]
    assert {"index_observations", "zone_maps", "zones", "prescriptions", "field_layers", "notes", "alerts"} <= set(planned)

    assert client.delete(f"{BASE}/fields/{gone}", headers=a.h).status_code == 204
    db.expire_all()
    for model in (IndexObservation, ZoneMap, Prescription, FieldLayer, Note, Alert):
        assert db.scalar(select(func.count()).select_from(model).where(model.field_id == gid)) == 0, model.__name__
        assert db.scalar(select(func.count()).select_from(model).where(model.field_id == kid)) == 1, model.__name__  # untouched
    assert db.scalar(select(func.count()).select_from(Zone).join(ZoneMap, Zone.zone_map_id == ZoneMap.id).where(ZoneMap.field_id == kid)) == 1
    jobs = [j.params.get("field_id") for j in db.scalars(select(Job).where(Job.org_id == org))]
    assert gone not in jobs and kept in jobs
    schedules = {s.name: s.field_ids for s in db.scalars(select(ReportSchedule).where(ReportSchedule.org_id == org))}
    assert schedules == {"both": [kept]}  # the field left the shared schedule; its own schedule went with it
    assert not any(storage.exists(k) for k in gone_files)
    assert all(storage.exists(k) for k in kept_files)
    # the map no longer lists or draws it
    assert [f["id"] for f in client.get(f"{BASE}/fields", headers=a.h).json()] == [kept]


@needs_db
def test_orphans_of_older_deletions_are_cleaned(client, make_account, db):
    from sqlalchemy import text

    from app.models import IndexObservation
    from app.services import field_purge, storage

    a = make_account()
    org = uuid.UUID(a.org_id)
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Old", "geometry": FIELD}).json()["id"]
    key = storage.put(f"orgs/{org}/imagery/{fid}", b"png", "png")
    db.add(IndexObservation(org_id=org, field_id=uuid.UUID(fid), scene_id="S", acquired_on=date(2026, 10, 1), index="ndvi", valid_fraction=1.0, image_key=key))
    db.commit()
    # an old version removed only the field row (no cascade, files left)
    if db.get_bind().dialect.name == "sqlite":
        db.execute(text("PRAGMA foreign_keys=OFF"))
    else:
        db.execute(text("SET session_replication_role = replica"))
    db.execute(text("DELETE FROM fields WHERE id = :i"), {"i": uuid.UUID(fid).hex if db.get_bind().dialect.name == "sqlite" else fid})
    db.commit()
    if db.get_bind().dialect.name != "sqlite":
        db.execute(text("SET session_replication_role = origin"))
    out = field_purge.purge_orphans(db)
    assert out["rows"].get("index_observations", 0) >= 1 and out["folders"] >= 1
    assert not storage.exists(key)
    assert db.scalar(select(func.count()).select_from(IndexObservation).where(IndexObservation.field_id == uuid.UUID(fid))) == 0

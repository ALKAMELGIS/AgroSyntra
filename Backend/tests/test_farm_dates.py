"""The images the farm map is calculated from: one row per clear date with the area-weighted mean of the fields clear
that day, how many they are and the change from the date before; cloudy images and other organizations' fields are
left out; the farm tiles take a date."""

from datetime import date, timedelta

from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"


def test_farm_dates(client, make_account):
    from app.db.session import SessionLocal
    from app.models import IndexObservation

    a, b = make_account(), make_account()
    f1 = client.post(f"{BASE}/fields", headers=a.h, json={"name": "One", "geometry": FIELD}).json()
    f2 = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Two", "geometry": FIELD}).json()
    theirs = client.post(f"{BASE}/fields", headers=b.h, json={"name": "Theirs", "geometry": FIELD}).json()
    d0, d1 = date.today() - timedelta(days=20), date.today() - timedelta(days=10)
    with SessionLocal() as db:
        db.add(IndexObservation(org_id=a.org_id, field_id=f1["id"], scene_id="S0", acquired_on=d0, index="ndvi", mean=0.40, valid_fraction=0.9))
        db.add(IndexObservation(org_id=a.org_id, field_id=f2["id"], scene_id="S0", acquired_on=d0, index="ndvi", mean=0.20, valid_fraction=0.3))  # cloudy
        db.add(IndexObservation(org_id=a.org_id, field_id=f1["id"], scene_id="S1", acquired_on=d1, index="ndvi", mean=0.50, valid_fraction=0.9))
        db.add(IndexObservation(org_id=a.org_id, field_id=f2["id"], scene_id="S1", acquired_on=d1, index="ndvi", mean=0.70, valid_fraction=0.9))
        db.add(IndexObservation(org_id=b.org_id, field_id=theirs["id"], scene_id="S1", acquired_on=d1, index="ndvi", mean=0.10, valid_fraction=0.9))
        db.commit()
    r = client.get(f"{BASE}/farm-dates?index=ndvi", headers=a.h).json()
    assert r["fields"] == 2
    assert [{k: x[k] for k in ("date", "mean", "fields", "change")} for x in r["dates"]] == [
        {"date": d0.isoformat(), "mean": 0.4, "fields": 1, "change": None},
        {"date": d1.isoformat(), "mean": 0.6, "fields": 2, "change": 0.2},  # equal areas: the plain mean
    ]
    # each field's own value that day (the card draws the farm with it); no stored image here, so no images
    assert r["dates"][1]["values"] == {f1["id"]: 0.5, f2["id"]: 0.7} and r["dates"][1]["images"] == {}
    assert client.get(f"{BASE}/farm-dates?index=nope", headers=a.h).status_code == 400
    assert client.get(f"{BASE}/farm-dates?index=ndvi", headers=b.h).json()["dates"][0]["mean"] == 0.1
    # the farm map on a date: the tile endpoint takes it (out of zoom here, so an empty tile, but the parameter is read)
    assert client.get(f"{BASE}/farm-tiles/ndvi/5/10/10.png?date={d1.isoformat()}", headers=a.h).status_code == 200
    assert client.get(f"{BASE}/farm-tiles/ndvi/5/10/10.png?date=not-a-date", headers=a.h).status_code == 422

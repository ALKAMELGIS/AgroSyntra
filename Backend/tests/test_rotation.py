"""Crop rotation: table, double cropping, fields out of a season, rotation warnings, automatic allocation, CSV export,
org isolation and permissions."""

from datetime import date

from app.services import rotation as R
from tests.conftest import FIELD, needs_db

B = "/api/v1"


def _shift(dx):
    return {"type": "Polygon", "coordinates": [[[x + dx, y] for x, y in FIELD["coordinates"][0]]]}


def test_rules():
    P = R.Planting
    h = [
        P("a", date(2022, 1, 1), "Rapeseed, winter"),
        P("b", date(2023, 1, 1), "Sunflower"),
        P("c", date(2024, 1, 1), "Wheat, winter"),
        P("d", date(2025, 1, 1), "Wheat, spring"),
        P("e", date(2026, 1, 1), "Sunflower"),
        P("f", date(2027, 1, 1), "Soybean"),
        P("g", date(2028, 1, 1), "Barley, spring"),
        P("h", date(2029, 1, 1), "Date palm"),
        P("i", date(2030, 1, 1), "Date palm"),
    ]
    n = R.field_notes(h)
    assert n["b"][0]["level"] == "risk" and "Sclerotinia" in n["b"][0]["message"]  # sunflower after rapeseed
    assert n["d"][0]["code"] == "monoculture"  # wheat after wheat (winter / spring are the same crop)
    assert n["e"][0]["code"] == "return"  # sunflower back after 3 years, needs 5
    assert n["g"][0]["level"] == "good"  # cereal after a legume
    assert "i" not in n  # a perennial staying in place is fine
    assert "c" not in n  # wheat after sunflower: no rule


def test_allocate_meets_areas_and_avoids_bad_rotations():
    P = R.Planting
    prev = ["Wheat, winter", "Wheat, winter", "Rapeseed, winter", "Sunflower", "Peas", "Barley, spring"]
    fs = [R.FieldIn(str(i), 50.0, [P("p", date(2025, 1, 1), c)]) for i, c in enumerate(prev)]
    plan = R.allocate(fs, {"Wheat, winter": 100, "Sunflower": 50, "Sugar beet": 50, "Rapeseed, winter": 100}, date(2026, 1, 1), "s")
    got = {c: sum(50 for v in plan.values() if v == c) for c in set(plan.values())}
    assert got == {"Wheat, winter": 100, "Sunflower": 50, "Sugar beet": 50, "Rapeseed, winter": 100}
    for f in fs:
        notes = R.check([*f.history, P("s", date(2026, 1, 1), plan[f.id])], 1)
        assert not [x for x in notes if x.level == "risk"], (f.history, plan[f.id])


@needs_db
def test_rotation_api(client, make_account):
    a = make_account()
    f1 = client.post(f"{B}/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()
    f2 = client.post(f"{B}/fields", headers=a.h, json={"name": "South", "geometry": _shift(0.01)}).json()
    s25 = client.post(f"{B}/seasons", headers=a.h, json={"name": "2025", "start_date": "2025-01-01", "end_date": "2025-12-31"}).json()
    s26 = client.post(f"{B}/seasons", headers=a.h, json={"name": "2026", "start_date": "2026-01-01", "end_date": "2026-12-31"}).json()

    # two crops in one season (double cropping), with variety, dates and yield
    r = client.put(
        f"{B}/rotation/cells/{f1['id']}/{s25['id']}",
        headers=a.h,
        json={"crops": [{"crop": "Wheat, winter", "variety": "Sids 14", "sowing_date": "2025-01-05", "harvest_date": "2025-05-20", "actual_yield_t_ha": 6.1}, {"crop": "Sorghum", "sowing_date": "2025-06-10"}]},
    )
    assert r.status_code == 200, r.text
    bad = client.put(f"{B}/rotation/cells/{f2['id']}/{s25['id']}", headers=a.h, json={"crops": [{"crop": "Peas", "sowing_date": "2025-05-01", "harvest_date": "2025-03-01"}]})
    assert bad.status_code == 400
    client.put(f"{B}/rotation/cells/{f2['id']}/{s25['id']}", headers=a.h, json={"crops": [{"crop": "Rapeseed, winter"}]})
    client.put(f"{B}/rotation/cells/{f2['id']}/{s26['id']}", headers=a.h, json={"crops": [{"crop": "Sunflower"}]})

    t = client.get(f"{B}/rotation", headers=a.h).json()
    cell = next(c for c in t["cells"] if c["field_id"] == f1["id"] and c["season_id"] == s25["id"])
    assert [c["crop"] for c in cell["crops"]] == ["Wheat, winter", "Sorghum"] and cell["crops"][0]["variety"] == "Sids 14"
    assert t["notes"][f2["id"]][s26["id"]][0]["level"] == "risk"  # sunflower after rapeseed
    sm = t["summary"][s25["id"]]
    assert sm["planted_ha"] == round(f1["area_ha"] + f2["area_ha"], 2) and {c["crop"] for c in sm["crops"]} == {"Wheat, winter", "Sorghum", "Rapeseed, winter"}
    # the field record carries the second crop too
    fl = next(x for x in client.get(f"{B}/fields", headers=a.h).json() if x["id"] == f1["id"])
    assert fl["crops"][0]["extra"][0]["crop"] == "Sorghum"

    # field out of a season
    assert client.put(f"{B}/rotation/seasons/{s26['id']}/fields/{f2['id']}", headers=a.h, json={"included": False}).status_code == 200
    t = client.get(f"{B}/rotation", headers=a.h).json()
    s = next(x for x in t["seasons"] if x["id"] == s26["id"])
    assert s["excluded_fields"] == [f2["id"]] and not [c for c in t["cells"] if c["field_id"] == f2["id"] and c["season_id"] == s26["id"]]
    assert t["summary"][s26["id"]]["total_ha"] == round(f1["area_ha"], 2)
    client.put(f"{B}/rotation/seasons/{s26['id']}/fields/{f2['id']}", headers=a.h, json={"included": True})

    # automatic allocation: preview, then apply
    body = {"season_id": s26["id"], "targets": [{"crop": "Wheat, winter", "area_ha": f2["area_ha"]}, {"crop": "Peas", "area_ha": f1["area_ha"]}], "overwrite": True}
    p = client.post(f"{B}/rotation/allocate", headers=a.h, json=body).json()
    plan = {x["field_id"]: x["crop"] for x in p["assignments"]}
    assert plan == {f1["id"]: "Peas", f2["id"]: "Wheat, winter"}  # no wheat after wheat on North
    assert client.get(f"{B}/rotation", headers=a.h).json()["summary"][s26["id"]]["crops"] == []  # the preview saved nothing (South's sunflower left with the field)
    client.post(f"{B}/rotation/allocate", headers=a.h, json={**body, "apply": True})
    crops = {(c["field_id"], c["season_id"]): c["crops"][0]["crop"] for c in client.get(f"{B}/rotation", headers=a.h).json()["cells"]}
    assert crops[(f1["id"], s26["id"])] == "Peas" and crops[(f2["id"], s26["id"])] == "Wheat, winter"

    chk = client.post(f"{B}/rotation/check", headers=a.h, json={"field_id": f2["id"], "seasons": {s26["id"]: ["Sunflower"]}}).json()
    assert chk["notes"][s26["id"]][0]["level"] == "risk"  # what-if: sunflower after rapeseed, not saved
    assert (
        client.post(f"{B}/rotation/check", headers=a.h, json={"field_id": f2["id"], "seasons": {s26["id"]: ["Wheat, winter"]}}).json()["notes"][s26["id"]][0]["level"] == "good"
    )  # rapeseed is a good break before wheat

    csv = client.get(f"{B}/rotation/export.csv", headers=a.h)
    assert csv.status_code == 200 and "Sids 14" in csv.text and "Sorghum" in csv.text

    # isolation and permissions
    other = make_account(org_name="Other")
    assert client.get(f"{B}/rotation", headers=other.h).json()["cells"] == []
    assert client.put(f"{B}/rotation/cells/{f1['id']}/{s25['id']}", headers=other.h, json={"crops": []}).status_code == 404
    assert client.get(f"{B}/rotation", headers={"Authorization": a.h["Authorization"]}).status_code in (400, 403)


@needs_db
def test_current_crop_comes_from_the_rotation(client, make_account):
    """crops[0] is the latest season that has started (not whatever row was saved first), and irrigation plans with
    the crop growing today — also the second crop of a season."""
    from datetime import date as d
    from datetime import timedelta

    from app.db.session import SessionLocal
    from app.models import Field
    from app.services.irrigation import config_for
    from app.services.rotation import current_planting

    a = make_account()
    f = client.post(f"{B}/fields", headers=a.h, json={"name": "Hist", "geometry": FIELD}).json()
    today = d.today()
    y = today.year
    mk = lambda n, a0, b0: client.post(f"{B}/seasons", headers=a.h, json={"name": n, "start_date": a0, "end_date": b0}).json()  # noqa: E731
    future = mk("Next", f"{y + 1}-01-01", f"{y + 1}-12-31")
    old = mk("Old", f"{y - 2}-01-01", f"{y - 2}-12-31")
    now = mk("Now", (today - timedelta(days=100)).isoformat(), (today + timedelta(days=200)).isoformat())
    client.put(f"{B}/rotation/cells/{f['id']}/{future['id']}", headers=a.h, json={"crops": [{"crop": "Peas"}]})
    client.put(f"{B}/rotation/cells/{f['id']}/{old['id']}", headers=a.h, json={"crops": [{"crop": "Sunflower"}]})
    client.put(
        f"{B}/rotation/cells/{f['id']}/{now['id']}",
        headers=a.h,
        json={
            "crops": [
                {"crop": "Barley, winter", "sowing_date": (today - timedelta(days=90)).isoformat(), "harvest_date": (today - timedelta(days=10)).isoformat()},
                {"crop": "Sorghum", "sowing_date": (today - timedelta(days=5)).isoformat()},
            ]
        },
    )
    fl = next(x for x in client.get(f"{B}/fields", headers=a.h).json() if x["id"] == f["id"])
    assert [c["crop"] for c in fl["crops"]] == ["Barley, winter", "Sunflower", "Peas"]
    with SessionLocal() as db:
        fo = db.get(Field, __import__("uuid").UUID(f["id"]))
        assert current_planting(db, fo)["crop"] == "Sorghum"  # barley is harvested, sorghum is growing
        assert config_for(fo)["crop"] == "Sorghum"


@needs_db
def test_rotation_insights(client, make_account):
    a = make_account()
    f1 = client.post(f"{B}/fields", headers=a.h, json={"name": "A", "geometry": FIELD}).json()
    f2 = client.post(f"{B}/fields", headers=a.h, json={"name": "B", "geometry": _shift(0.01)}).json()
    ss = [client.post(f"{B}/seasons", headers=a.h, json={"name": str(y), "start_date": f"{y}-01-01", "end_date": f"{y}-12-31"}).json() for y in (2023, 2024, 2025)]
    plan = {f1["id"]: [("Peas", None), ("Wheat, winter", 6.0), ("Wheat, winter", 4.0)], f2["id"]: [("Sunflower", 2.5), ("Rapeseed, winter", None), ("Wheat, winter", 5.4)]}
    for fid, rows in plan.items():
        for s, (c, y) in zip(ss, rows):
            client.put(f"{B}/rotation/cells/{fid}/{s['id']}", headers=a.h, json={"crops": [{"crop": c, "actual_yield_t_ha": y}]})
    r = client.get(f"{B}/rotation/insights", headers=a.h).json()
    assert r["crop"] == "Wheat, winter" and r["records"] == 3 and r["crops"][0] == {"crop": "Wheat, winter", "records": 3}
    assert [x["season"] for x in r["seasons"]] == ["2024", "2025"]
    prev = {p["crop"]: p for p in r["predecessors"]}
    assert prev["Peas"]["t_ha"] == 6.0 and prev["Wheat, winter"]["t_ha"] == 4.0 and prev["Rapeseed, winter"]["t_ha"] == 5.4
    assert r["warnings"]["with"] == {"t_ha": 4.0, "n": 1} and r["warnings"]["without"]["n"] == 2  # wheat after wheat
    assert client.get(f"{B}/rotation/insights?crop=Sunflower", headers=a.h).json()["overall_t_ha"] == 2.5


@needs_db
def test_yield_map_yield_lands_in_the_rotation(client, make_account):
    """A harvest's average yield goes to the right season (from the harvest day when none is given) and the right crop
    of that season (the second crop by name or by its planting–harvest window); a season without a crop gets one."""
    import uuid as _u

    from app.db.session import SessionLocal
    from app.models import Field
    from app.services.rotation import record_yield

    a = make_account()
    f = client.post(f"{B}/fields", headers=a.h, json={"name": "Y", "geometry": FIELD}).json()
    s1 = client.post(f"{B}/seasons", headers=a.h, json={"name": "24/25", "start_date": "2024-09-01", "end_date": "2025-08-31"}).json()
    s2 = client.post(f"{B}/seasons", headers=a.h, json={"name": "25/26", "start_date": "2025-09-01", "end_date": "2026-08-31"}).json()
    client.put(f"{B}/rotation/cells/{f['id']}/{s1['id']}", headers=a.h, json={"crops": [{"crop": "Barley, winter", "sowing_date": "2024-11-10"}, {"crop": "Sorghum", "sowing_date": "2025-05-01"}]})
    with SessionLocal() as db:
        fo = db.get(Field, _u.UUID(f["id"]))
        org = fo.org_id
        assert record_yield(db, org, fo, None, date(2025, 4, 20), "", 5.4) == (_u.UUID(s1["id"]), "Barley, winter")
        assert record_yield(db, org, fo, None, date(2025, 8, 25), "", 31.0)[1] == "Sorghum"  # inside sorghum's window
        assert record_yield(db, org, fo, None, date(2026, 5, 2), "Wheat, winter", 6.3)[1] == "Wheat, winter"  # new crop in 25/26
        assert record_yield(db, org, fo, None, date(2030, 1, 1), "Wheat", 1.0) == (None, None)  # no season
        db.commit()
    cells = {c["season_id"]: c["crops"] for c in client.get(f"{B}/rotation", headers=a.h).json()["cells"] if c["field_id"] == f["id"]}
    assert cells[s1["id"]][0]["actual_yield_t_ha"] == 5.4 and cells[s1["id"]][0]["harvest_date"] == "2025-04-20"
    assert cells[s1["id"]][1]["actual_yield_t_ha"] == 31.0
    assert cells[s2["id"]][0] | {} and cells[s2["id"]][0]["crop"] == "Wheat, winter" and cells[s2["id"]][0]["actual_yield_t_ha"] == 6.3

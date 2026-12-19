"""Field workspace + productivity zones v2 + VRA, end-to-end through the API (satellite I/O faked as in test_jobs)."""

import io
import json
import zipfile
from datetime import UTC, datetime, timedelta

import pytest

from app.models import Job
from app.services import sentinel
from tests.conftest import FIELD, needs_db
from tests.test_jobs import _pro

pytestmark = needs_db
BASE = "/api/v1"


@pytest.fixture()
def pro(client, make_account, owner):
    a = make_account()
    _pro(client, a, owner)
    return a


def _zones(client, a, fid, **body):
    r = client.post(f"{BASE}/fields/{fid}/zone-maps", headers=a.h, json={"n_zones": 3, "years": 3, **body})
    assert r.status_code == 202, r.text
    job = client.get(f"{BASE}/jobs/{r.json()['id']}", headers=a.h).json()
    assert job["status"] == "succeeded", job
    return client.get(f"{BASE}/zone-maps/{job['result']['zone_map_id']}", headers=a.h).json()


def test_zone_map_v2_params_stats_coverage_and_methods(client, pro, fake_sentinel):
    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "Z", "geometry": FIELD}).json()
    zm = _zones(client, pro, field["id"], method="jenks", index="ndre", weighting="season", min_obs_fraction=0.6, class_names=["Poor", "Fair", "Good"])
    assert zm["params"]["method"] == "jenks" and zm["params"]["index"] == "ndre" and zm["algorithm_version"] == "2.0"
    st = zm["stats"]
    assert st["seasons_used"] >= 3 and st["scenes_used"] == len(zm["scenes"]) and 0 <= st["stable_pct"] <= 100
    assert {c["status"] for c in st["candidates"]} >= {"used"}
    assert sum(z["area_ha"] for z in zm["zones"]) == pytest.approx(field["area_ha"], rel=1e-3)  # gap/overlap-free
    assert sum(z["pct"] for z in zm["zones"]) == pytest.approx(100, abs=0.2)
    assert [z["name"] for z in zm["zones"]] == ["Poor", "Fair", "Good"] and zm["zones"][0]["rel_pct"] < 0 < zm["zones"][-1]["rel_pct"]
    assert all("zone_id" in f["properties"] for f in zm["geojson"]["features"])
    # re-run on hand-picked scenes (image gallery "Edit")
    keep = [s["id"] for s in zm["scenes"][:3]]
    zm2 = _zones(client, pro, field["id"], scene_ids=keep)
    assert sorted(s["id"] for s in zm2["scenes"]) == sorted(keep)
    custom = _zones(client, pro, field["id"], method="custom", custom_breaks=[0.95, 1.05])
    assert custom["stats"]["breaks"] == [0.95, 1.05]
    bad = client.post(f"{BASE}/fields/{field['id']}/zone-maps", headers=pro.h, json={"n_zones": 3, "method": "custom", "custom_breaks": [1]})
    assert bad.status_code == 422


def test_zone_candidates_and_vegetation_zones(client, pro, fake_sentinel, monkeypatch):
    fid = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "V", "geometry": FIELD}).json()["id"]
    c = client.get(f"{BASE}/fields/{fid}/zone-candidates?years=2", headers=pro.h).json()
    assert len(c["windows"]) == 2 and c["scenes"] and {s["season"] for s in c["scenes"]} == {0, 1}
    sc = c["scenes"][0]
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: {**sc, "id": sid, "processing_baseline": "05.10", "boa_offset_applied": True, "assets": {}})
    r = client.post(f"{BASE}/fields/{fid}/vegetation-zones", headers=pro.h, json={"scene_id": sc["id"], "index": "ndvi", "n_zones": 4})
    job = client.get(f"{BASE}/jobs/{r.json()['id']}", headers=pro.h).json()
    assert job["status"] == "succeeded", job
    zm = client.get(f"{BASE}/zone-maps/{job['result']['zone_map_id']}", headers=pro.h).json()
    assert zm["source"] == "vegetation" and zm["n_zones"] == 4 and len(zm["scenes"]) == 1


def test_zone_edit_versions_compare_export_and_delete_guard(client, pro, fake_sentinel):
    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "E", "geometry": FIELD}).json()
    zm = _zones(client, pro, field["id"])
    ids = [z["id"] for z in zm["zones"]]
    merged = client.post(f"{BASE}/zone-maps/{zm['id']}/edit", headers=pro.h, json={"op": "merge", "zone_ids": ids[:2]})
    assert merged.status_code == 201, merged.text
    m = merged.json()
    assert m["version"] == 2 and m["parent_id"] == zm["id"] and len(m["zones"]) == 2
    assert sum(z["area_ha"] for z in m["zones"]) == pytest.approx(field["area_ha"], rel=1e-3)
    rec = client.post(f"{BASE}/zone-maps/{m['id']}/edit", headers=pro.h, json={"op": "reclassify", "zone_ids": [m["zones"][0]["id"]], "zone_class": 1}).json()
    assert rec["version"] == 3
    (x0, y0), (x1, y1) = FIELD["coordinates"][0][0], FIELD["coordinates"][0][2]
    line = {"type": "LineString", "coordinates": [[x0 - 0.001, (y0 + y1) / 2], [x1 + 0.001, (y0 + y1) / 2]]}
    sp = client.post(f"{BASE}/zone-maps/{zm['id']}/edit", headers=pro.h, json={"op": "split", "zone_ids": [ids[2]], "line": line}).json()
    assert len(sp["zones"]) == 4
    ren = client.post(f"{BASE}/zone-maps/{zm['id']}/edit", headers=pro.h, json={"op": "rename", "class_names": ["A", "B", "C"]}).json()
    assert ren["class_names"] == ["A", "B", "C"] and ren["version"] == 1
    cmp = client.get(f"{BASE}/zone-maps/{zm['id']}/compare/{m['id']}", headers=pro.h).json()
    assert cmp["overlap_ha"] == pytest.approx(field["area_ha"], rel=1e-3) and 0 < cmp["agreement_pct"] < 100
    for fmt in ("geojson", "csv", "shp"):
        assert client.get(f"{BASE}/zone-maps/{zm['id']}/export?format={fmt}", headers=pro.h).status_code == 200
    rx = client.post(
        f"{BASE}/fields/{field['id']}/prescriptions",
        headers=pro.h,
        json={"zone_map_id": m["id"], "name": "N", "kind": "fertilizer", "products": [{"name": "Urea", "unit": "kg/ha", "standard_rate": 100, "rates": {"1": 80, "2": 100, "3": 120}}]},
    )
    assert rx.status_code == 201
    assert client.delete(f"{BASE}/zone-maps/{m['id']}", headers=pro.h).status_code == 409
    # versions share the PNG: deleting the edit must not break the original's image
    assert client.delete(f"{BASE}/zone-maps/{m['id']}?force=true", headers=pro.h).status_code == 204
    assert client.get(zm["image_url"], headers=pro.h).status_code == 200


def test_prescription_v2_validation_preview_trial_and_exports(client, pro, fake_sentinel):
    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "R", "geometry": FIELD}).json()
    zm = _zones(client, pro, field["id"])
    prod = {"name": "Seed", "unit": "seeds/ha", "standard_rate": 70000, "rates": {"1": 60000, "2": 70000, "3": 80000}, "min_rate": 50000, "max_rate": 90000, "price_per_unit": 0.002, "currency": "USD"}
    body = {
        "zone_map_id": zm["id"],
        "name": "Seeding 2027",
        "kind": "planting",
        "products": [prod],
        "zone_notes": {"1": "sandy knoll"},
        "trial": {"enabled": True, "direction_deg": 90, "n_strips": 4, "control_width_m": 50},
    }
    neg = client.post(f"{BASE}/fields/{field['id']}/prescriptions", headers=pro.h, json={**body, "products": [{**prod, "rates": {"1": -1}}]})
    assert neg.status_code == 422
    out = client.post(f"{BASE}/fields/{field['id']}/prescriptions", headers=pro.h, json={**body, "products": [{**prod, "rates": {"1": 95000}}]})
    assert out.status_code == 422  # above max_rate
    pv = client.post(f"{BASE}/prescriptions/preview", headers=pro.h, json=body).json()
    assert pv["summary"]["valid"] and pv["summary"]["trial"] and pv["trial_geojson"]["features"]
    r = client.post(f"{BASE}/fields/{field['id']}/prescriptions", headers=pro.h, json=body)
    assert r.status_code == 201, r.text
    rx = r.json()
    s = rx["summary"]
    assert s["coverage_pct"] == pytest.approx(100, abs=0.2) and s["total_cost"] > 0 and rx["zone_notes"] == {"1": "sandy knoll"}
    roles = {z["role"] for z in s["products"][0]["per_zone"]}
    assert roles == {"zone", "control"}
    detail = client.get(f"{BASE}/prescriptions/{rx['id']}", headers=pro.h).json()
    assert {f["properties"]["role"] for f in detail["geojson"]["features"]} == {"control", "treatment"}
    ctrl = [f for f in detail["geojson"]["features"] if f["properties"]["role"] == "control"]
    assert all(f["properties"]["Seed"] == 70000 for f in ctrl)
    shp = client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=shp", headers=pro.h)
    assert shp.status_code == 200 and "Seeding_2027.shp" in zipfile.ZipFile(io.BytesIO(shp.content)).namelist()
    assert client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=csv", headers=pro.h).content.decode("utf-8-sig").startswith("zone,role")
    tif = client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=tif&resolution_m=10", headers=pro.h)
    assert tif.status_code == 200 and tif.content[:2] in (b"II", b"MM")
    gj = json.loads(client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=geojson", headers=pro.h).content)
    assert len(gj["features"]) == len(detail["geojson"]["features"])
    upd = client.put(
        f"{BASE}/prescriptions/{rx['id']}", headers=pro.h, json={**body, "kind": "irrigation", "products": [{"name": "Water", "unit": "mm", "standard_rate": 25, "rates": {"1": 30, "2": 25, "3": 20}}]}
    )
    assert upd.status_code == 200 and upd.json()["summary"]["products"][0]["quantity_unit"] == "m3"


def test_field_management_split_merge_favorite_groups_status(client, pro):
    f = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "Big", "geometry": FIELD, "irrigation": "pivot"}).json()
    assert f["status"] == "active" and f["irrigation"] == "pivot" and f["is_favorite"] is False
    g = client.post(f"{BASE}/field-groups", headers=pro.h, json={"name": "Pivots", "color": "#2E90FA"}).json()
    farm = client.post(f"{BASE}/farms", headers=pro.h, json={"name": "North farm"}).json()
    u = client.patch(f"{BASE}/fields/{f['id']}", headers=pro.h, json={"group_id": g["id"], "farm_id": farm["id"], "soil_type": "Sandy loam"}).json()
    assert u["group_id"] == g["id"] and u["farm_id"] == farm["id"] and u["soil_type"] == "Sandy loam"
    assert client.put(f"{BASE}/fields/{f['id']}/favorite", headers=pro.h).status_code == 204
    assert client.get(f"{BASE}/fields/{f['id']}", headers=pro.h).json()["is_favorite"] is True
    (x0, y0), (x1, y1) = FIELD["coordinates"][0][0], FIELD["coordinates"][0][2]
    line = {"type": "LineString", "coordinates": [[(x0 + x1) / 2, y0 - 0.001], [(x0 + x1) / 2, y1 + 0.001]]}
    parts = client.post(f"{BASE}/fields/{f['id']}/split", headers=pro.h, json={"line": line, "names": ["West", "East"]})
    assert parts.status_code == 201, parts.text
    p = parts.json()
    assert [x["name"] for x in p] == ["West", "East"] and p[1]["group_id"] == g["id"] and p[1]["farm_id"] == farm["id"]
    assert sum(x["area_ha"] for x in p) == pytest.approx(f["area_ha"], rel=1e-3)
    m = client.post(f"{BASE}/fields/merge", headers=pro.h, json={"field_ids": [p[0]["id"], p[1]["id"]], "name": "Big again"}).json()
    assert m["name"] == "Big again" and m["area_ha"] == pytest.approx(f["area_ha"], rel=1e-3)
    assert len(client.get(f"{BASE}/fields", headers=pro.h).json()) == 1
    assert client.patch(f"{BASE}/fields/{m['id']}", headers=pro.h, json={"status": "archived"}).json()["status"] == "archived"
    assert client.get(f"{BASE}/fields?status=active", headers=pro.h).json() == []
    assert client.get(f"{BASE}/fields/{m['id']}/export?format=shp", headers=pro.h).status_code == 200
    assert client.get(f"{BASE}/fields/{m['id']}/export", headers=pro.h).json()["features"][0]["properties"]["name"] == "Big again"
    assert client.delete(f"{BASE}/field-groups/{g['id']}", headers=pro.h).status_code == 204
    assert client.get(f"{BASE}/fields/{m['id']}", headers=pro.h).json()["group_id"] is None


def test_boundary_edit_invalidates_observations_and_marks_zones_stale(client, pro, fake_sentinel):
    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "S", "geometry": FIELD}).json()
    fid = field["id"]
    client.post(f"{BASE}/fields/{fid}/timeseries", headers=pro.h, json={"start": "2026-04-01", "end": "2026-07-29"})
    assert client.get(f"{BASE}/fields/{fid}/observations", headers=pro.h).json()
    zm = _zones(client, pro, fid)
    assert zm["stale"] is False
    smaller = {"type": "Polygon", "coordinates": [[[32.000, 48.500], [32.005, 48.500], [32.005, 48.502], [32.000, 48.502], [32.000, 48.500]]]}
    assert client.patch(f"{BASE}/fields/{fid}", headers=pro.h, json={"geometry": smaller}).status_code == 200
    assert client.get(f"{BASE}/fields/{fid}/observations", headers=pro.h).json() == []
    assert client.get(f"{BASE}/zone-maps/{zm['id']}", headers=pro.h).json()["stale"] is True
    # a prescription on the old zones must not be exportable for the smaller field
    rx = client.post(
        f"{BASE}/fields/{fid}/prescriptions", headers=pro.h, json={"zone_map_id": zm["id"], "name": "Old", "kind": "fertilizer", "products": [{"name": "N", "unit": "kg/ha", "standard_rate": 100, "rates": {}}]}
    ).json()
    assert rx["summary"]["valid"] is False and "boundary changed" in rx["summary"]["errors"][0]
    bad = client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=shp", headers=pro.h)
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "invalid_prescription"


def test_season_delete_guard(client, pro):
    fid = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "C", "geometry": FIELD}).json()["id"]
    sid = client.post(f"{BASE}/seasons", headers=pro.h, json={"name": "2027", "start_date": "2026-09-01", "end_date": "2027-08-31"}).json()["id"]
    client.put(f"{BASE}/fields/{fid}/crops", headers=pro.h, json={"season_id": sid, "crop": "Wheat", "sowing_date": "2026-11-15"})
    assert client.delete(f"{BASE}/seasons/{sid}", headers=pro.h).status_code == 409
    assert client.delete(f"{BASE}/seasons/{sid}?force=true", headers=pro.h).status_code == 204


def test_job_cancel_and_stale_recovery_refund(client, pro, db):
    import uuid

    from app.services import credits, jobs

    org_id = uuid.UUID(str(pro.org_id))
    before = client.get(f"{BASE}/billing", headers=pro.h).json()["wallet"]["balance"]
    txn = credits.charge(db, org_id, "timeseries", reference="test")
    job = Job(org_id=org_id, kind="timeseries", status="running", params={}, credit_txn_id=txn.id)
    db.add(job)
    db.commit()
    assert client.post(f"{BASE}/jobs/{job.id}/cancel", headers=pro.h).json()["cancel_requested"] is True
    job.updated_at = datetime.now(UTC) - timedelta(hours=1)
    db.commit()
    got = client.get(f"{BASE}/jobs/{job.id}", headers=pro.h).json()
    assert got["status"] == "failed" and "restart" in got["error"]
    assert client.get(f"{BASE}/billing", headers=pro.h).json()["wallet"]["balance"] == before
    assert jobs.recover_interrupted() == 0


def test_cancelled_job_stops_and_refunds(client, pro, fake_sentinel, monkeypatch):
    fid = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "K", "geometry": FIELD}).json()["id"]
    from app.services import jobs as jobs_mod

    real = jobs_mod._progress

    def cancelling(db, job):
        cb = real(db, job)

        def wrapped(frac):
            job.cancel_requested = True
            db.commit()
            cb(frac)

        return wrapped

    monkeypatch.setattr(jobs_mod, "_progress", cancelling)
    before = client.get(f"{BASE}/billing", headers=pro.h).json()["wallet"]["balance"]
    r = client.post(f"{BASE}/fields/{fid}/zone-maps", headers=pro.h, json={"n_zones": 3}).json()
    job = client.get(f"{BASE}/jobs/{r['id']}", headers=pro.h).json()
    assert job["status"] == "cancelled"
    assert client.get(f"{BASE}/billing", headers=pro.h).json()["wallet"]["balance"] == before
    assert client.get(f"{BASE}/fields/{fid}/zone-maps", headers=pro.h).json() == []


def test_zone_map_import_custom_layer(client, pro):
    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "I", "geometry": FIELD}).json()
    (x0, y0), (x1, y1) = FIELD["coordinates"][0][0], FIELD["coordinates"][0][2]
    mx = (x0 + x1) / 2
    fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"ec": 12.5},
                "geometry": {"type": "Polygon", "coordinates": [[[x0 - 0.01, y0 - 0.01], [mx, y0 - 0.01], [mx, y1 + 0.01], [x0 - 0.01, y1 + 0.01], [x0 - 0.01, y0 - 0.01]]]},
            },
            {"type": "Feature", "properties": {"ec": 30}, "geometry": {"type": "Polygon", "coordinates": [[[mx, y0 - 0.01], [x1 + 0.01, y0 - 0.01], [x1 + 0.01, y1 + 0.01], [mx, y1 + 0.01], [mx, y0 - 0.01]]]}},
        ],
    }
    r = client.post(f"{BASE}/fields/{field['id']}/zone-maps/import", headers=pro.h, files={"file": ("ec.geojson", json.dumps(fc), "application/json")}, data={"attribute": "ec", "name": "EC survey"})
    assert r.status_code == 201, r.text
    zm = r.json()
    assert zm["source"] == "custom" and zm["n_zones"] == 2 and zm["class_names"] == ["12.5", "30"]
    assert sum(z["area_ha"] for z in zm["zones"]) == pytest.approx(field["area_ha"], rel=1e-3)  # clipped to the field


def test_timeseries_all_indices_and_batch_observations(client, pro, fake_sentinel):
    fid = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "T", "geometry": FIELD}).json()["id"]
    ixs = ["ndvi", "ndre", "ndmi", "savi", "ndwi", "evi", "msi", "bsi", "ndti", "si"]
    r = client.post(f"{BASE}/fields/{fid}/timeseries", headers=pro.h, json={"start": "2026-04-01", "end": "2026-07-29", "indices": ixs})
    job = client.get(f"{BASE}/jobs/{r.json()['id']}", headers=pro.h).json()
    assert job["status"] == "succeeded" and job["result"]["processed"] == 6, job
    every = client.get(f"{BASE}/fields/{fid}/observations?indices=all", headers=pro.h).json()
    assert {o["index"] for o in every} == set(ixs) and len(every) == 6 * len(ixs)
    two = client.get(f"{BASE}/fields/{fid}/observations?indices=ndvi,bsi", headers=pro.h).json()
    assert {o["index"] for o in two} == {"ndvi", "bsi"}
    assert all(o["mean"] is not None for o in every)
    cat = client.get(f"{BASE}/indices", headers=pro.h).json()
    assert {"bsi", "ndti", "si", "msi", "cmr", "ndre"} <= {c["id"] for c in cat}


def test_index_image_is_smooth_clipped_and_has_contrast_variant(client, pro, fake_sentinel):
    """The map raster is interpolated (no 10 m blocks), transparent outside the boundary, and a 'Contrasted'
    (2-98 % stretch) rendering is stored next to it — switching costs no new analysis."""
    import io
    from datetime import date

    import numpy as np
    from PIL import Image

    from tests.conftest import _scenes_between

    a = pro
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Smooth", "geometry": FIELD}).json()["id"]
    sc = _scenes_between(date(2026, 5, 1), date(2026, 6, 30))[0]
    r = client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": sc["id"], "index": "ndvi"})
    assert r.status_code == 200, r.text
    o = r.json()
    assert o["contrast_url"] and o["range_contrast"][0] > o["range"][0]
    absolute = np.asarray(Image.open(io.BytesIO(client.get(o["image_url"], headers=a.h).content)).convert("RGBA"))
    contrast = np.asarray(Image.open(io.BytesIO(client.get(o["contrast_url"], headers=a.h).content)).convert("RGBA"))
    assert absolute.shape == contrast.shape and not np.array_equal(absolute[..., :3], contrast[..., :3])
    alpha = absolute[..., 3]
    assert alpha[0, 0] == 0 and alpha.max() == 255  # bbox corner is outside the polygon
    # both images are drawn in the ColorBrewer classes (Contrast spreads them over the field's p2–p98): exact class
    # colours only, more of them in Contrast; the class edges follow the interpolated values, not 10 m blocks
    from app.services import index_classes

    palette = {tuple(int(c[i : i + 2], 16) for i in (1, 3, 5)) for c in index_classes.legend_colors("ndvi")}
    for img in (absolute, contrast):
        inside = img[img[..., 3] == 255][:, :3]
        share = np.mean([tuple(p) in palette for p in inside[:: max(1, len(inside) // 2000)]])
        assert share > 0.8
    used = lambda img: {tuple(p) for p in img[img[..., 3] == 255][:, :3]} & palette  # noqa: E731
    assert len(used(contrast)) > len(used(absolute))
    # cached path: no second charge and the contrast image is served
    bal = client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"]
    again = client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": sc["id"], "index": "ndvi", "stretch": "relative"})
    assert again.json()["cached"] is True and client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == bal


def test_timeseries_stores_ndvi_thumbnails(client, pro, fake_sentinel):
    a = pro
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Thumbs", "geometry": FIELD}).json()["id"]
    r = client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-04-01", "end": "2026-07-31", "indices": ["ndvi", "ndmi"], "max_cloud": 40, "max_scenes": 6})
    assert r.status_code == 202, r.text
    obs = client.get(f"/api/v1/fields/{fid}/observations?indices=all", headers=a.h).json()
    ndvi = [o for o in obs if o["index"] == "ndvi"]
    assert ndvi and all(o["image_url"] and o["contrast_url"] and o["corners"] for o in ndvi)
    assert all(o["image_url"] is None for o in obs if o["index"] == "ndmi")


def test_timeseries_images_flag_backfills_card_images(client, pro, fake_sentinel):
    fid = client.post("/api/v1/fields", headers=pro.h, json={"name": "Cards", "geometry": FIELD}).json()["id"]
    body = {"start": "2026-04-01", "end": "2026-07-31", "indices": ["ndmi"], "max_cloud": 40, "max_scenes": 6}
    client.post(f"/api/v1/fields/{fid}/timeseries", headers=pro.h, json=body)
    assert all(o["image_url"] is None for o in client.get(f"/api/v1/fields/{fid}/observations?index=ndmi", headers=pro.h).json())
    job = client.post(f"/api/v1/fields/{fid}/timeseries", headers=pro.h, json={**body, "images": True}).json()
    assert client.get(f"/api/v1/jobs/{job['id']}", headers=pro.h).json()["result"]["processed"] == 6
    ndmi = client.get(f"/api/v1/fields/{fid}/observations?index=ndmi", headers=pro.h).json()
    assert len(ndmi) == 6 and all(o["image_url"] and o["contrast_url"] for o in ndmi)


def _local_cogs(tmp_path):
    """Sentinel-2-like GeoTIFFs around the test FIELD (UTM 36N) with a west→east vigour gradient."""
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from shapely.geometry import shape

    from app.services.geo import to_utm

    gp, crs = to_utm(shape(FIELD))
    x0, y0, x1, y1 = gp.buffer(300).bounds
    w, h = int((x1 - x0) / 10), int((y1 - y0) / 10)
    vig = np.tile(np.linspace(0.3, 0.85, w, dtype=np.float32), (h, 1))
    red = np.full((h, w), 0.06, np.float32)
    nir = red * (1 + vig) / (1 - vig)
    data = {"red": red, "nir": nir, "blue": red * 0.7, "green": red * 1.3, "rededge1": (nir + red) / 2.2, "nir08": nir, "swir16": nir * 0.6, "swir22": nir * 0.4}
    assets = {}
    for n, a in [*data.items(), ("scl", np.full((h, w), 4, np.float32))]:
        path = tmp_path / f"{n}.tif"
        dt = "uint8" if n == "scl" else "uint16"
        with rasterio.open(path, "w", driver="GTiff", width=w, height=h, count=1, dtype=dt, crs=crs, transform=from_origin(x0, y1, 10, 10)) as ds:
            ds.write((a if n == "scl" else np.clip(a * 10000, 1, 20000)).astype(dt), 1)
        assets[n] = {"href": str(path), "scale": None if n == "scl" else 1e-4, "offset": None if n == "scl" else 0.0}
    return assets


def test_farm_overview_values_and_live_farm_tiles(client, pro, fake_sentinel, monkeypatch, tmp_path):
    import io as _io
    import math

    import numpy as np
    from PIL import Image

    from app.api.v1 import imagery

    fid = client.post("/api/v1/fields", headers=pro.h, json={"name": "Farm tile", "geometry": FIELD}).json()["id"]
    client.post(f"/api/v1/fields/{fid}/timeseries", headers=pro.h, json={"start": "2026-04-01", "end": "2026-07-31", "indices": ["ndvi"], "max_scenes": 6})
    ov = client.get("/api/v1/fields-overview?index=ndvi", headers=pro.h).json()
    assert fid in ov and 0 < ov[fid]["value"] < 1 and ov[fid]["delta"] is not None and ov[fid]["scene_id"]
    assets = _local_cogs(tmp_path)
    real_get = sentinel.get_scene
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: {**real_get(sid), "assets": assets})
    imagery._scene_cache.clear()
    lon, lat, z = 32.0034, 48.50135, 16
    x = int((lon + 180) / 360 * 2**z)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**z)
    r = client.get(f"/api/v1/farm-tiles/ndvi/{z}/{x}/{y}.png", headers=pro.h)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    img = np.asarray(Image.open(_io.BytesIO(r.content)).convert("RGBA"))
    assert (img[..., 3] == 255).sum() > 1000
    far = client.get(f"/api/v1/farm-tiles/ndvi/{z}/{x + 40}/{y}.png", headers=pro.h)
    assert np.asarray(Image.open(_io.BytesIO(far.content)).convert("RGBA"))[..., 3].max() == 0


def test_detect_field_boundary_by_click(client, pro, monkeypatch):
    """Two fields with different vigour side by side, a road between them: clicking inside the left one returns
    (about) the left field only."""
    import numpy as np
    from affine import Affine
    from rasterio.features import geometry_mask
    from shapely.geometry import box, shape

    from app.services import geo, indices

    lon0, lat0 = 32.0, 48.5

    def scenes(g, s, e, max_cloud=40, limit=50):
        return [{"id": f"S2X_DET_2026060{i}_0", "date": f"2026-06-0{i}", "cloud_cover": 1.0, "assets": {}} for i in (1, 4, 7)]

    monkeypatch.setattr(sentinel, "search_scenes", scenes)
    pt_utm, crs = geo.to_utm(geo.point(lon0, lat0))
    left = box(pt_utm.x - 400, pt_utm.y - 300, pt_utm.x + 100, pt_utm.y + 300)  # ~30 ha
    right = box(pt_utm.x + 130, pt_utm.y - 300, pt_utm.x + 600, pt_utm.y + 300)

    def read_bands(scene, g4326, names):
        gp = geo.project(g4326, "EPSG:4326", crs)
        minx, miny, maxx, maxy = gp.buffer(20).bounds
        t = Affine(10, 0, np.floor(minx / 10) * 10, 0, -10, np.ceil(maxy / 10) * 10)
        w, h = int(np.ceil((maxx - t.c) / 10)), int(np.ceil((t.f - miny) / 10))
        ndvi = np.full((h, w), 0.05, np.float32)  # bare desert
        day = int(scene["date"][-1])
        ndvi[geometry_mask([left], (h, w), t, invert=True)] = 0.55 + 0.02 * day  # crop A, growing
        ndvi[geometry_mask([right], (h, w), t, invert=True)] = 0.75 - 0.03 * day  # crop B, senescing
        red = np.full((h, w), 0.06, np.float32)
        nir = red * (1 + ndvi) / (1 - ndvi)
        ins = np.ones((h, w), bool)
        return indices.BandStack({"red": red, "nir": nir, "scl": np.full((h, w), 4, np.uint8)}, ins, ins.copy(), t, crs, gp)

    monkeypatch.setattr(indices, "read_bands", read_bands)
    click = geo.project(geo.point(0, 0).__class__(pt_utm.x - 150, pt_utm.y), crs, "EPSG:4326")
    r = client.post("/api/v1/fields/detect", headers=pro.h, json={"lon": click.x, "lat": click.y})
    assert r.status_code == 200, r.text
    got = geo.project(shape(r.json()["geometry"]), "EPSG:4326", crs)
    iou = got.intersection(left).area / got.union(left).area
    assert iou > 0.85, iou
    assert got.intersection(right).area < 0.02 * right.area
    # clicking the bare desert is refused with a clear message
    desert = geo.project(geo.point(0, 0).__class__(pt_utm.x - 700, pt_utm.y), crs, "EPSG:4326")
    assert client.post("/api/v1/fields/detect", headers=pro.h, json={"lon": desert.x, "lat": desert.y}).status_code == 400


def _yield_shapefile(n_rows=40, spacing_m=8.0, kg=True, seed=1):
    """Combine passes over FIELD (UTM 36N): yield 6→10 t/ha west→east, with spikes, zeros, a stop and edge points."""
    import numpy as np
    import shapefile
    from pyproj import Transformer
    from shapely.geometry import shape

    from app.services.geo import to_utm

    rng = np.random.default_rng(seed)
    gp, crs = to_utm(shape(FIELD))
    x0, y0, x1, y1 = gp.bounds
    xs, ys = np.meshgrid(np.arange(x0 - 30, x1 + 30, spacing_m), np.linspace(y0 - 20, y1 + 20, n_rows))
    xs, ys = xs.ravel(), ys.ravel()
    true = 6 + 4 * (xs - x0) / (x1 - x0)
    yld = true + rng.normal(0, 0.35, xs.size)
    speed = np.full(xs.size, 6.5) + rng.normal(0, 0.3, xs.size)
    k = xs.size
    spikes = rng.choice(k, k // 50, replace=False)
    yld[spikes] = 45.0
    zeros = rng.choice(k, k // 50, replace=False)
    yld[zeros] = 0.0
    stop = rng.choice(k, k // 80, replace=False)
    speed[stop] = 0.2
    yld[stop] = 2.0
    lon, lat = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform(xs, ys)
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POINT)
    w.field("Yld_Vol_Dr", "N", 12, 2)  # volume first in the table: mass must still be picked
    w.field("Yld_Mass_D", "N", 12, 2)
    w.field("Speed", "N", 8, 2)
    w.field("Moisture", "N", 8, 2)
    for i in range(k):
        w.point(float(lon[i]), float(lat[i]))
        w.record(float(yld[i] * 14.9), float(yld[i] * (1000 if kg else 1)), float(speed[i]), 14.0)
    w.close()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for ext, b in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            z.writestr(f"harvest.{ext}", b.getvalue())
        z.writestr("harvest.prj", 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]')
    from shapely import contains_xy

    inside = contains_xy(gp, xs, ys)
    return buf.getvalue(), float(true[inside].mean())


def test_yield_map_upload_cleaning_report_and_exports(client, pro, fake_sentinel):
    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "Y", "geometry": FIELD}).json()
    fid = field["id"]
    data, true_mean = _yield_shapefile()
    files = {"file": ("harvest.zip", data, "application/zip")}
    pv = client.post(f"{BASE}/fields/{fid}/yield-maps/preview", headers=pro.h, files=files)
    assert pv.status_code == 200, pv.text
    pv = pv.json()
    assert pv["yield_column"] == "Yld_Mass_D" and pv["unit"] == "kg/ha" and pv["speed_column"] == "Speed" and pv["moisture_column"] == "Moisture"
    assert 30 < pv["inside_pct"] < 100
    season = client.post(f"{BASE}/seasons", headers=pro.h, json={"name": "S26", "start_date": "2025-09-01", "end_date": "2026-08-31"}).json()
    cr = client.put(f"{BASE}/fields/{fid}/crops", headers=pro.h, json={"season_id": season["id"], "crop": "Wheat", "expected_yield_t_ha": 8})
    assert cr.status_code == 200, cr.text
    r = client.post(
        f"{BASE}/fields/{fid}/yield-maps",
        headers=pro.h,
        files=files,
        data={"yield_column": "Yld_Mass_D", "unit": "kg/ha", "speed_column": "Speed", "crop": "Wheat", "harvested_on": "2026-05-02", "season_id": season["id"]},
    )
    assert r.status_code == 201, r.text
    y = r.json()
    st = y["stats"]
    assert abs(st["mean_t_ha"] - true_mean) / true_mean < 0.04, (st["mean_t_ha"], true_mean)
    rm = st["removed"]
    assert rm["invalid"] > 0 and rm["outside_field"] > 0 and rm["speed"] > 0 and rm["global_outlier"] > 0
    assert st["points_clean"] < st["points_raw"] and st["coverage_pct"] > 90 and st["max_t_ha"] < 15
    assert abs(st["total_t"] - st["mean_t_ha"] * st["area_ha"]) < 1
    # season yield recorded from the map
    crops = client.get(f"{BASE}/fields/{fid}", headers=pro.h).json()["crops"]
    assert crops[0]["actual_yield_t_ha"] is not None, (y["season_id"], y["harvested_on"], y["crop"])
    assert abs(crops[0]["actual_yield_t_ha"] - round(st["mean_t_ha"], 2)) < 1e-6
    assert client.get(y["image_url"], headers=pro.h).content[:4] == b"\x89PNG"
    tif = client.get(f"{BASE}/yield-maps/{y['id']}/export.tif", headers=pro.h)
    assert tif.status_code == 200 and tif.content[:2] in (b"II", b"MM")
    assert len(client.get(f"{BASE}/fields/{fid}/yield-maps", headers=pro.h).json()) == 1
    # five yield classes: where and how much, adding up to the field; wheat travels in sacks
    yc = client.get(f"{BASE}/yield-maps/{y['id']}/classes", headers=pro.h).json()
    assert yc["n"] == 5 and yc["load"] == "grain" and yc["breaks"] == sorted(yc["breaks"])
    assert abs(sum(c["pct"] for c in yc["classes"]) - 100) < 0.1 and all(c["area_ha"] > 0 for c in yc["classes"])
    assert abs(sum(c["total_t"] for c in yc["classes"]) - st["total_t"]) / st["total_t"] < 0.02
    means = [c["mean_t_ha"] for c in yc["classes"]]
    assert means == sorted(means) and yc["classes"][0]["lo"] is None and yc["classes"][-1]["hi"] is None
    import base64 as _b64

    import numpy as np

    cells = np.frombuffer(_b64.b64decode(yc["grid"]), np.uint8)
    assert cells.size == yc["w"] * yc["h"] and set(np.unique(cells)) == {0, 1, 2, 3, 4, 5}
    # report by zones + prescription rates + trial strips
    zm = _zones(client, pro, fid)
    prod = {"name": "Seed", "unit": "seeds/ha", "standard_rate": 70000, "rates": {"1": 60000, "2": 70000, "3": 80000}}
    rx = client.post(
        f"{BASE}/fields/{fid}/prescriptions",
        headers=pro.h,
        json={"zone_map_id": zm["id"], "name": "Seeding", "kind": "planting", "products": [prod], "trial": {"enabled": True, "direction_deg": 0, "n_strips": 4, "control_width_m": 40}},
    ).json()
    rep = client.get(f"{BASE}/yield-maps/{y['id']}/report?prescription_id={rx['id']}", headers=pro.h).json()
    assert len(rep["zones"]) == 3 and all(z["mean_t_ha"] for z in rep["zones"])
    assert abs(sum(z["area_ha"] for z in rep["zones"]) - st["area_ha"]) / st["area_ha"] < 0.1
    assert len(rep["rates"]) == 3 and rep["product"]["unit"] == "seeds/ha" and rep["expected_t_ha"] == 8
    assert rep["trial"] and rep["trial"]["control_t_ha"] > 0 and rep["trial"]["vra_t_ha"] > 0
    # economics: margins per zone and advice for next season
    eco = client.get(f"{BASE}/yield-maps/{y['id']}/economics", headers=pro.h, params={"prescription_id": rx["id"], "crop_price": 900}).json()
    assert [z["zone_class"] for z in eco["zones"]] == [1, 2, 3] and all(z["revenue_ha"] > 0 for z in eco["zones"])
    assert eco["products"] == ["Seed"] and {z["advice"]["action"] for z in eco["zones"]} <= {"increase", "decrease", "keep", "test"}
    assert "price" in eco["notes"][0]  # no seed price in this prescription
    assert client.get(f"{BASE}/yield-maps/{y['id']}/economics", headers=pro.h, params={"prescription_id": rx["id"], "crop_price": 0}).status_code == 422
    # next season's prescription from the advice, with a strip trial to keep measuring
    nx = client.post(f"{BASE}/yield-maps/{y['id']}/next-prescription", headers=pro.h, json={"prescription_id": rx["id"], "crop_price": 900})
    assert nx.status_code == 201, nx.text
    nx = nx.json()
    assert nx["name"] == "Seeding · next season" and nx["kind"] == "planting" and nx["id"] != rx["id"]
    full = client.get(f"{BASE}/prescriptions/{nx['id']}", headers=pro.h).json()
    assert full["products"][0]["rates"] == {str(z["zone_class"]): z["advice"]["suggested_rate"] for z in eco["zones"]}
    assert full["trial_geojson"] and full["trial_geojson"]["features"] and set(full["zone_notes"]) == {"1", "2", "3"}
    assert "900" in full["notes"] and len(client.get(f"{BASE}/fields/{fid}/prescriptions", headers=pro.h).json()) == 2
    # farm-level results: the applied prescription is remembered with the yield map
    assert client.put(f"{BASE}/yield-maps/{y['id']}/prescription", headers=pro.h, json={"prescription_id": rx["id"]}).json()["prescription_id"] == rx["id"]
    farm = client.get(f"{BASE}/analytics/vra", headers=pro.h, params={"prices": "wheat:900, bad:x"}).json()
    row = next(r for r in farm["rows"] if r["yield_map_id"] == y["id"])
    assert row["prescription"] == {"id": rx["id"], "name": "Seeding", "linked": True} and row["trial"] and row["inputs"][0]["name"] == "Seed"
    assert row["advice"] and farm["prices"] == {"wheat": 900} and farm["totals"]["with_trial"] >= 1
    assert farm["totals"]["inputs_saved"] and farm["totals"]["inputs_saved"][0]["quantity_unit"] == "seeds"
    # season report: PDF / Word / Excel, English and Arabic
    import io as _io

    from docx import Document as _Doc
    from openpyxl import load_workbook as _lwb

    for lang in ("en", "ar"):
        pdf = client.get(f"{BASE}/reports/season", headers=pro.h, params={"format": "pdf", "lang": lang, "prices": "wheat:900"})
        assert pdf.status_code == 200 and pdf.content[:5] == b"%PDF-" and pdf.headers["content-type"] == "application/pdf"
        dx = client.get(f"{BASE}/reports/season", headers=pro.h, params={"format": "docx", "lang": lang, "prices": "wheat:900"})
        text = "\n".join(p.text for p in _Doc(_io.BytesIO(dx.content)).paragraphs)
        assert ("Season report" if lang == "en" else "تقرير الموسم") in "\n".join(c.text for t_ in _Doc(_io.BytesIO(dx.content)).tables for r in t_.rows for c in r.cells) + text
        wb = _lwb(_io.BytesIO(client.get(f"{BASE}/reports/season", headers=pro.h, params={"format": "xlsx", "lang": lang, "prices": "wheat:900"}).content))
        assert len(wb.sheetnames) == 4 and wb.worksheets[0].sheet_view.rightToLeft == (lang == "ar")
        zones = wb.worksheets[2]
        assert zones.max_row >= 4 and any(c.value for c in zones["I"][1:])  # advice per zone filled from the trial
    assert client.get(f"{BASE}/reports/season", headers=pro.h, params={"format": "odt"}).status_code == 422
    # wrong column / unit gives a clear error, delete cleans up
    bad = client.post(f"{BASE}/fields/{fid}/yield-maps", headers=pro.h, files=files, data={"yield_column": "Nope", "unit": "t/ha"})
    assert bad.status_code == 400
    assert client.delete(f"{BASE}/yield-maps/{y['id']}", headers=pro.h).status_code == 204
    assert client.get(f"{BASE}/fields/{fid}/yield-maps", headers=pro.h).json() == []


def test_yield_csv_bushels(client, pro):
    import numpy as np
    from shapely.geometry import shape

    fid = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "C", "geometry": FIELD}).json()["id"]
    g = shape(FIELD)
    x0, y0, x1, y1 = g.bounds
    rng = np.random.default_rng(3)
    rows = ["Longitude,Latitude,Dry Yield (bu/ac),Speed (mph)"]
    for _ in range(3000):
        rows.append(f"{rng.uniform(x0, x1):.7f},{rng.uniform(y0, y1):.7f},{rng.normal(180, 12):.1f},{rng.normal(4.5, 0.2):.2f}")
    data = "\n".join(rows).encode()
    pv = client.post(f"{BASE}/fields/{fid}/yield-maps/preview", headers=pro.h, files={"file": ("y.csv", data, "text/csv")}).json()
    assert pv["yield_column"] == "Dry Yield (bu/ac)" and pv["unit"] == "bu/ac" and pv["speed_column"] == "Speed (mph)"
    r = client.post(f"{BASE}/fields/{fid}/yield-maps", headers=pro.h, files={"file": ("y.csv", data, "text/csv")}, data={"yield_column": pv["yield_column"], "unit": "bu/ac", "crop": "Corn"}).json()
    assert abs(r["stats"]["mean_t_ha"] - 180 * 25.40 / 1000 / 0.404686) < 0.4  # ≈ 11.3 t/ha


def test_prescription_isoxml_export_grid_and_zones(client, pro, fake_sentinel):
    import io as _io
    import zipfile as _zip

    import numpy as np

    from app.services import isoxml

    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "ISO", "geometry": FIELD}).json()
    zm = _zones(client, pro, field["id"])
    seed = {"name": "Corn seed", "unit": "seeds/ha", "standard_rate": 70000, "rates": {"1": 60000, "2": 70000, "3": 80000}}
    urea = {"name": "Urea", "unit": "kg/ha", "standard_rate": 150, "rates": {"1": 120, "2": 150, "3": 185.5}}
    rx = client.post(
        f"{BASE}/fields/{field['id']}/prescriptions",
        headers=pro.h,
        json={"zone_map_id": zm["id"], "name": "Corn VRA 2027", "kind": "multiple", "products": [seed, urea], "trial": {"enabled": True, "direction_deg": 0, "n_strips": 4, "control_width_m": 30}},
    ).json()
    r = client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=isoxml&resolution_m=5", headers=pro.h)
    assert r.status_code == 200, r.text
    assert "ISOXML" in r.headers["content-disposition"]
    names = _zip.ZipFile(_io.BytesIO(r.content)).namelist()
    assert {"TASKDATA/TASKDATA.XML", "TASKDATA/GRD00001.BIN"} <= set(names)
    root, grid = isoxml.read_grid(r.content)
    assert root.tag == "ISO11783_TaskData" and root.get("VersionMajor") == "4"
    assert [p.get("B") for p in root.findall("PDT")] == ["Corn seed", "Urea"]
    tsk = root.find("TSK")
    assert tsk.get("E") == "PFD1" and tsk.get("H") == "1" and tsk.get("J") == "2"
    tpl = [z for z in tsk.findall("TZN") if z.get("A") == "1"][0]
    assert [(v.get("A"), v.get("C")) for v in tpl.findall("PDV")] == [("000B", "PDT1"), ("0006", "PDT2")]
    assert root.find("PFD/PLN").get("A") == "1" and len(root.findall("PFD/PLN/LSG/PNT")) > 3
    vpn = {v.get("A"): v for v in root.findall("VPN")}
    assert vpn["VPN1"].get("E") == "seeds/ha" and float(vpn["VPN1"].get("C")) == 10 and float(vpn["VPN2"].get("C")) == 0.01
    seeds, kg = grid[..., 0], grid[..., 1]
    inside = seeds > 0
    assert inside.mean() > 0.5 and (seeds[~inside] == 0).all()  # out of field = 0
    assert set(np.unique(seeds[inside])) <= {6000, 7000, 8000}  # seeds/ha × 0.1 (count per m², resolution 0.001)
    assert set(np.unique(kg[inside])) <= {12000, 15000, 18550}  # kg/ha × 100 (mg/m²)
    assert {6000, 8000} <= set(np.unique(seeds[inside]))
    # zones mode: one treatment zone per zone (+ control strips), polygons, no binary
    z = client.get(f"{BASE}/prescriptions/{rx['id']}/export?format=isoxml&isoxml_mode=zones", headers=pro.h)
    root2, g2 = isoxml.read_grid(z.content)
    assert g2 is None
    tz = [t for t in root2.findall("TSK/TZN") if int(t.get("A")) >= 4]
    assert len(tz) >= 3 and all(t.find("PLN") is not None and t.find("PLN").get("A") == "2" for t in tz)
    ctrl = [t for t in tz if "control" in t.get("B")]
    assert ctrl and all(t.find("PDV").get("B") == "7000" for t in ctrl)
    # an irrigation prescription in mm is refused with a clear message (and not charged)
    water = client.post(
        f"{BASE}/fields/{field['id']}/prescriptions",
        headers=pro.h,
        json={"zone_map_id": zm["id"], "name": "Water", "kind": "irrigation", "products": [{"name": "Water", "unit": "mm", "standard_rate": 8, "rates": {"1": 10, "2": 8, "3": 6}}]},
    )
    if water.status_code == 201:
        bad = client.get(f"{BASE}/prescriptions/{water.json()['id']}/export?format=isoxml", headers=pro.h)
        assert bad.status_code == 400 and "Shapefile" in bad.text


def test_send_prescription_to_john_deere(client, pro, fake_sentinel):
    import io as _io
    import zipfile as _zip
    from urllib.parse import parse_qs, urlparse

    import httpx

    from app.services.fleet import providers

    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "JD field", "geometry": FIELD}).json()
    zm = _zones(client, pro, field["id"])
    rx = client.post(
        f"{BASE}/fields/{field['id']}/prescriptions",
        headers=pro.h,
        json={"zone_map_id": zm["id"], "name": "Urea top-dress", "kind": "fertilizer", "products": [{"name": "Urea", "unit": "kg/ha", "standard_rate": 150, "rates": {"1": 120, "2": 150, "3": 180}}]},
    ).json()
    assert client.get(f"{BASE}/prescriptions/{rx['id']}/destinations", headers=pro.h).json() == {"destinations": [], "deliveries": []}
    got: dict = {"files": 0}

    def handler(req: httpx.Request):
        if req.url.path.endswith("/v1/token"):
            return httpx.Response(200, json={"access_token": "jd-a", "refresh_token": "jd-r", "expires_in": 3600})
        if req.method == "POST" and req.url.path.endswith("/organizations/4242/files"):
            if got.get("deny"):
                return httpx.Response(403, json={})
            assert req.headers["authorization"] == "Bearer jd-a" and "deere.axiom" in req.headers["content-type"]
            got["name"] = httpx.Response(200, content=req.content).json()["name"]
            got["files"] += 1
            return httpx.Response(201, headers={"Location": "https://partnerapi.deere.com/platform/files/777"})
        if req.method == "PUT" and req.url.path.endswith("/files/777"):
            assert req.headers["content-type"] == "application/zip"
            got["zip"] = req.content
            return httpx.Response(204)
        return httpx.Response(404, json={})

    providers._TRANSPORT["john_deere"] = httpx.MockTransport(handler)
    try:
        c = client.post(f"{BASE}/fleet/connections", headers=pro.h, json={"provider": "john_deere", "name": "JD", "values": {"client_id": "app", "client_secret": "s", "organization_id": "4242"}}).json()
        d = client.get(f"{BASE}/prescriptions/{rx['id']}/destinations", headers=pro.h).json()["destinations"]
        assert len(d) == 1 and d[0]["ready"] is False  # not signed in yet
        start = client.get(f"{BASE}/fleet/connections/{c['id']}/oauth/start", headers=pro.h).json()
        q = parse_qs(urlparse(start["url"]).query)
        assert "files" in q["scope"][0]
        client.get(f"{BASE}/fleet/oauth/callback?state={q['state'][0]}&code=abc", follow_redirects=False)
        assert client.get(f"{BASE}/prescriptions/{rx['id']}/destinations", headers=pro.h).json()["destinations"][0]["ready"] is True
        r = client.post(f"{BASE}/prescriptions/{rx['id']}/send", headers=pro.h, json={"connection_id": c["id"], "mode": "zones"})
        assert r.status_code == 200, r.text
        assert r.json()["file_id"] == "777" and got["name"].endswith("_ISOXML.zip") and "JD_field" in got["name"]
        assert "TASKDATA/TASKDATA.XML" in [n.upper() for n in _zip.ZipFile(_io.BytesIO(got["zip"])).namelist()]
        dl = client.get(f"{BASE}/prescriptions/{rx['id']}/destinations", headers=pro.h).json()["deliveries"]
        assert len(dl) == 1 and dl[0]["connection"] == "JD" and dl[0]["mode"] == "zones"
        got["deny"] = True  # an old sign-in without the 'files' permission
        r = client.post(f"{BASE}/prescriptions/{rx['id']}/send", headers=pro.h, json={"connection_id": c["id"]})
        assert r.status_code == 400 and "reconnect" in r.text.lower()
        assert client.get(f"{BASE}/fleet/connections", headers=pro.h).json()[0]["status"] == "needs_auth"
        push = client.post(f"{BASE}/fleet/connections", headers=pro.h, json={"provider": "push", "name": "P"}).json()
        assert client.post(f"{BASE}/prescriptions/{rx['id']}/send", headers=pro.h, json={"connection_id": push["id"]}).status_code == 400
    finally:
        providers._TRANSPORT.clear()


def test_john_deere_field_operations_import(client, pro):
    from datetime import UTC, datetime, timedelta
    from urllib.parse import parse_qs, urlparse

    import httpx

    from app.services.fleet import providers

    field = client.post(f"{BASE}/fields", headers=pro.h, json={"name": "North 40", "geometry": FIELD}).json()
    harvest_zip, true_mean = _yield_shapefile()
    far_zip = _yield_shapefile(n_rows=6)[0]  # reused geometry, shifted below by serving it for a field we don't have
    now = datetime.now(UTC)
    state = {"ready": False, "listed": 0}

    def ops():
        base = {"cropName": "WHEAT_HARD_RED", "startDate": (now - timedelta(days=2)).isoformat(), "endDate": (now - timedelta(days=2, hours=-3)).isoformat()}
        return [
            {"id": "H1", "fieldOperationType": "harvest", **base},
            {"id": "A1", "fieldOperationType": "application", **base},
            {"id": "S1", "fieldOperationType": "seeding", **base},
            {"id": "X1", "fieldOperationType": "application", **base},
        ]

    def handler(req: httpx.Request):
        p = req.url.path
        if p.endswith("/v1/token"):
            return httpx.Response(200, json={"access_token": "jd-a", "refresh_token": "jd-r", "expires_in": 3600})
        if p.endswith("/organizations/4242/fields"):
            return httpx.Response(200, json={"values": [{"id": "F9", "name": "JD north"}], "links": []})
        if p.endswith("/fields/F9/fieldOperations"):
            state["listed"] += 1
            assert "startDate=" in str(req.url)
            return httpx.Response(200, json={"values": ops(), "links": []})
        if "/fieldOps/" in p:
            assert req.headers["accept"] == "application/zip"
            op = p.rsplit("/", 1)[1]
            if op == "H1" and not state["ready"]:
                return httpx.Response(202)  # Operations Center still preparing the export
            if op == "X1":
                return httpx.Response(200, content=_shift_zip(far_zip))
            return httpx.Response(200, content=harvest_zip)
        if p.endswith("/measurementTypes"):
            op = p.split("/")[-2]
            if op == "A1":
                return httpx.Response(
                    200,
                    json={
                        "values": [{"@type": "ApplicationRateResult", "area": {"value": 98.8, "unitId": "ac"}, "averageMaterial": {"value": 150, "unitId": "kg1ha-1"}, "productTotals": [{"name": "Urea 46%"}]}]
                    },
                )
            return httpx.Response(200, json={"values": [{"@type": "HarvestYieldResult", "area": {"value": 39.5, "unitId": "ha"}, "averageYield": {"value": 7.9, "unitId": "t1ha-1"}}]})
        return httpx.Response(404, json={})

    providers._TRANSPORT["john_deere"] = httpx.MockTransport(handler)
    try:
        c = client.post(f"{BASE}/fleet/connections", headers=pro.h, json={"provider": "john_deere", "name": "JD", "values": {"client_id": "app", "client_secret": "s", "organization_id": "4242"}}).json()
        assert c["can_import_field_data"] is True
        q = parse_qs(urlparse(client.get(f"{BASE}/fleet/connections/{c['id']}/oauth/start", headers=pro.h).json()["url"]).query)
        client.get(f"{BASE}/fleet/oauth/callback?state={q['state'][0]}&code=abc", follow_redirects=False)
        r = client.post(f"{BASE}/fleet/connections/{c['id']}/import-field-data", headers=pro.h).json()
        assert r == {"listed": 4, "imported": 2, "pending": 1, "skipped": 1, "failed": 0}, r
        ops_ = {o["kind"]: o for o in client.get(f"{BASE}/operations", headers=pro.h, params={"field_id": field["id"]}).json()}
        assert ops_["fertilizing"]["area_ha"] == pytest.approx(39.98, abs=0.05) and "Urea 46%" in ops_["fertilizing"]["notes"]
        assert ops_["planting"]["status"] == "done" and "John Deere" in ops_["planting"]["notes"]
        imp = {i["external_id"]: i for i in client.get(f"{BASE}/fleet/connections/{c['id']}/imports", headers=pro.h).json()}
        assert imp["H1"]["status"] == "pending" and imp["X1"]["status"] == "skipped" and imp["A1"]["field_name"] == "North 40"
        # next run: the harvest export is ready → a yield map + a harvest operation; nothing is imported twice
        state["ready"] = True
        r = client.post(f"{BASE}/fleet/connections/{c['id']}/import-field-data", headers=pro.h).json()
        assert r["imported"] == 1 and r["listed"] == 4
        ymaps = client.get(f"{BASE}/fields/{field['id']}/yield-maps", headers=pro.h).json()
        assert len(ymaps) == 1 and "John Deere" in ymaps[0]["name"] and ymaps[0]["crop"] == "Wheat Hard Red"
        assert ymaps[0]["stats"]["mean_t_ha"] == pytest.approx(true_mean, rel=0.08)
        assert sum(o["kind"] == "harvest" for o in client.get(f"{BASE}/operations", headers=pro.h, params={"field_id": field["id"]}).json()) == 1
        assert client.post(f"{BASE}/fleet/connections/{c['id']}/import-field-data", headers=pro.h).json()["imported"] == 0
    finally:
        providers._TRANSPORT.clear()


def _shift_zip(zbytes: bytes, dlat: float = 0.45) -> bytes:
    """Same yield shapefile moved ~50 km north (a field that isn't drawn in AgroSyntra)."""
    import shapefile

    zin = zipfile.ZipFile(io.BytesIO(zbytes))
    r = shapefile.Reader(shp=io.BytesIO(zin.read("harvest.shp")), shx=io.BytesIO(zin.read("harvest.shx")), dbf=io.BytesIO(zin.read("harvest.dbf")))
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POINT)
    w.fields = r.fields[1:]
    for sr in r.iterShapeRecords():
        x, y = sr.shape.points[0]
        w.point(x, y + dlat)
        w.record(*sr.record)
    w.close()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for ext, b in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            z.writestr(f"harvest.{ext}", b.getvalue())
    return buf.getvalue()


def test_identical_analyses_at_once_compute_once(client, pro, fake_sentinel, monkeypatch):
    """The map layer and the timeline asking for the same date together (or a double click) cost one computation."""
    import threading
    import time
    from datetime import date

    from app.services import indices
    from tests.conftest import _scenes_between

    a = pro
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Once", "geometry": FIELD}).json()["id"]
    sc = _scenes_between(date(2026, 5, 1), date(2026, 6, 30))[0]
    real, calls = indices.analyze, []

    def slow(*args, **kw):
        calls.append(1)
        time.sleep(0.4)
        return real(*args, **kw)

    monkeypatch.setattr(indices, "analyze", slow)
    out: list = []
    ts = [threading.Thread(target=lambda: out.append(client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": sc["id"], "index": "ndvi"}))) for _ in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert [r.status_code for r in out] == [200, 200, 200], [r.text for r in out]
    assert len(calls) == 1
    assert sorted(r.json()["cached"] for r in out) == [False, True, True]
    assert len({r.json()["id"] for r in out}) == 1


def test_a_cut_off_image_is_recomputed_not_served(client, pro, fake_sentinel, db):
    """A disk that filled up mid-write (older versions) left a truncated PNG: the date is analysed again."""
    from datetime import date

    from app.services import storage
    from tests.conftest import _scenes_between

    a = pro
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Cut", "geometry": FIELD}).json()["id"]
    sc = _scenes_between(date(2026, 5, 1), date(2026, 6, 30))[0]
    o = client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": sc["id"], "index": "ndvi"}).json()
    import uuid

    from app.models import IndexObservation

    key = db.get(IndexObservation, uuid.UUID(o["id"])).image_key
    assert storage.complete_png(key)
    p = storage._path(key)
    p.write_bytes(p.read_bytes()[:200])
    assert not storage.complete_png(key)
    again = client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": sc["id"], "index": "ndvi"}).json()
    assert again["cached"] is False and again["id"] == o["id"]
    db.expire_all()
    assert storage.complete_png(db.get(IndexObservation, uuid.UUID(o["id"])).image_key)
    assert not list(p.parent.glob(".*.part"))  # no half-written leftovers


def test_report_gallery_thumbnail_is_the_fields_index_on_that_date(client, pro, fake_sentinel, db):
    """Every date of the productivity report shows its own NDVI over the field (clipped), not the raw satellite tile."""
    import io
    from datetime import date

    import numpy as np
    from PIL import Image

    from app.services import storage
    from tests.conftest import _scenes_between

    a = pro
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Gallery", "geometry": FIELD}).json()["id"]
    sc = _scenes_between(date(2026, 5, 1), date(2026, 6, 30))[0]
    r = client.get(f"/api/v1/fields/{fid}/scene-thumb/{sc['id']}/ndvi.png", headers=a.h)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    img = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGBA"))
    assert img[0, 0, 3] == 0 and img[..., 3].max() == 255  # clipped to the field
    assert max(img.shape[:2]) <= 320  # thumbnail-sized
    import json as _json

    corners = _json.loads(r.headers["x-corners"])
    assert len(corners) == 4 and all(len(c) == 2 for c in corners)  # where to lay it on the basemap
    assert len(list((storage._root() / f"orgs/{a.org_id}/imagery/{fid}/thumbs").glob("*.png"))) == 1  # kept, with the field
    again = client.get(f"/api/v1/fields/{fid}/scene-thumb/{sc['id']}/ndvi.png", headers=a.h)
    assert again.content == r.content and again.headers["x-corners"] == r.headers["x-corners"]
    assert client.get(f"/api/v1/fields/{fid}/scene-thumb/{sc['id']}/nope.png", headers=a.h).status_code == 400


def test_point_values_grid_and_saved_satellite_layer(client, pro, fake_sentinel, monkeypatch, tmp_path):
    """Values under the pointer come as a small grid (exact index at any lon/lat of the field); the map's index of one
    date can be kept as a GIS layer drawn live with its legend."""
    import base64
    import math

    import numpy as np

    from app.api.v1 import imagery

    fid = client.post("/api/v1/fields", headers=pro.h, json={"name": "Probe", "geometry": FIELD}).json()["id"]
    assets = _local_cogs(tmp_path)
    real_get = sentinel.get_scene
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: {**real_get(sid), "assets": assets})
    imagery._scene_cache.clear()
    imagery._VALUES.clear()
    sid = "S2X_TEST_20260601_0"
    g = client.get(f"/api/v1/fields/{fid}/values/{sid}/ndvi", headers=pro.h)
    assert g.status_code == 200, g.text
    d = g.json()
    vals = np.frombuffer(base64.b64decode(d["values"]), "<i2").reshape(d["h"], d["w"])

    def at(lon, lat):
        a, b, c, e, f_, h = d["to_px"]
        col, row = a * lon + b * lat + c, e * lon + f_ * lat + h
        return vals[int(math.floor(row)), int(math.floor(col))] * d["scale"]

    west, east = at(32.0006, 48.5013), at(32.0062, 48.5013)
    assert 0.2 < west < east < 0.95  # the west→east vigour gradient of the fixture, read at two points
    assert client.get(f"/api/v1/fields/{fid}/values/{sid}/nope", headers=pro.h).status_code == 400
    ly = client.post("/api/v1/gis/layers/satellite", headers=pro.h, json={"field_id": fid, "scene_id": sid, "layer": "ndvi", "vmin": 0.3, "vmax": 0.9})
    assert ly.status_code == 201, ly.text
    lj = ly.json()
    assert lj["kind"] == "raster" and lj["source_type"] == "sentinel2" and lj["meta"]["legend"]["range"] == [0.3, 0.9] and "Probe" in lj["name"]
    z = 16
    x = int((32.0034 + 180) / 360 * 2**z)
    y = int((1 - math.asinh(math.tan(math.radians(48.50135))) / math.pi) / 2 * 2**z)
    t = client.get(lj["tiles"].replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y)), headers=pro.h)
    assert t.status_code == 200 and t.content[:4] == b"\x89PNG" and len(t.content) > 200
    tc = client.post("/api/v1/gis/layers/satellite", headers=pro.h, json={"field_id": fid, "scene_id": sid, "layer": "agriculture"}).json()
    assert tc["meta"]["legend"] is None and tc["name"].startswith("Agriculture")


def test_yield_load_kind_follows_the_crop():
    from app.services.yield_maps import load_kind

    assert load_kind("Wheat") == "grain" and load_kind("قمح") == "grain" and load_kind("") == "grain" and load_kind("Quinoa") == "grain"
    assert load_kind("Rhodes grass") == "grass" and load_kind("رودس") == "grass"
    assert load_kind("Alfalfa") == "legume" and load_kind("برسيم حجازي") == "legume" and load_kind("فصة") == "legume" and load_kind("Berseem") == "legume"
    assert load_kind("Tomato") == "veg" and load_kind("طماطم") == "veg" and load_kind("Onion") == "veg"
    assert load_kind("Date palm") == "dates" and load_kind("تمر") == "dates" and load_kind("نخيل") == "dates"


def test_index_means_every_index_of_one_image(client, pro, fake_sentinel, monkeypatch, tmp_path):
    """The layer list's readings: the field's mean in every index of one image, from one read of its bands, no credits."""
    from app.api.v1 import imagery

    fid = client.post("/api/v1/fields", headers=pro.h, json={"name": "Means", "geometry": FIELD}).json()["id"]
    assets = _local_cogs(tmp_path)
    real_get = sentinel.get_scene
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: {**real_get(sid), "assets": assets})
    imagery._scene_cache.clear()
    imagery._MEANS.clear()
    before = client.get("/api/v1/billing/credits", headers=pro.h).json().get("balance")
    r = client.get(f"/api/v1/fields/{fid}/index-means/S2X_TEST_20260601_0", headers=pro.h)
    assert r.status_code == 200, r.text
    m = r.json()["means"]
    assert {"ndvi", "savi", "msavi", "evi", "gndvi", "ndmi"} <= set(m)  # the fixture's bands allow these
    assert 0.2 < m["ndvi"] < 0.95 and m["savi"] < m["ndvi"]  # SAVI reads lower than NDVI over the same canopy
    assert "ndre" not in m or m["ndre"] is not None
    assert client.get("/api/v1/billing/credits", headers=pro.h).json().get("balance") == before  # free, like the point values

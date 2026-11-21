"""Background jobs (time series, productivity zones) end-to-end through the API.

Only satellite I/O is replaced: `sentinel.search_scenes` and `indices.read_bands` return synthetic 10 m rasters on the
field's real UTM grid. Everything else — job state machine, credits, index maths, zoning, vectorization, PostGIS
storage, PNG storage, follow-on sampling/prescriptions — is the production code path.
"""

import os

import numpy as np
import pytest

from app.core.errors import UpstreamError
from app.services import indices, sentinel
from tests.conftest import FIELD, _scenes_between, fake_read_bands, needs_db  # noqa: F401

pytestmark = needs_db


def _pro(client, account, owner):
    r = client.post("/api/v1/billing/change-plan", headers=account.h, json={"plan_code": "professional", "method": "manual"}).json()
    assert client.post(f"/api/v1/admin/invoices/{r['invoice']['id']}/mark-paid", headers=owner.h, json={}).status_code == 200


def _balance(client, a):
    return client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"]


# ------------------------------------------------------------------ time series


def test_timeseries_job_success(client, make_account, owner, fake_sentinel):
    a = make_account()
    _pro(client, a, owner)
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "TS", "geometry": FIELD}).json()["id"]
    before = _balance(client, a)
    r = client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-04-01", "end": "2026-08-31", "indices": ["ndvi", "ndmi"], "max_cloud": 50, "max_scenes": 24})
    assert r.status_code == 202, r.text
    job = client.get(f"/api/v1/jobs/{r.json()['id']}", headers=a.h).json()  # TestClient runs background tasks before returning
    assert job["status"] == "succeeded", job
    assert job["progress"] == 1.0 and job["result"]["processed"] == 6 and job["result"]["skipped"] == 0
    assert _balance(client, a) == before - 3
    ndvi = client.get(f"/api/v1/fields/{fid}/observations?index=ndvi", headers=a.h).json()
    ndmi = client.get(f"/api/v1/fields/{fid}/observations?index=ndmi", headers=a.h).json()
    assert len(ndvi) == 6 and len(ndmi) == 6
    assert [o["date"] for o in ndvi] == sorted(o["date"] for o in ndvi)
    assert all(0.2 < o["mean"] < 0.95 and o["valid_fraction"] == 1.0 for o in ndvi)
    # every clear date carries the share of the field in each legend class (they add up to the whole field)
    assert all(o["class_shares"] and abs(sum(o["class_shares"]) - 1) < 0.01 for o in ndvi + ndmi)
    # NDVI (the default layer) gets map + timeline thumbnail images; other indices store statistics only
    assert ndvi[0]["image_url"] and ndvi[0]["contrast_url"] and ndmi[0]["image_url"] is None
    # re-running reuses stored observations instead of recomputing
    r2 = client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-04-01", "end": "2026-08-31", "indices": ["ndvi", "ndmi"]}).json()
    assert client.get(f"/api/v1/jobs/{r2['id']}", headers=a.h).json()["status"] == "succeeded"
    assert len(client.get(f"/api/v1/fields/{fid}/observations?index=ndvi", headers=a.h).json()) == 6
    ins = client.get(f"/api/v1/fields/{fid}/insights", headers=a.h).json()
    assert ins["observations"] == 6 and ins["trend_ndvi_per_10d"] is not None
    jobs = client.get("/api/v1/jobs", headers=a.h).json()
    assert {j["kind"] for j in jobs} == {"timeseries"} and len(jobs) == 2


def test_timeseries_job_skips_bad_scenes(client, make_account, owner, fake_sentinel, monkeypatch):
    a = make_account()
    _pro(client, a, owner)
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "TS2", "geometry": FIELD}).json()["id"]
    calls = {"n": 0}

    def flaky(scene, g, names):
        calls["n"] += 1
        if calls["n"] % 2 == 0:
            raise UpstreamError("COG read timeout")
        return fake_read_bands(scene, g, names)

    monkeypatch.setattr(indices, "read_bands", flaky)
    r = client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-04-01", "end": "2026-08-31"}).json()
    job = client.get(f"/api/v1/jobs/{r['id']}", headers=a.h).json()
    assert job["status"] == "succeeded" and job["result"]["skipped"] == 3 and job["result"]["processed"] == 3


def test_timeseries_job_failure_refunds_credits(client, make_account, owner, monkeypatch):
    a = make_account()
    _pro(client, a, owner)
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "TS3", "geometry": FIELD}).json()["id"]

    def down(*args, **kwargs):
        raise UpstreamError("Sentinel-2 catalog unavailable: 503")

    monkeypatch.setattr(sentinel, "search_scenes", down)
    before = _balance(client, a)
    r = client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-04-01", "end": "2026-08-31"}).json()
    job = client.get(f"/api/v1/jobs/{r['id']}", headers=a.h).json()
    assert job["status"] == "failed" and "catalog unavailable" in job["error"] and job["finished_at"]
    assert _balance(client, a) == before
    kinds = [t["kind"] for t in client.get("/api/v1/billing/credits/transactions", headers=a.h).json()[:2]]
    assert kinds == ["refund", "charge"]


def test_timeseries_requires_plan_and_valid_input(client, make_account, fake_sentinel):
    a = make_account()  # free plan: no time series
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "F", "geometry": FIELD}).json()["id"]
    assert client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-04-01", "end": "2026-08-31"}).status_code == 403
    b = make_account()
    assert client.get(f"/api/v1/jobs/{'0' * 8}-0000-0000-0000-{'0' * 12}", headers=b.h).status_code == 404


# ------------------------------------------------------------------ productivity zones


def test_zone_job_builds_zones_then_sampling_and_prescription(client, make_account, owner, fake_sentinel):
    a = make_account()
    _pro(client, a, owner)
    field = client.post("/api/v1/fields", headers=a.h, json={"name": "Z", "geometry": FIELD}).json()
    fid = field["id"]
    before = _balance(client, a)
    r = client.post(f"/api/v1/fields/{fid}/zone-maps", headers=a.h, json={"n_zones": 3, "method": "quantile", "years": 3, "per_year": 2})
    assert r.status_code == 202, r.text
    job = client.get(f"/api/v1/jobs/{r.json()['id']}", headers=a.h).json()
    assert job["status"] == "succeeded", job
    assert _balance(client, a) == before - 5
    zm = client.get(f"/api/v1/zone-maps/{job['result']['zone_map_id']}", headers=a.h).json()
    assert zm["n_zones"] == 3 and [z["zone_class"] for z in zm["zones"]] == [1, 2, 3]
    assert len(zm["scenes"]) == job["result"]["scenes"] >= 6  # 2 per season × ≥3 seasons
    total = sum(z["area_ha"] for z in zm["zones"])
    assert total == pytest.approx(field["area_ha"], rel=0.03)
    means = [z["mean_value"] for z in zm["zones"]]
    assert means == sorted(means)  # zone 1 lowest productivity … zone 3 highest
    # west→east gradient: low zone lies west of high zone
    cx = [np.mean([c[0] for poly in f["geometry"]["coordinates"] for c in poly[0]]) for f in zm["geojson"]["features"]]
    assert cx[0] < cx[-1]
    img = client.get(zm["image_url"], headers=a.h)
    assert img.status_code == 200 and img.content[:4] == b"\x89PNG"
    assert len(client.get(f"/api/v1/fields/{fid}/zone-maps", headers=a.h).json()) == 1

    # where each zone, stable part and season lies, pixel by pixel: the same field the zones cover
    import base64

    g = client.get(zm["grid_url"], headers=a.h).json()
    cls = np.frombuffer(base64.b64decode(g["classes"]), dtype=np.uint8).reshape(g["h"], g["w"])
    assert set(np.unique(cls)) <= {0, 1, 2, 3} and {1, 2, 3} <= set(np.unique(cls))
    assert (cls > 0).sum() * g["pixel_ha"] == pytest.approx(total, rel=0.08)
    parts = np.frombuffer(base64.b64decode(g["parts"]), dtype=np.uint8).reshape(g["h"], g["w"])
    assert ((parts > 0) == (cls > 0)).all() and set(np.unique(parts)) <= {0, 1, 2, 3, 4}
    assert len(g["seasons"]) == zm["stats"]["seasons_used"] and all(s["label"] for s in g["seasons"])
    assert client.get(zm["grid_url"], headers=make_account().h).status_code == 404

    plan = client.post(f"/api/v1/fields/{fid}/sampling-plans", headers=a.h, json={"strategy": "zones", "zone_map_id": zm["id"], "points_per_zone": 2, "buffer_m": 5}).json()
    assert plan["point_count"] >= 6 and {p["zone_class"] for p in plan["points"]} == {1, 2, 3}
    rx = client.post(
        f"/api/v1/fields/{fid}/prescriptions",
        headers=a.h,
        json={"zone_map_id": zm["id"], "name": "Seeding", "kind": "planting", "products": [{"name": "Hybrid", "unit": "seeds/ha", "standard_rate": 75000, "rates": {"1": 65000, "2": 75000, "3": 85000}}]},
    )
    assert rx.status_code == 201
    s = rx.json()["summary"]["products"][0]
    assert s["flat_rate_total"] == pytest.approx(total * 75000, rel=1e-3)


def test_zone_job_failure_refunds_credits(client, make_account, owner, fake_sentinel, monkeypatch):
    a = make_account()
    _pro(client, a, owner)
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Z2", "geometry": FIELD}).json()["id"]

    def cloudy(scene, g, names):
        st = fake_read_bands(scene, g, names)
        st.valid[:] = False  # every scene fully cloud-masked
        return st

    monkeypatch.setattr(indices, "read_bands", cloudy)
    before = _balance(client, a)
    r = client.post(f"/api/v1/fields/{fid}/zone-maps", headers=a.h, json={"n_zones": 3}).json()
    job = client.get(f"/api/v1/jobs/{r['id']}", headers=a.h).json()
    assert job["status"] == "failed" and "No clear scenes" in job["error"]
    assert _balance(client, a) == before
    assert client.get(f"/api/v1/fields/{fid}/zone-maps", headers=a.h).json() == []


def test_zone_job_requires_professional(client, make_account, fake_sentinel):
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Z3", "geometry": FIELD}).json()["id"]
    r = client.post(f"/api/v1/fields/{fid}/zone-maps", headers=a.h, json={"n_zones": 3})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "plan_limit"


# ------------------------------------------------------------------ live (real Sentinel-2, opt-in)


@pytest.mark.skipif(not os.environ.get("AGS_LIVE"), reason="set AGS_LIVE=1 to run against the real Sentinel-2 archive")
def test_live_jobs_against_sentinel(client, make_account, owner):
    a = make_account()
    _pro(client, a, owner)
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Live", "geometry": FIELD}).json()["id"]
    r = client.post(f"/api/v1/fields/{fid}/timeseries", headers=a.h, json={"start": "2026-06-01", "end": "2026-08-31", "max_cloud": 20, "max_scenes": 4}).json()
    job = client.get(f"/api/v1/jobs/{r['id']}", headers=a.h).json()
    assert job["status"] == "succeeded" and job["result"]["processed"] >= 1, job
    r = client.post(f"/api/v1/fields/{fid}/zone-maps", headers=a.h, json={"n_zones": 3, "years": 2, "per_year": 1}).json()
    job = client.get(f"/api/v1/jobs/{r['id']}", headers=a.h).json()
    assert job["status"] == "succeeded", job

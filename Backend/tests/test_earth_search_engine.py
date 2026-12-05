"""Earth Search engine: real windowed COG reads (local Cloud-Optimized GeoTIFFs stand in for the AWS archive), exact
reflectance scaling and cloud masking, any-formula time series as a job, GeoTIFF export in the scene's CRS, disk cache."""

import time

import numpy as np
import pytest
import rasterio
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from shapely.geometry import box

from tests.test_api import FIELD

# a 600 m x 600 m scene corner in UTM 40N (Abu Dhabi), 10 m grid; the field polygon lies inside it
ORIGIN = (250000.0, 2700600.0)


def _cog(path, arr, res):
    h, w = arr.shape
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=1,
        dtype=arr.dtype,
        crs="EPSG:32640",
        transform=from_origin(ORIGIN[0], ORIGIN[1], res, res),
        tiled=True,
        blockxsize=256,
        blockysize=256,
        compress="deflate",
    ) as dst:
        dst.write(arr, 1)


@pytest.fixture
def local_scene(tmp_path):
    """DNs as Earth Search stores them (uint16, scale 1e-4, baseline offset already applied): red 0.05, nir 0.45
    → NDVI exactly 0.8 on clear pixels; the scene classification marks a cloudy strip (class 9) along the top."""
    n10, n20 = 60, 30
    assets = {}
    for key, val in {"blue": 400, "green": 700, "red": 500, "nir": 4500}.items():
        p = tmp_path / f"{key}.tif"
        arr = np.full((n10, n10), val, np.uint16)
        if key == "blue":
            arr[:10, :] = 4000  # the cloud is bright in blue, as real clouds are (sand under 0.20 is not taken for cloud)
        _cog(p, arr, 10)
        assets[key] = {"href": str(p), "scale": 0.0001, "offset": 0}
    for key, val in {"rededge1": 1500, "rededge2": 3000, "rededge3": 3800, "nir08": 4600, "swir16": 2500, "swir22": 1500}.items():
        p = tmp_path / f"{key}.tif"
        _cog(p, np.full((n20, n20), val, np.uint16), 20)
        assets[key] = {"href": str(p), "scale": 0.0001, "offset": 0}
    scl = np.full((n20, n20), 4, np.uint8)
    scl[:5, :] = 9  # cloud (high probability) over the top 100 m
    _cog(tmp_path / "scl.tif", scl, 20)
    assets["scl"] = {"href": str(tmp_path / "scl.tif"), "scale": None, "offset": None}
    return {"id": "S2A_40RBN_20260901_0_L2A", "date": "2026-09-01", "cloud_cover": 8.0, "mgrs_tile": "40RBN", "processing_baseline": "05.11", "boa_offset_applied": True, "assets": assets}


def _field_4326():
    from app.services import geo

    utm = box(ORIGIN[0] + 50, ORIGIN[1] - 550, ORIGIN[0] + 550, ORIGIN[1] - 50)
    return geo.project(utm, "EPSG:32640", "EPSG:4326")


def test_windowed_reads_scale_mask_and_export(local_scene):
    from app.services import indices, spectral

    g = _field_4326()
    st = indices.read_bands(local_scene, g, ["red", "nir", "swir16"])
    assert st.crs.to_epsg() == 32640 and abs(st.transform.a - 10) < 1e-6
    assert np.allclose(st.bands["red"][st.inside], 0.05) and np.allclose(st.bands["nir"][st.inside], 0.45)
    # the cloudy strip is masked; the clear part remains
    assert 0 < st.valid.sum() < st.inside.sum()
    top_rows = (np.arange(st.inside.shape[0])[:, None] * 10 + (ORIGIN[1] - st.transform.f)) < 100
    assert not (st.valid & np.broadcast_to(top_rows, st.valid.shape)).any()

    pt = spectral.series_point(local_scene, g, "(B08 - B04) / (B08 + B04)")
    assert abs(pt["mean"] - 0.8) < 1e-4 and 0.7 < pt["valid_fraction"] < 1.0
    # native grid: a 20 m formula stays on 20 m pixels
    nd = spectral.index(local_scene, g, "(B8A - B05) / (B8A + B05)", resolution="native")
    assert nd["meta"]["grid_m"] == 20 and abs(nd["stats"]["mean"] - (0.46 - 0.15) / (0.46 + 0.15)) < 1e-3

    data, name = spectral.geotiff(local_scene, g, expr="(B08 - B04) / (B08 + B04)")
    with MemoryFile(data) as mem, mem.open() as ds:
        a = ds.read(1)
        assert ds.crs.to_epsg() == 32640 and ds.dtypes[0] == "float32" and ds.count == 1
        assert np.isnan(a).any() and abs(np.nanmean(a) - 0.8) < 1e-4
    assert name.endswith("_10m.tif")
    data, _ = spectral.geotiff(local_scene, g, bands=["B11", "B12"])
    with MemoryFile(data) as mem, mem.open() as ds:
        assert ds.count == 2 and abs(ds.transform.a - 20) < 1e-6 and "B11" in ds.descriptions[0]
        assert abs(np.nanmean(ds.read(1)) - 0.25) < 1e-4


def test_series_job_geotiff_api_and_disk_cache(client, make_account, local_scene, monkeypatch):
    from app.services import billing, indices, sentinel, spectral

    monkeypatch.setattr(billing, "require_feature", lambda *a_, **k: None)  # plan gating is tested elsewhere
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Lab", "geometry": FIELD}).json()["id"]
    g = _field_4326()
    from app.db.session import SessionLocal
    from app.models import Field
    from app.services import geo

    with SessionLocal() as db:  # put the field over the local scene
        f = db.get(Field, fid)
        f.geom = geo.to_db(g)
        db.commit()
    dates = ["2026-07-02", "2026-07-22", "2026-08-11", "2026-09-01"]
    scenes = [{**local_scene, "id": f"S2A_40RBN_{d.replace('-', '')}_0_L2A", "date": d} for d in dates]
    monkeypatch.setattr(sentinel, "search_scenes", lambda *a_, **k: scenes)
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: next(s for s in scenes if s["id"] == sid))

    r = client.post(f"/api/v1/fields/{fid}/spectral/series", headers=a.h, json={"preset": "ndvi", "start": "2026-06-01", "end": "2026-09-30"})
    assert r.status_code == 202, r.text
    job = r.json()
    for _ in range(100):
        job = client.get(f"/api/v1/jobs/{job['id']}", headers=a.h).json()
        if job["status"] in ("succeeded", "failed"):
            break
        time.sleep(0.05)
    assert job["status"] == "succeeded", job
    res = job["result"]
    assert [p["date"] for p in res["points"]] == dates and all(abs(p["mean"] - 0.8) < 1e-3 for p in res["points"])
    assert res["trend"]["per_30_days"] == 0 and job["progress"] == 1.0

    tif = client.post(f"/api/v1/fields/{fid}/spectral/geotiff", headers=a.h, json={"scene_id": scenes[0]["id"], "preset": "ndvi"})
    assert tif.status_code == 200 and tif.headers["content-type"] == "image/tiff" and tif.content[:2] in (b"II", b"MM")
    assert client.post(f"/api/v1/fields/{fid}/spectral/geotiff", headers=a.h, json={"scene_id": scenes[0]["id"]}).status_code == 400

    # disk cache: after the in-memory results are gone (a restart), the result is served without reading pixels again
    body = {"scene_id": scenes[0]["id"], "mode": "index", "preset": "ndvi"}
    first = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json=body).json()
    assert first["meta"]["cached"] is False
    spectral._results.clear()
    indices._BAND_STACK_CACHE.clear()
    monkeypatch.setattr(indices, "read_bands", lambda *a_, **k: (_ for _ in ()).throw(AssertionError("read again")))
    again = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json=body).json()
    assert again["meta"]["cached"] is True and again["stats"] == first["stats"]


def test_each_band_is_downloaded_once_per_field(local_scene, tmp_path):
    """A new index on a date only fetches the bands it does not share with ones already read — even after a restart."""
    import os

    from app.services import indices

    g = _field_4326()
    assert indices.read_bands(local_scene, g, ["red", "nir"]).bands["nir"].mean() > 0.4  # NDVI's bands (+ SCL)
    # a restart: memory caches gone; and the archive's NIR / red / SCL files are now unreachable
    indices._GRID.clear()
    for b in ("nir", "red", "scl"):
        os.rename(local_scene["assets"][b]["href"], local_scene["assets"][b]["href"] + ".gone")
    os.rename(local_scene["assets"]["red"]["href"] + ".gone", local_scene["assets"]["red"]["href"])  # the grid reference
    st = indices.read_bands(local_scene, g, ["rededge1", "nir"])  # NDRE: only rededge1 is new
    assert np.allclose(st.bands["nir"][st.inside], 0.45) and np.allclose(st.bands["rededge1"][st.inside], 0.15)
    assert not st.valid[st.inside].all()  # SCL (from the cache) still masks the cloud strip

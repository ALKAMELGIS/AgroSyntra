"""Sentinel Hub provider: credential sanity check, auth fallback, Process API pixel reads."""
import io
from datetime import date

import httpx
import numpy as np
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import shape

from tests.conftest import FIELD


def _settings(monkeypatch, **kw):
    from app.core import config

    s = config.get_settings()
    for k, v in kw.items():
        monkeypatch.setattr(s, k, v, raising=False)
    return s


def test_instance_id_in_client_slot_does_not_enable_sentinel_hub(monkeypatch):
    s = _settings(monkeypatch, sentinel_hub_client_id="11111111-2222-4333-8444-555555555555",
                  sentinel_hub_client_secret="x" * 34, sentinel_hub_instance_id="11111111-2222-4333-8444-555555555555")
    assert s.sentinel_hub_enabled is False
    s = _settings(monkeypatch, sentinel_hub_client_id="sh-1234", sentinel_hub_client_secret="secret")
    assert s.sentinel_hub_enabled is True


def test_rejected_credentials_fall_back_to_earth_search(monkeypatch):
    from app.services import sentinel, sentinel_hub

    _settings(monkeypatch, sentinel_hub_client_id="bad", sentinel_hub_client_secret="bad", sentinel_hub_instance_id=None)
    monkeypatch.setattr(sentinel_hub, "_token", None)
    calls = []

    def post(url, **kw):
        calls.append(url)
        if url.endswith("/oauth/token"):
            return httpx.Response(401, request=httpx.Request("POST", url))
        return httpx.Response(200, json={"features": []}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    assert sentinel.search_scenes(shape(FIELD), date(2026, 6, 1), date(2026, 6, 30)) == []
    assert any("earth-search" in c for c in calls)


def test_process_api_read_returns_field_clipped_reflectance(monkeypatch):
    from app.services import indices, sentinel_hub

    _settings(monkeypatch, sentinel_hub_client_id="sh-1", sentinel_hub_client_secret="s", sentinel_hub_base_url="https://sh.dataspace.copernicus.eu")
    monkeypatch.setattr(sentinel_hub, "_token", None)
    seen = {}

    def post(url, **kw):
        req = httpx.Request("POST", url)
        if "openid-connect/token" in url:
            return httpx.Response(200, json={"access_token": "t", "expires_in": 3600}, request=req)
        body = kw["json"]
        seen["body"] = body
        w, h = body["output"]["width"], body["output"]["height"]
        n = body["evalscript"].count("s.")
        arr = np.zeros((n, h, w), np.float32)
        arr[0] = 0.06   # first requested band
        arr[1] = 0.40
        arr[-2] = 4     # SCL vegetation
        arr[-1] = 1     # dataMask
        buf = io.BytesIO()
        with rasterio.open(buf, "w", driver="GTiff", width=w, height=h, count=n, dtype="float32", transform=from_origin(0, 0, 10, 10)) as dst:
            dst.write(arr)
        return httpx.Response(200, content=buf.getvalue(), request=req)

    monkeypatch.setattr(httpx, "post", post)
    scene = {"id": "S2B_MSIL2A_20260601T065629_N0511_R063_T36UVU_20260601T090000.SAFE", "date": "2026-06-01",
             "datetime": "2026-06-01T09:00:00Z", "provider": "sentinel-hub", "assets": {}}
    st = indices.read_bands(scene, shape(FIELD), ["red", "nir"])
    assert set(st.bands) == {"red", "nir", "scl"} and st.valid.any() and st.inside.sum() >= st.valid.sum()
    ndvi = indices.compute("ndvi", st.bands)[st.valid]
    assert np.allclose(ndvi, (0.40 - 0.06) / (0.40 + 0.06), atol=1e-5)
    assert seen["body"]["input"]["data"][0]["type"] == "sentinel-2-l2a"
    assert "B04" in seen["body"]["evalscript"] and "B08" in seen["body"]["evalscript"]

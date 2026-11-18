"""Spectral lab (bands, composites, formulas, change) and the Sentinel Hub → Earth Search fallback."""

import base64

import httpx
import numpy as np
import pytest

from tests.test_api import FIELD


def test_formula_parser_is_safe_and_correct():
    from app.core.errors import BadRequest
    from app.services import spectral

    run, used = spectral.parse("(b8 - B04) / (B08 + b4)")
    assert used == ["B08", "B04"]
    v = run({"B08": np.array([0.5], np.float32), "B04": np.array([0.1], np.float32)})
    assert abs(float(v[0]) - 0.4 / 0.6) < 1e-6
    run, used = spectral.parse("sqrt(abs(B8A - B05)) + max(B11, B12) ^ 2")
    assert set(used) == {"B8A", "B05", "B11", "B12"}
    for bad in ("__import__('os').system('x')", "B08.real", "lambda: 1", "B08 if B04 else 1", "B10 + B04", "B08 ** B04", "1 + 2", "", "B08 +"):
        with pytest.raises(BadRequest):
            spectral.parse(bad)


def test_spectral_lab_end_to_end(client, make_account, fake_sentinel):
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Lab", "geometry": FIELD}).json()["id"]
    cat = client.get("/api/v1/spectral/catalogue", headers=a.h).json()
    assert [b["code"] for b in cat["bands"]][:2] == ["B01", "B02"] and len(cat["bands"]) == 12
    assert {p["id"] for p in cat["indices"]} >= {"ndvi", "ndmi", "ndwi", "evi", "savi", "nbr"}
    scenes = client.get(f"/api/v1/fields/{fid}/scenes", headers=a.h).json()
    s1, s2 = scenes[-1]["id"], scenes[0]["id"]
    bal = lambda: client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"]  # noqa: E731
    before = bal()

    comp = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "mode": "composite", "bands": ["B08", "B04", "B03"]})
    assert comp.status_code == 200, comp.text
    c = comp.json()
    assert c["png"].startswith("data:image/png;base64,") and base64.b64decode(c["png"].split(",")[1])[:4] == b"\x89PNG"
    assert len(c["corners"]) == 4 and [b["code"] for b in c["meta"]["bands"]] == ["B08", "B04", "B03"] and c["meta"]["crs"].startswith("EPSG:326")

    idx = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "mode": "index", "preset": "ndvi"}).json()
    assert idx["range"] == [0.0, 0.9] and 0.2 < idx["stats"]["mean"] < 0.95 and sum(idx["histogram"]) > 0 and idx["meta"]["formula"].startswith("(B08")
    assert bal() == before - 2
    again = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "mode": "index", "preset": "ndvi"}).json()
    assert again["meta"]["cached"] is True and bal() == before - 2  # looking again is free

    cmp_ = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "scene_b": s2, "mode": "compare", "preset": "ndvi"}).json()
    ch = cmp_["change"]
    assert ch["mean_a"] is not None and abs((ch["mean_b"] - ch["mean_a"]) - cmp_["stats"]["mean"]) < 0.01
    assert abs(ch["rose_pct"] + ch["fell_pct"] + ch["steady_pct"] - 100) < 0.2 and cmp_["meta"]["scene_b"]["scene_id"] == s2

    # custom formulas need the advanced-indices feature (not on the free plan), and bad ones never reach the pixels
    r = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "mode": "index", "expression": "B08 / B04"})
    assert r.status_code in (402, 403)
    r = client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "mode": "index", "expression": "open('x')"})
    assert r.status_code == 400
    assert client.post(f"/api/v1/fields/{fid}/spectral", headers=a.h, json={"scene_id": s1, "mode": "composite", "bands": ["B08"]}).status_code == 400
    other = make_account()
    assert client.post(f"/api/v1/fields/{fid}/spectral", headers=other.h, json={"scene_id": s1, "mode": "composite", "bands": ["B04", "B03", "B02"]}).status_code == 404


def test_sentinel_hub_failure_falls_back_to_earth_search(monkeypatch):
    from app.core.errors import UpstreamError
    from app.services import imagery_config, sentinel, sentinel_hub

    monkeypatch.setattr(imagery_config, "sentinel_hub_first", lambda: True)

    def broken(*a, **k):
        raise UpstreamError("quota exceeded")

    monkeypatch.setattr(sentinel_hub, "search_scenes", broken)
    monkeypatch.setattr(sentinel_hub, "get_scene", broken)
    monkeypatch.setattr(sentinel, "earth_search_scenes", lambda *a, **k: [{"id": "S2B_40RCN_20260802_0_L2A", "date": "2026-08-02"}])
    from datetime import date

    assert sentinel.search_scenes(None, date(2026, 8, 1), date(2026, 8, 3))[0]["id"] == "S2B_40RCN_20260802_0_L2A"
    assert any("quota exceeded" in e["detail"] for e in imagery_config.recent_events())

    # a Sentinel Hub product name resolves to the same acquisition on Earth Search
    item = {
        "id": "S2B_40RCN_20260802_0_L2A",
        "properties": {"datetime": "2026-08-02T06:50:00Z", "eo:cloud_cover": 3, "grid:code": "MGRS-40RCN"},
        "assets": {"red": {"href": "https://x/B04.tif", "raster:bands": [{"scale": 0.0001, "offset": -0.1}]}},
    }
    seen = []

    def fake_get(url, **k):
        seen.append(url)
        ok = url.endswith("/S2B_40RCN_20260802_0_L2A")
        return httpx.Response(200 if ok else 404, json=item if ok else {}, request=httpx.Request("GET", url))

    monkeypatch.setattr(sentinel.httpx, "get", fake_get)
    sc = sentinel.get_scene("S2B_MSIL2A_20260802T063619_N0511_R120_T40RCN_20260802T091458")
    assert sc["id"] == "S2B_40RCN_20260802_0_L2A" and sc["assets"]["red"]["href"].endswith("B04.tif")


def test_admin_imagery_settings(client, make_account, owner, monkeypatch):
    from app.services import sentinel

    a = make_account()
    assert client.get("/api/v1/admin/imagery", headers=a.h).status_code == 403
    cfg = client.get("/api/v1/admin/imagery", headers=owner.h).json()
    assert cfg["provider"] == "auto" and cfg["defaults"]["stac_url"].startswith("https://")
    assert client.put("/api/v1/admin/imagery", headers=owner.h, json={"provider": "magic"}).status_code == 400
    assert client.put("/api/v1/admin/imagery", headers=owner.h, json={"provider": "auto", "stac_url": "http://plain"}).status_code == 400
    r = client.put("/api/v1/admin/imagery", headers=owner.h, json={"provider": "earth_search", "stac_url": "https://earth-search.aws.element84.com/v1/"}).json()
    assert r["provider"] == "earth_search" and r["stac_url"] == "https://earth-search.aws.element84.com/v1"
    monkeypatch.setattr(sentinel, "earth_search_scenes", lambda *a, **k: [{"id": "x", "date": "2026-10-30"}])
    t = client.post("/api/v1/admin/imagery/test", headers=owner.h).json()
    assert t["earth_search"]["ok"] and t["earth_search"]["latest"] == "2026-10-30"
    client.put("/api/v1/admin/imagery", headers=owner.h, json={"provider": "auto"})

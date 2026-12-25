"""5 m super-resolution (CESBIO CARN, onnxruntime on the CPU): radiometry kept, field cut out, stored and charged once."""

import numpy as np
import pytest

from app.services import indices, superres

pytestmark = pytest.mark.skipif(not superres.available(), reason="onnxruntime or the model file is missing")


def test_upscale_doubles_the_grid_and_keeps_the_reflectance():
    rng = np.random.default_rng(1)
    base = np.linspace(800, 3200, 10, dtype=np.float32)[:, None, None]
    x = base + rng.normal(0, 40, (10, 70, 90)).astype(np.float32)  # odd sizes: tiles at the edge are partial
    y = superres.upscale(x, 5.0)
    assert y.shape == (10, 140, 180)
    # radiometric consistency: each band's mean stays within 3 % of its 10 m mean, and nothing is left unfilled
    assert np.allclose(y.reshape(10, -1).mean(1), x.reshape(10, -1).mean(1), rtol=0.03)
    assert np.isfinite(y).all() and (y > 0).all()
    # 2.5 m: blue, green, red, NIR ×4
    y4 = superres.upscale(x[:4], 2.5)
    assert y4.shape == (4, 280, 360)
    # the WorldStrat model alone reads blue / red a few % low; keep_radiometry puts every 10 m pixel back to its value
    fixed = superres.keep_radiometry(y4, x[:4], 4)
    back = fixed.reshape(4, 70, 4, 90, 4).mean(axis=(2, 4))
    assert np.allclose(fixed.reshape(4, -1).mean(1), x[:4].reshape(4, -1).mean(1), rtol=0.005)
    assert np.abs(back - x[:4]).mean() / x[:4].mean() < 0.02  # white noise is the worst case


def test_layers_needing_red_edge_or_swir_use_the_5m_model():
    assert superres.model_for(["nir", "red"], 2.5) == 2.5
    assert superres.model_for(["nir", "rededge1"], 2.5) == 5.0
    assert superres.model_for(["nir", "red"], 5.0) == 5.0


def _all_bands(fake):
    def read(scene, geom4326, names):
        st = fake(scene, geom4326, ["red", "nir", "green", "swir16", "blue", "nir08", "swir22", "rededge1"])
        b = dict(st.bands)
        b["rededge2"] = (b["rededge1"] * 1.2).astype(np.float32)
        b["rededge3"] = (b["rededge1"] * 1.35).astype(np.float32)
        return indices.BandStack({k: b[k] for k in [*names, "scl"]}, st.inside, st.valid, st.transform, st.crs, st.geom_proj)

    return read


def test_field_at_5m_is_charged_once_and_served(client, make_account, fake_sentinel, monkeypatch):
    from tests.conftest import fake_read_bands

    monkeypatch.setattr(indices, "read_bands", _all_bands(fake_read_bands))
    a = make_account()
    field = {"type": "Polygon", "coordinates": [[[36.0, 50.0], [36.012, 50.0], [36.012, 50.008], [36.0, 50.008], [36.0, 50.0]]]}
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "SR", "geometry": field}).json()["id"]
    before = client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"]
    body = {"scene_id": "S2B_36UVU_20260615_0_L2A", "index": "ndvi"}
    r = client.post(f"/api/v1/fields/{fid}/superres", headers=a.h, json=body)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["resolution_m"] == 2.5 and d["enhanced"] is True and not d["cached"]
    # the 10 m field has a west→east NDVI gradient around 0.6: the 5 m mean says the same
    assert 0.35 < d["stats"]["mean"] < 0.85
    assert len(d["corners"]) == 4
    img = client.get(d["image_url"], headers=a.h)
    assert img.status_code == 200 and img.content[:4] == b"\x89PNG"
    assert client.get(d["image_url"] + "&stretch=contrast", headers=a.h).status_code == 200
    after = client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"]
    assert before - after == 2
    again = client.post(f"/api/v1/fields/{fid}/superres", headers=a.h, json=body).json()
    assert again["cached"] is True
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == after
    five = client.post(f"/api/v1/fields/{fid}/superres", headers=a.h, json={**body, "resolution": 5})
    assert five.status_code == 200, five.text
    assert five.json()["resolution_m"] == 5 and five.json()["image_url"].split("&g=")[0].endswith("resolution=5")
    info = client.get("/api/v1/superres/info", headers=a.h).json()
    assert info["available"] is True and info["credits"] == 2 and info["model"]["licence"] == "Apache-2.0"

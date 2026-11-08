"""OpenLandMap: files resolved from the official STAC catalogue (newest version wins) or the naming convention, values
scaled to real units (pH ×10, organic carbon ×5 g/kg, bulk density ×10 kg/m³), per-field statistics, classes labelled,
map tiles, the field profile API (kept on failure), map layers, and the assistant using it. Synthetic COGs stand in for
the real files (same names, scales and nodata)."""
import json

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from app.services import openlandmap as olm
from tests.conftest import FIELD

B = "/api/v1"
LON0, LAT0 = 31.99, 48.51  # covers the test FIELD (32.000–32.0068, 48.500–48.5027)


def _tif(path, value, dtype="uint8", nodata=255, step=0.002, n=20, fn=None):
    a = np.full((n, n), value, dtype=dtype) if fn is None else fn(n).astype(dtype)
    with rasterio.open(path, "w", driver="GTiff", width=n, height=n, count=1, dtype=dtype, crs="EPSG:4326",
                       transform=from_origin(LON0, LAT0, step, step), nodata=nodata, tiled=True, blockxsize=16, blockysize=16) as d:
        d.write(a, 1)


@pytest.fixture()
def olm_files(tmp_path, monkeypatch):
    arco, stac = tmp_path / "arco", tmp_path / "stac"
    arco.mkdir()
    stac.mkdir()
    for dp in olm.SOIL_DEPTHS:
        _tif(arco / f"ph.h2o_usda.4c1a2a_m_250m_{dp}_19500101_20171231_go_epsg.4326_v0.2.tif", 84)  # pH 8.4
        _tif(arco / f"organic.carbon_usda.6a1c_m_250m_{dp}_19500101_20171231_go_epsg.4326_v0.2.tif", 2)  # 10 g/kg
        _tif(arco / f"bulkdens.fineearth_usda.4a1h_m_250m_{dp}_19500101_20171231_go_epsg.4326_v0.2.tif", 150, dtype="uint16", nodata=0)
        _tif(arco / f"texture.class_usda.tt_m_250m_{dp}_19500101_20171231_go_epsg.4326_v0.2.tif", 12)  # sand
    for dp in ("b0cm", "b10cm", "b60cm", "b100cm"):
        # sand: two halves (west 80 %, east 90 %) → the field mean is between
        _tif(arco / f"sand.wfraction_usda.3a1a1a_m_250m_{dp}_19500101_20171231_go_epsg.4326_v0.2.tif", 0,
             fn=lambda n: np.where(np.arange(n)[None, :] < 7, 80, 90) * np.ones((n, 1)))
    for dp in ("b0cm", "b30cm", "b60cm", "b100cm", "b200cm"):
        _tif(arco / f"watercontent.33kPa_usda.4b1c_m_250m_{dp}_19500101_20171231_go_epsg.4326_v0.1.tif", 14)
    for y in (2000, 2022):
        _tif(arco / f"lc_glc.fcs30d_c_30m_s_{y}0101_{y}1231_go_epsg.4326_v20231026.tif", 200 if y == 2000 else 20)  # bare → irrigated
    _tif(arco / "dtm.bareearth_ensemble_p10_30m_s_20180101_20181231_go_epsg.4326_v20230211.tif", 120, dtype="int16", nodata=-32768)
    for m in olm.MONTHS:
        _tif(arco / f"precipitation_sm2rain.{m}_m_1km_s_20070101_20181231_go_epsg.4326_v0.2.tif", 10 if m in ("jan", "feb") else 0, nodata=255)
    # the catalogue lists a newer pH release: it must win over the documented v0.2 name
    newer = arco / "ph.h2o_usda.4c1a2a_m_250m_b0cm_19500101_20171231_go_epsg.4326_v0.3.tif"
    _tif(newer, 70)  # pH 7.0
    (stac / "ph.h2o_usda.4c1a2a").mkdir()
    (stac / "ph.h2o_usda.4c1a2a" / "it1").mkdir()
    (stac / "ph.h2o_usda.4c1a2a" / "collection.json").write_text(json.dumps({"id": "ph", "links": [{"rel": "item", "href": "./it1/it1.json"}]}))
    (stac / "ph.h2o_usda.4c1a2a" / "it1" / "it1.json").write_text(json.dumps({"assets": {
        "b0": {"href": str(newer)}, "b10": {"href": str(arco / "ph.h2o_usda.4c1a2a_m_250m_b10cm_19500101_20171231_go_epsg.4326_v0.2.tif")},
        "qml": {"href": "x.qml"}}}))
    (arco / "glc_fcs30d.qml").write_text('<qgis><item value="20" label="Irrigated cropland (QML)" color="#aaf0f0"/></qgis>')
    monkeypatch.setattr(olm, "ARCO_BASE", str(arco))
    monkeypatch.setattr(olm, "STAC_BASE", str(stac))
    olm._mem.clear()
    monkeypatch.setattr(olm, "_CACHE_DIR", tmp_path / "cache")
    (tmp_path / "cache").mkdir()
    olm._TILES.clear()
    return arco


def test_resolve_profile_point_tile(olm_files):
    from shapely.geometry import shape
    assert olm.resolve("ph", "b0cm").endswith("_v0.3.tif")  # newest version from the catalogue
    assert olm.resolve("ph", "b30cm").endswith("_b30cm_19500101_20171231_go_epsg.4326_v0.2.tif")  # documented name
    assert olm.resolve("landcover", year=2010).endswith("lc_glc.fcs30d_c_30m_s_20100101_20101231_go_epsg.4326_v20231026.tif")
    p = olm.profile(shape(FIELD), lc_years=[2000, 2022])
    assert p["ok"]
    top = p["soil"]["b0cm"]
    assert top["ph"]["mean"] == 7.0 and p["soil"]["b30cm"]["ph"]["mean"] == 8.4  # ×10 scale, newer release for 0 cm
    assert top["soc"]["mean"] == 10.0 and top["bulkdens"]["mean"] == 1500.0 and top["water33"]["mean"] == 14.0
    assert 80 < top["sand"]["mean"] < 90 and top["sand"]["min"] == 80 and top["sand"]["max"] == 90
    assert p["texture"]["b0cm"]["label"] == "Sand"
    assert [(x["year"], x["value"]) for x in p["landcover"]] == [(2000, 200), (2022, 20)]
    assert p["landcover"][-1]["label"] == "Irrigated cropland (QML)"  # official QML label wins
    assert p["elevation"]["mean"] == 120.0 and p["rainfall_annual_mm"] == 20
    s = olm.summary(p)
    assert s["ph"] == 7.0 and s["texture"] == "Sand" and s["land_cover"] == "Irrigated cropland (QML)"
    pt = olm.point(48.501, 32.003)
    assert pt["values"]["ph"]["value"] == 7.0 and pt["values"]["texture"]["label"] == "Sand"
    png = olm.tile("ph", 12, 2412, 1415)
    assert png[:4] == b"\x89PNG" and png != olm.EMPTY_PNG
    assert olm.tile("ph", 12, 0, 0) == olm.EMPTY_PNG  # outside the data


def test_profile_without_data_is_an_error(tmp_path, monkeypatch):
    from shapely.geometry import shape
    monkeypatch.setattr(olm, "ARCO_BASE", str(tmp_path / "nothing"))
    monkeypatch.setattr(olm, "STAC_BASE", str(tmp_path / "nothing"))
    monkeypatch.setattr(olm, "_CACHE_DIR", tmp_path)
    olm._mem.clear()
    p = olm.profile(shape(FIELD), lc_years=[2022])
    assert not p["ok"] and p["errors"]


def test_api_profile_layers_and_assistant(client, make_account, olm_files, monkeypatch):
    from app.services import weather
    from tests.test_whatsapp import _forecast
    monkeypatch.setattr(weather, "forecast", _forecast)
    a, other = make_account(), make_account()
    fid = client.post(f"{B}/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD}).json()["id"]
    assert client.get(f"{B}/fields/{fid}/openlandmap", headers=a.h).json()["profile"] is None
    r = client.post(f"{B}/fields/{fid}/openlandmap/refresh", headers=a.h)
    assert r.status_code == 200, r.text
    prof = r.json()["profile"]
    assert prof["status"] == "ok" and prof["soil"]["b0cm"]["ph"]["mean"] == 7.0 and prof["fetched_at"]
    assert client.get(f"{B}/fields/{fid}/openlandmap", headers=a.h).json()["profile"]["texture"]["b0cm"]["label"] == "Sand"
    assert client.get(f"{B}/fields/{fid}/openlandmap", headers=other.h).status_code == 404
    # a failed refresh keeps the last good profile
    monkeypatch.setattr(olm, "ARCO_BASE", "/nonexistent")
    monkeypatch.setattr(olm, "STAC_BASE", "/nonexistent")
    olm._mem.clear()
    assert client.post(f"{B}/fields/{fid}/openlandmap/refresh", headers=a.h).status_code == 400
    kept = client.get(f"{B}/fields/{fid}/openlandmap", headers=a.h).json()["profile"]
    assert kept["status"] == "ok" and kept["soil"]["b0cm"]["ph"]["mean"] == 7.0 and kept["error"]
    monkeypatch.setattr(olm, "ARCO_BASE", str(olm_files))
    monkeypatch.setattr(olm, "STAC_BASE", str(olm_files.parent / "stac"))
    olm._mem.clear()
    # catalogue and map layers
    cat = client.get(f"{B}/openlandmap/layers", headers=a.h).json()
    assert {x["key"] for x in cat["layers"]} >= {"ph", "soc", "sand", "texture", "landcover", "elevation"}
    assert "OpenLandMap" in cat["attribution"]
    ly = client.post(f"{B}/gis/layers/openlandmap", headers=a.h, json={"layer": "ph", "depth": "b30cm"})
    assert ly.status_code == 201, ly.text
    lj = ly.json()
    assert lj["kind"] == "raster" and lj["source_type"] == "openlandmap" and "30 cm" in lj["name"] and lj["meta"]["legend"]["kind"] == "continuous"
    t = client.get(lj["tiles"].replace("{z}", "12").replace("{x}", "2412").replace("{y}", "1415"), headers=a.h)
    assert t.status_code == 200 and t.headers["content-type"] == "image/png" and t.content[:4] == b"\x89PNG"
    assert client.post(f"{B}/gis/layers/openlandmap", headers=a.h, json={"layer": "nope"}).status_code == 400
    lc = client.post(f"{B}/gis/layers/openlandmap", headers=a.h, json={"layer": "landcover", "year": 2000}).json()
    assert "2000" in lc["name"] and lc["meta"]["legend"]["kind"] == "class"
    pt = client.get(f"{B}/openlandmap/point?lat=48.501&lon=32.003", headers=a.h).json()
    assert pt["values"]["ph"]["value"] == 7.0
    # the assistant answers soil questions from OpenLandMap when there are no lab samples
    ans = client.post(f"{B}/assistant/chat", headers=a.h, json={"message": "What is my soil like?"}).json()
    assert "OpenLandMap" in ans["answer"] and "7.0" in ans["answer"] and "Pivot A" in ans["answer"]

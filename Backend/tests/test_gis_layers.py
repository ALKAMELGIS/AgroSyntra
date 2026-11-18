"""GIS data layers: files and services in, styled / filtered / edited, exported with their ids and attributes."""

import io
import json
import zipfile

import pytest

from tests.conftest import needs_db

BASE = "/api/v1"

KML = b"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Farm assets</name>
<Folder><name>Wells</name>
 <Placemark id="W-1"><name>Well 1</name><ExtendedData><Data name="depth_m"><value>120</value></Data><Data name="status"><value>active</value></Data></ExtendedData>
  <Point><coordinates>55.70,24.25,0</coordinates></Point></Placemark>
 <Placemark id="W-2"><name>Well 2</name><ExtendedData><Data name="depth_m"><value>95.5</value></Data><Data name="status"><value>dry</value></Data></ExtendedData>
  <Point><coordinates>55.71,24.26,0</coordinates></Point></Placemark>
</Folder>
<Folder><name>Blocks</name>
 <Placemark id="B-7"><name>Block 7</name><ExtendedData><SchemaData><SimpleData name="crop">Alfalfa</SimpleData></SchemaData></ExtendedData>
  <Polygon><outerBoundaryIs><LinearRing><coordinates>55.70,24.25 55.72,24.25 55.72,24.27 55.70,24.27 55.70,24.25</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Folder></Document></kml>"""


def _post_file(client, h, name, data, path="/gis/layers/file", **form):
    return client.post(f"{BASE}{path}", headers=h, files={"file": (name, data)}, data={k: (json.dumps(v) if not isinstance(v, str) else v) for k, v in form.items()})


@needs_db
def test_kml_layers_keep_ids_attributes_and_round_trip(client, make_account):
    a = make_account()
    ins = _post_file(client, a.h, "assets.kml", KML, path="/gis/inspect/file").json()
    assert ins["source_type"] == "kml" and [x["name"] for x in ins["layers"]] == ["Wells", "Blocks"]
    wells = ins["layers"][0]
    assert {f["name"]: f["type"] for f in wells["fields"]} == {"name": "string", "depth_m": "double", "status": "string"}
    assert wells["geometry_type"] == "Point" and wells["count"] == 2 and wells["sample"][0]["status"] == "active"

    made = _post_file(client, a.h, "assets.kml", KML).json()
    assert [m["name"] for m in made] == ["Wells", "Blocks"] and made[1]["geometry_type"] == "Polygon"
    lid = made[0]["id"]
    fc = client.get(f"{BASE}/gis/layers/{lid}/features.geojson", headers=a.h).json()
    assert [f["properties"]["_sid"] for f in fc["features"]] == ["W-1", "W-2"]  # the placemarks' own ids

    # filter: the map and the table show only matching features
    assert client.patch(f"{BASE}/gis/layers/{lid}", headers=a.h, json={"filter": {"rules": [{"field": "depth_m", "op": ">", "value": 100}]}}).status_code == 200
    assert len(client.get(f"{BASE}/gis/layers/{lid}/features.geojson", headers=a.h).json()["features"]) == 1
    t = client.get(f"{BASE}/gis/layers/{lid}/table", headers=a.h).json()
    assert t["total"] == 1 and t["rows"][0]["props"]["name"] == "Well 1"
    assert client.get(f"{BASE}/gis/layers/{lid}/table?filtered=false&q=dry", headers=a.h).json()["total"] == 1

    # edit an attribute (typed), then export KML: id, name and attributes survive
    row = client.get(f"{BASE}/gis/layers/{lid}/table?filtered=false&sort=depth_m", headers=a.h).json()["rows"][0]
    assert row["props"]["depth_m"] == 95.5
    bad = client.patch(f"{BASE}/gis/features/{row['id']}", headers=a.h, json={"props": {"depth_m": "deep"}})
    assert bad.status_code == 400
    ok = client.patch(f"{BASE}/gis/features/{row['id']}", headers=a.h, json={"props": {"depth_m": "101", "status": "repaired"}}).json()
    assert ok["props"]["depth_m"] == 101.0 and ok["source_id"] == "W-2"
    kml = client.get(f"{BASE}/gis/layers/{lid}/export?format=kml&filtered=false", headers=a.h)
    assert kml.status_code == 200 and b'id="W-2"' in kml.content and b"repaired" in kml.content
    back = _post_file(client, a.h, "again.kml", kml.content, path="/gis/inspect/file").json()["layers"][0]
    assert back["count"] == 2 and {f["name"] for f in back["fields"]} >= {"depth_m", "status"}


@needs_db
def test_style_order_duplicate_delete_and_field_settings(client, make_account):
    a = make_account()
    made = _post_file(client, a.h, "assets.kml", KML).json()
    wells, blocks = made[0]["id"], made[1]["id"]
    assert [x["id"] for x in client.get(f"{BASE}/gis/layers", headers=a.h).json()] == [blocks, wells]  # newest on top
    s = client.patch(f"{BASE}/gis/layers/{wells}", headers=a.h, json={"name": "Water wells", "visible": False, "style": {"color": "#F04438", "symbol": "triangle", "opacity": 0.6}}).json()
    assert s["name"] == "Water wells" and s["visible"] is False and s["style"]["symbol"] == "triangle" and s["style"]["size"] == 9
    sch = client.patch(f"{BASE}/gis/layers/{wells}", headers=a.h, json={"schema": [{"name": "status", "alias": "State", "autofill": True}]}).json()["schema"]
    assert next(f for f in sch if f["name"] == "status") == {"name": "status", "type": "string", "alias": "State", "autofill": True}
    order = client.post(f"{BASE}/gis/layers/order", headers=a.h, json={"ids": [wells, blocks]}).json()
    assert [x["id"] for x in order] == [wells, blocks]
    cp = client.post(f"{BASE}/gis/layers/{wells}/duplicate", headers=a.h).json()
    assert cp["name"] == "Water wells (copy)" and cp["feature_count"] == 2 and cp["style"]["color"] == "#F04438"
    assert client.get(f"{BASE}/gis/layers", headers=a.h).json()[0]["id"] == cp["id"]
    assert client.delete(f"{BASE}/gis/layers/{cp['id']}", headers=a.h).status_code == 204
    assert client.get(f"{BASE}/gis/layers/{cp['id']}/table", headers=a.h).status_code == 404
    assert len(client.get(f"{BASE}/gis/layers/{wells}/features.geojson", headers=a.h).json()["features"]) == 2  # the original is intact
    other = make_account()
    assert client.get(f"{BASE}/gis/layers/{wells}/table", headers=other.h).status_code == 404  # tenants are separate


@needs_db
def test_excel_points_and_attribute_tables(client, make_account):
    from openpyxl import Workbook

    a = make_account()
    wb = Workbook()
    ws = wb.active
    ws.title = "Samples"
    ws.append(["ID", "Longitude", "Latitude", "pH"])
    ws.append([11, 55.70, 24.25, 7.9])
    ws.append([12, 55.71, 24.26, 8.1])
    ws2 = wb.create_sheet("Owners")
    ws2.append(["ID", "Owner"])
    ws2.append([11, "Ali"])
    buf = io.BytesIO()
    wb.save(buf)
    ins = _post_file(client, a.h, "lab.xlsx", buf.getvalue(), path="/gis/inspect/file").json()
    samples, owners = ins["layers"]
    assert samples["geometry_type"] == "Point" and samples["columns"]["lon"] == "Longitude" and samples["id_field"] == "ID"
    assert owners["is_table"] is True and owners["geometry_type"] == ""
    made = _post_file(client, a.h, "lab.xlsx", buf.getvalue()).json()
    assert [m["kind"] for m in made] == ["vector", "table"] and made[1]["visible"] is False
    fc = client.get(f"{BASE}/gis/layers/{made[0]['id']}/features.geojson", headers=a.h).json()
    assert fc["features"][0]["geometry"]["coordinates"] == [55.7, 24.25] and fc["features"][0]["properties"]["_sid"] == "11"
    x = client.get(f"{BASE}/gis/layers/{made[0]['id']}/export?format=xlsx", headers=a.h)
    assert x.status_code == 200 and x.content[:2] == b"PK"
    csv_ = _post_file(client, a.h, "lab.csv", b"code;value\nA;1\nB;2\n").json()[0]
    assert csv_["kind"] == "table" and csv_["feature_count"] == 2 and {f["type"] for f in csv_["schema"]} == {"string", "integer"}


@needs_db
def test_shapefile_and_geodatabase(client, make_account):
    pyogrio = pytest.importorskip("pyogrio")
    import tempfile
    from pathlib import Path

    import numpy as np
    from shapely import to_wkb
    from shapely.geometry import box

    a = make_account()
    made = _post_file(client, a.h, "assets.kml", KML).json()
    shp = client.get(f"{BASE}/gis/layers/{made[1]['id']}/export?format=shp", headers=a.h)
    assert shp.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(shp.content)).namelist()
    assert {n.rsplit(".", 1)[1] for n in names} >= {"shp", "shx", "dbf", "prj"}
    again = _post_file(client, a.h, "blocks.zip", shp.content).json()[0]
    assert again["geometry_type"] == "Polygon" and again["feature_count"] == 1
    gpkg = client.get(f"{BASE}/gis/layers/{made[0]['id']}/export?format=gpkg", headers=a.h)
    assert gpkg.status_code == 200 and gpkg.content[:15] == b"SQLite format 3"

    with tempfile.TemporaryDirectory() as d:  # a File Geodatabase with a feature class and a table, zipped
        gdb = Path(d) / "farm.gdb"
        geoms = np.array([to_wkb(box(55.7, 24.25, 55.71, 24.26)), to_wkb(box(55.72, 24.25, 55.73, 24.26))], dtype=object)
        pyogrio.raw.write(
            str(gdb),
            geometry=geoms,
            field_data=[np.array(["North", "South"], dtype=object), np.array([3, 4], dtype=np.int32)],
            fields=["block", "rows"],
            crs="EPSG:4326",
            driver="OpenFileGDB",
            geometry_type="Polygon",
            layer="blocks",
        )
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for p in gdb.rglob("*"):
                z.write(p, p.relative_to(Path(d)).as_posix())
    ins = _post_file(client, a.h, "farm.zip", buf.getvalue(), path="/gis/inspect/file").json()
    assert ins["source_type"] == "gdb"
    ly = ins["layers"][0]
    assert ly["name"] == "blocks" and ly["count"] == 2 and {"block": "string", "rows": "integer"}.items() <= {f["name"]: f["type"] for f in ly["fields"]}.items()
    assert _post_file(client, a.h, "farm.zip", buf.getvalue()).status_code == 201


@needs_db
def test_arcgis_feature_service_and_refresh_keeps_ids(client, make_account, monkeypatch):
    from app.services import gis_sources as src

    a = make_account()
    state = {"rows": [(1, "North", 3), (2, "South", 4)]}
    svc = "https://services.example.com/arcgis/rest/services/Farm/FeatureServer"

    def fake_get(url, params=None, as_json=True):
        if url == svc:
            return {"layers": [{"id": 0, "name": "Blocks", "geometryType": "esriGeometryPolygon"}], "tables": []}
        if url == f"{svc}/0":
            return {
                "id": 0,
                "name": "Blocks",
                "type": "Feature Layer",
                "geometryType": "esriGeometryPolygon",
                "objectIdField": "OBJECTID",
                "maxRecordCount": 1000,
                "fields": [{"name": "OBJECTID", "type": "esriFieldTypeOID"}, {"name": "block", "type": "esriFieldTypeString", "alias": "Block name"}, {"name": "rows", "type": "esriFieldTypeInteger"}],
            }
        if url == f"{svc}/0/query":
            return {
                "features": [
                    {"attributes": {"OBJECTID": i, "block": b, "rows": r}, "geometry": {"rings": [[[55.7, 24.25], [55.7, 24.26], [55.71, 24.26], [55.71, 24.25], [55.7, 24.25]]]}} for i, b, r in state["rows"]
                ]
            }
        raise AssertionError(url)

    monkeypatch.setattr(src, "_get", fake_get)
    monkeypatch.setattr(src, "check_url", lambda url, allow: url)
    ins = client.post(f"{BASE}/gis/inspect/url", headers=a.h, json={"url": svc}).json()
    assert ins["source_type"] == "arcgis" and ins["layers"][0]["name"] == "Blocks"
    ly = client.post(f"{BASE}/gis/layers/url", headers=a.h, json={"url": svc, "layer_ids": ["0"]}).json()[0]
    assert ly["geometry_type"] == "Polygon" and ly["feature_count"] == 2 and ly["refreshable"] and ly["id_field"] == "OBJECTID"
    assert next(f for f in ly["schema"] if f["name"] == "block")["alias"] == "Block name"
    rows = {r["source_id"]: r["id"] for r in client.get(f"{BASE}/gis/layers/{ly['id']}/table", headers=a.h).json()["rows"]}
    state["rows"] = [(1, "North", 5), (3, "East", 2)]  # 1 changed, 2 removed, 3 new
    r = client.post(f"{BASE}/gis/layers/{ly['id']}/refresh", headers=a.h).json()
    assert (r["added"], r["updated"], r["removed"]) == (1, 1, 1)
    after = {x["source_id"]: x for x in client.get(f"{BASE}/gis/layers/{ly['id']}/table", headers=a.h).json()["rows"]}
    assert after["1"]["id"] == rows["1"] and after["1"]["props"]["rows"] == 5  # same feature, new values
    assert set(after) == {"1", "3"}


@needs_db
def test_wms_layer_is_drawn_from_the_service(client, make_account, monkeypatch):
    from xml.etree import ElementTree as ET

    from app.services import gis_sources as src

    a = make_account()
    caps = ET.fromstring(b"""<WMS_Capabilities xmlns="http://www.opengis.net/wms"><Service><Title>Soils</Title></Service>
      <Capability><Layer><Title>root</Title><Layer queryable="1"><Name>soil:texture</Name><Title>Soil texture</Title></Layer></Layer></Capability></WMS_Capabilities>""")
    monkeypatch.setattr(src, "_caps", lambda url, service, version: caps)
    monkeypatch.setattr(src, "check_url", lambda url, allow: url)
    url = "https://maps.example.org/geoserver/wms?service=WMS"
    ins = client.post(f"{BASE}/gis/inspect/url", headers=a.h, json={"url": url}).json()
    assert ins["source_type"] == "wms" and ins["layers"] == [{"id": "soil:texture", "name": "Soil texture", "kind": "raster", "geometry_type": "", "fields": [], "queryable": True}]
    ly = client.post(f"{BASE}/gis/layers/url", headers=a.h, json={"url": url, "layer_ids": ["soil:texture"]}).json()[0]
    assert ly["kind"] == "raster" and ly["tiles"].endswith("/tiles/{z}/{x}/{y}.png") and "template" not in ly["meta"]


def test_kml_reader_and_esri_geometry():
    from app.services import gis_sources as src

    layers = src.read_file("a.kml", KML)["layers"]
    assert [ly["count"] for ly in layers] == [2, 1]
    poly = src._esri_to_geojson({"rings": [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]]]})
    assert poly["type"] == "Polygon" and len(poly["coordinates"]) == 2  # outer ring + its hole
    assert src.detect("https://x.com/arcgis/rest/services/A/MapServer/3") == "arcgis"
    assert src.detect("https://x.com/geoserver/ows?service=WFS&request=GetCapabilities") == "wfs"
    with pytest.raises(src.SourceError):
        src.check_url("ftp://x.com/a", True)


@needs_db
def test_field_boundaries_from_kml(client, make_account):
    a = make_account()
    small = KML.replace(b"55.72,24.25 55.72,24.27 55.70,24.27", b"55.703,24.25 55.703,24.253 55.70,24.253")
    r = client.post(f"{BASE}/fields/import", headers=a.h, files={"file": ("blocks.kml", small)})
    assert r.status_code == 201, r.text
    assert [f["name"] for f in r.json()] == ["Block 7"]  # the polygon placemark; points are not fields

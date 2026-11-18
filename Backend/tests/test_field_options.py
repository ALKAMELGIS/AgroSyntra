"""Field options menu: per-field map style, duplicate, export one / several fields (GeoJSON, Shapefile, KML)."""

from tests.conftest import FIELD, needs_db

pytestmark = needs_db
B = "/api/v1"


def test_style_duplicate_and_exports(client, make_account):
    a = make_account()
    f = client.post(f"{B}/fields", headers=a.h, json={"name": "Pivot 7", "geometry": FIELD}).json()
    assert f["display"] == {}
    r = client.patch(f"{B}/fields/{f['id']}", headers=a.h, json={"display": {"color": "#E11D48", "opacity": 0.5, "outline": "#111111", "width": 3}})
    assert r.status_code == 200 and r.json()["display"] == {"color": "#E11D48", "opacity": 0.5, "outline": "#111111", "width": 3}
    assert client.patch(f"{B}/fields/{f['id']}", headers=a.h, json={"display": {"color": "red"}}).status_code == 422
    assert client.patch(f"{B}/fields/{f['id']}", headers=a.h, json={"display": {}}).json()["display"] == {}  # reset
    d = client.post(f"{B}/fields/{f['id']}/duplicate", headers=a.h).json()
    d2 = client.post(f"{B}/fields/{f['id']}/duplicate", headers=a.h)
    assert d["name"] == "Pivot 7 (copy)" and d["area_ha"] == f["area_ha"] and d2.json()["name"] == "Pivot 7 (copy 2)"
    k = client.get(f"{B}/fields/{f['id']}/export?format=kml", headers=a.h)
    assert k.status_code == 200 and b"<Placemark><name>Pivot 7</name>" in k.content and b"<coordinates>" in k.content
    many = client.get(f"{B}/fields/export?ids={f['id']},{d['id']}&format=kml&name=My farm", headers=a.h)
    assert many.content.count(b"<Placemark>") == 2 and 'filename="My_farm.kml"' in many.headers["content-disposition"]
    gj = client.get(f"{B}/fields/export?ids={f['id']},{d['id']}&format=geojson", headers=a.h).json()
    assert len(gj["features"]) == 2
    shp = client.get(f"{B}/fields/export?ids={f['id']}&format=shp", headers=a.h)
    assert shp.status_code == 200 and shp.content[:2] == b"PK"
    other = make_account(org_name="Other")
    assert client.get(f"{B}/fields/export?ids={f['id']}&format=kml", headers=other.h).status_code == 400  # not theirs
    assert client.post(f"{B}/fields/{f['id']}/duplicate", headers=other.h).status_code == 404

"""Greenhouse registry: a field with a greenhouse profile — registered on a field or drawn from its size, edited,
isolated per organisation, with files kept in storage."""

from pyproj import Geod
from shapely.geometry import shape

from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"
WGS84 = Geod(ellps="WGS84")


def test_register_draw_edit_and_files(client, make_account):
    a, b = make_account(), make_account()
    # drawn from its centre and size: a 60 × 40 m rectangle, the length along 30° east of north
    r = client.post(f"{BASE}/greenhouses", headers=a.h, json={"name": "North block", "code": "GH-07", "gh_type": "plastic", "center": [32.003, 48.501],
                                                                "length_m": 60, "width_m": 40, "bearing": 30, "plants": 4800, "cultivated_m2": 2160,
                                                                "infrastructure": ["drip", "fans"], "production_system": "coco_peat"})
    assert r.status_code == 201, r.text
    g = r.json()
    assert abs(g["area_m2"] - 2400) < 0.5 and g["total_area_m2"] == g["area_m2"]
    assert g["plant_density"] == round(4800 / 2160, 3)
    # the polygon's long side runs at 30°
    geom = shape(client.get(f"{BASE}/fields/{g['field_id']}", headers=a.h).json()["geometry"])
    xs = list((geom.geoms[0] if hasattr(geom, "geoms") else geom).exterior.coords)
    sides = []
    for p, q in zip(xs, xs[1:], strict=False):
        az, _, d = WGS84.inv(p[0], p[1], q[0], q[1])
        sides.append((d, az % 180))
    long_side = max(sides)
    assert abs(long_side[0] - 60) < 0.05 and abs(long_side[1] - 30) < 0.1
    # it is a field: listed with the fields, and in the registry
    assert any(f["id"] == g["field_id"] for f in client.get(f"{BASE}/fields", headers=a.h).json())
    assert [x["code"] for x in client.get(f"{BASE}/greenhouses", headers=a.h).json()] == ["GH-07"]
    # a second one on an existing field; the ID must be unique
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Old pivot", "geometry": FIELD}).json()["id"]
    assert client.post(f"{BASE}/greenhouses", headers=a.h, json={"name": "South", "code": "GH-07", "field_id": fid}).status_code == 409
    r2 = client.post(f"{BASE}/greenhouses", headers=a.h, json={"name": "South", "code": "GH-08", "field_id": fid, "gh_type": "net_house"})
    assert r2.status_code == 201 and r2.json()["name"] == "South"
    assert client.post(f"{BASE}/greenhouses", headers=a.h, json={"name": "Again", "code": "GH-09", "field_id": fid}).status_code == 409
    # edit; a bad value is refused as a whole
    e = client.patch(f"{BASE}/greenhouses/{g['field_id']}", headers=a.h, json={"profile": {"status": "cleaning", "height_m": 5.5}})
    assert e.status_code == 200 and e.json()["status"] == "cleaning" and e.json()["height_m"] == 5.5 and e.json()["plants"] == 4800
    assert client.patch(f"{BASE}/greenhouses/{g['field_id']}", headers=a.h, json={"profile": {"status": "flying"}}).status_code == 422
    # files: stored, listed, served, deleted; another organisation sees nothing
    up = client.post(f"{BASE}/greenhouses/{g['field_id']}/files", headers=a.h, data={"category": "photo", "caption": "Roof after the storm"},
                     files={"file": ("roof.png", b"\x89PNG\r\n\x1a\nfake", "image/png")})
    assert up.status_code == 201, up.text
    att = up.json()
    assert att["category"] == "photo" and att["size"] == 12
    doc = client.post(f"{BASE}/greenhouses/{g['field_id']}/files", headers=a.h, data={"category": "drawing"}, files={"file": ("plan.dwg", b"AC1027", "application/octet-stream")})
    assert doc.status_code == 201 and doc.json()["content_type"] == "application/acad"
    assert client.post(f"{BASE}/greenhouses/{g['field_id']}/files", headers=a.h, files={"file": ("x.exe", b"MZ", "application/x-msdownload")}).status_code == 400
    assert [x["filename"] for x in client.get(f"{BASE}/greenhouses/{g['field_id']}/files", headers=a.h).json()] == ["plan.dwg", "roof.png"]
    got = client.get(att["url"], headers=a.h)
    assert got.status_code == 200 and got.content == b"\x89PNG\r\n\x1a\nfake"
    assert client.get(att["url"], headers=b.h).status_code == 404
    assert client.get(f"{BASE}/greenhouses", headers=b.h).json() == []
    assert client.get(f"{BASE}/greenhouses/{g['field_id']}", headers=b.h).status_code == 404
    assert client.delete(att["url"], headers=a.h).status_code == 204
    assert client.get(f"{BASE}/greenhouses/{g['field_id']}", headers=a.h).json()["files"] == 1
    # deleting the greenhouse keeps the field
    assert client.delete(f"{BASE}/greenhouses/{fid}", headers=a.h).status_code == 204
    assert client.get(f"{BASE}/fields/{fid}", headers=a.h).status_code == 200

"""Field data import: EC survey (dense → gridded), soil-lab samples (sparse → IDW), as-applied; preview, maps, export."""
import io
import zipfile

import numpy as np

from tests.test_api import FIELD


def _field_points(n, seed=1):
    """Points spread over the test field polygon (lon/lat bounds of FIELD)."""
    ring = np.array(FIELD["coordinates"][0])
    lo, hi = ring.min(0), ring.max(0)
    rng = np.random.default_rng(seed)
    pad = (hi - lo) * 0.08
    lon = rng.uniform(lo[0] + pad[0], hi[0] - pad[0], n)
    lat = rng.uniform(lo[1] + pad[1], hi[1] - pad[1], n)
    return lon, lat, lo, hi


def test_ec_soil_and_as_applied(client, make_account):
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Data", "geometry": FIELD}).json()["id"]

    # Veris-style EC export (tab separated): shallow and deep readings rising west→east, plus a logger glitch
    lon, lat, lo, hi = _field_points(6000)
    sh = 10 + 30 * (lon - lo[0]) / (hi[0] - lo[0])
    dp = 2 * sh
    rows = ["Long\tLat\tEC_SH\tEC_DP\tElev"] + [f"{x:.7f}\t{y:.7f}\t{s:.2f}\t{d:.2f}\t100" for x, y, s, d in zip(lon, lat, sh, dp)]
    rows.append(f"{lon[0]:.7f}\t{lat[0]:.7f}\t9999\t9999\t100")
    ec_txt = "\n".join(rows).encode()
    pv = client.post(f"/api/v1/fields/{fid}/layers/preview", headers=a.h, data={"kind": "ec"}, files={"file": ("veris.txt", ec_txt)}).json()
    assert pv["suggested"] == ["EC_SH", "EC_DP"] and pv["method"] == "grid" and pv["inside_pct"] > 90
    assert "Elev" not in [c["name"] for c in pv["columns"]]
    r = client.post(f"/api/v1/fields/{fid}/layers", headers=a.h, data={"kind": "ec", "columns": "EC_SH,EC_DP", "unit": "mS/m"},
                    files={"file": ("veris.txt", ec_txt)})
    assert r.status_code == 201, r.text
    shl, dpl = r.json()
    assert shl["method"] == "grid" and shl["stats"]["outliers_removed"] >= 1 and 15 < shl["stats"]["mean"] < 35
    assert abs(dpl["stats"]["mean"] - 2 * shl["stats"]["mean"]) < 1.0 and shl["stats"]["coverage_pct"] > 90
    assert [c["class"] for c in shl["stats"]["classes"]] == ["low", "medium", "high"]
    assert client.get(shl["image_url"], headers=a.h).content[:4] == b"\x89PNG"
    tif = client.get(f"/api/v1/field-layers/{shl['id']}/export.tif", headers=a.h)
    assert tif.status_code == 200 and tif.content[:2] in (b"II", b"MM")

    # the EC map classified into 3, 5 and 7 vector zones: low → high follows the west → east gradient
    from shapely.geometry import shape as _shape
    from shapely.ops import unary_union as _union

    for n in (3, 5, 7):
        zr = client.post(f"/api/v1/field-layers/{shl['id']}/zones", headers=a.h, json={"n_zones": n, "method": "jenks"})
        assert zr.status_code == 201, zr.text
        zm = zr.json()
        assert zm["source"] == "layer" and zm["n_zones"] == n and zm["params"]["layer_id"] == shl["id"]
        feats = zm["geojson"]["features"]
        assert {ft["properties"]["zone"] for ft in feats} == set(range(1, n + 1))
        means = [z["mean_value"] for z in sorted(zm["zones"], key=lambda z: z["zone_class"])]
        assert means == sorted(means)
        polys = [_shape(ft["geometry"]) for ft in feats]
        total = sum(p.area for p in polys)
        assert abs(_union(polys).area - total) / total < 0.01  # no overlaps
        assert abs(zm["total_area_ha"] - shl["stats"]["area_ha"]) / shl["stats"]["area_ha"] < 0.08  # covers the field
        assert len(zm["stats"]["ranges"]) == n
    shp_zip = client.get(f"/api/v1/zone-maps/{zm['id']}/export?format=shp", headers=a.h)
    assert shp_zip.status_code == 200 and shp_zip.content[:2] == b"PK"
    assert client.post(f"/api/v1/field-layers/{shl['id']}/zones", headers=a.h, json={"n_zones": 4}).status_code == 400

    # soil lab results: 12 samples → interpolated, sample markers kept
    lon, lat, *_ = _field_points(12, seed=3)
    csv = "Sample,Latitude,Longitude,pH,P_Olsen,K\n" + "\n".join(f"S{i},{y:.7f},{x:.7f},{7 + i * 0.05:.2f},{12 + i},{180 + 3 * i}" for i, (x, y) in enumerate(zip(lon, lat)))
    pv = client.post(f"/api/v1/fields/{fid}/layers/preview", headers=a.h, data={"kind": "soil"}, files={"file": ("lab.csv", csv.encode())}).json()
    assert set(pv["suggested"]) == {"pH", "P_Olsen", "K"} and pv["method"] == "idw"
    soil = client.post(f"/api/v1/fields/{fid}/layers", headers=a.h, data={"kind": "soil", "columns": "pH,K"}, files={"file": ("lab.csv", csv.encode())}).json()
    ph = soil[0]
    assert ph["method"] == "idw" and len(ph["samples"]) == 12 and 7.0 <= ph["stats"]["min"] and ph["stats"]["max"] <= 7.56
    assert ph["stats"]["coverage_pct"] == 100

    # as-applied rates from a zipped shapefile
    import shapefile

    lon, lat, *_ = _field_points(3000, seed=5)
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POINT)
    w.field("AppRate", "N", decimal=2)
    for x, y in zip(lon, lat):
        w.point(float(x), float(y))
        w.record(150.0)
    w.close()
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as zf:
        for ext, b in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            zf.writestr(f"applied.{ext}", b.getvalue())
    pv = client.post(f"/api/v1/fields/{fid}/layers/preview", headers=a.h, data={"kind": "as_applied"}, files={"file": ("applied.zip", z.getvalue())}).json()
    assert pv["suggested"] == ["AppRate"]
    aa = client.post(f"/api/v1/fields/{fid}/layers", headers=a.h, data={"kind": "as_applied", "columns": "AppRate", "unit": "kg/ha", "name": "Urea spring"},
                     files={"file": ("applied.zip", z.getvalue())}).json()[0]
    assert aa["name"] == "Urea spring" and abs(aa["stats"]["mean"] - 150) < 0.01

    listed = client.get(f"/api/v1/fields/{fid}/layers", headers=a.h).json()
    assert len(listed) == 5 and len(client.get(f"/api/v1/fields/{fid}/layers?kind=soil", headers=a.h).json()) == 2
    # tenant isolation and errors
    other = make_account()
    assert client.get(f"/api/v1/fields/{fid}/layers", headers=other.h).status_code == 404
    assert client.get(shl["image_url"], headers=other.h).status_code == 404
    bad = client.post(f"/api/v1/fields/{fid}/layers", headers=a.h, data={"kind": "ec", "columns": "Nope"}, files={"file": ("veris.txt", ec_txt)})
    assert bad.status_code == 400
    assert client.post(f"/api/v1/fields/{fid}/layers/preview", headers=a.h, data={"kind": "ec"}, files={"file": ("x.rar", b"x")}).status_code == 400
    assert client.delete(f"/api/v1/field-layers/{aa['id']}", headers=a.h).status_code == 204
    assert len(client.get(f"/api/v1/fields/{fid}/layers", headers=a.h).json()) == 4

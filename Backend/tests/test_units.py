"""Pure unit tests (no database or network)."""
import io
import json
import zipfile

import numpy as np
import pytest
import shapefile
from affine import Affine
from shapely.geometry import MultiPolygon, Polygon, shape

from app.core.errors import BadRequest
from app.core.permissions import Perm, Role, has_perm
from app.core.security import create_access_token, decode_access_token, hash_password, verify_password
from app.services import exports, geo, indices, insights, sampling, zoning

# ~ 500 m x 300 m field near Kropyvnytskyi (UA)
FIELD = {"type": "Polygon", "coordinates": [[[32.000, 48.500], [32.0068, 48.500], [32.0068, 48.5027], [32.000, 48.5027], [32.000, 48.500]]]}


def test_password_hash_roundtrip():
    h = hash_password("correct horse battery")
    assert verify_password("correct horse battery", h)
    assert not verify_password("wrong", h)
    assert not verify_password("x", "not-a-hash")


def test_access_token_roundtrip():
    import uuid
    uid = uuid.uuid4()
    assert decode_access_token(create_access_token(uid)) == uid
    assert decode_access_token("garbage") is None


def test_rbac_matrix():
    assert has_perm(Role.owner, Perm.billing_manage)
    assert not has_perm(Role.agronomist, Perm.billing_manage)
    assert has_perm(Role.agronomist, Perm.prescriptions_write)
    assert has_perm(Role.operator, Perm.notes_write)
    assert not has_perm(Role.operator, Perm.fields_write)
    assert not has_perm(Role.viewer, Perm.notes_write)


def test_field_geometry_and_area():
    mp, ha = geo.validate_field_geometry(FIELD)
    assert isinstance(mp, MultiPolygon)
    assert 14 < ha < 16  # ~0.0068° lon × 0.0027° lat at 48.5°N
    with pytest.raises(geo.GeometryError):
        geo.validate_field_geometry({"type": "Point", "coordinates": [0, 0]})
    with pytest.raises(geo.GeometryError):
        geo.validate_field_geometry({"type": "Polygon", "coordinates": [[[200, 0], [201, 0], [201, 1], [200, 0]]]})


def test_self_intersecting_polygon_is_repaired():
    bow = {"type": "Polygon", "coordinates": [[[32.0, 48.5], [32.01, 48.51], [32.01, 48.5], [32.0, 48.51], [32.0, 48.5]]]}
    mp, ha = geo.validate_field_geometry(bow)
    assert mp.is_valid and ha > 0


def test_parse_geojson_and_shapefile_upload():
    fc = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"name": "North"}, "geometry": FIELD}]}
    out = geo.parse_upload("f.geojson", json.dumps(fc).encode())
    assert out[0]["name"] == "North"
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON)
    w.field("name", "C", 40)
    w.poly(FIELD["coordinates"])
    w.record("South")
    w.close()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("f.shp", shp.getvalue())
        z.writestr("f.shx", shx.getvalue())
        z.writestr("f.dbf", dbf.getvalue())
    out = geo.parse_upload("f.zip", buf.getvalue())
    assert out[0]["name"] == "South"
    assert shape(out[0]["geometry"]).area > 0


def test_index_math_and_stats():
    bands = {"nir": np.full((4, 4), 0.5, np.float32), "red": np.full((4, 4), 0.1, np.float32)}
    v = indices.compute("ndvi", bands)
    assert np.allclose(v, (0.5 - 0.1) / 0.6)
    valid = np.ones((4, 4), bool)
    valid[0, 0] = False
    st = indices.statistics(v, valid, np.ones((4, 4), bool))
    assert st["valid_fraction"] == pytest.approx(15 / 16, abs=1e-3)
    png = indices.colorize(v, valid, indices.RAMPS["ndvi"], 0, 0.9)
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    zero = indices.compute("ndvi", {"nir": np.zeros((2, 2), np.float32), "red": np.zeros((2, 2), np.float32)})
    assert np.all(np.isfinite(zero))


def _synthetic(shape_=(60, 80)):
    yy, xx = np.mgrid[0:shape_[0], 0:shape_[1]]
    return (0.3 + 0.5 * xx / shape_[1]).astype(np.float32)  # productivity gradient west→east


def test_zoning_pipeline_on_synthetic_gradient():
    ndvi = _synthetic()
    valid = np.ones(ndvi.shape, bool)
    pi, v = zoning.productivity_index([(ndvi, valid), (ndvi * 0.9, valid)])
    classes = zoning.classify(pi, v, 3, "quantile")
    assert set(np.unique(classes)) == {1, 2, 3}
    assert classes[:, 0].max() == 1 and classes[:, -1].min() == 3
    km = zoning.classify(pi, v, 3, "kmeans")
    assert set(np.unique(km)) == {1, 2, 3}
    # vectorize in a UTM zone 36N grid
    from pyproj import CRS
    crs = CRS.from_epsg(32636)
    transform = Affine(10, 0, 500000, 0, -10, 5372000)
    field_proj = Polygon([(500000, 5372000), (500800, 5372000), (500800, 5371400), (500000, 5371400)])
    zones = zoning.vectorize(classes, v, transform, crs, field_proj, 3, pi)
    assert [z["zone_class"] for z in zones] == [1, 2, 3]
    total = sum(z["area_ha"] for z in zones)
    assert total == pytest.approx(48, rel=0.03)  # 800 m × 600 m
    assert zones[0]["mean_value"] < zones[2]["mean_value"]


def test_classify_rejects_bad_input():
    with pytest.raises(BadRequest):
        zoning.classify(np.zeros((3, 3)), np.ones((3, 3), bool), 3, "quantile")
    with pytest.raises(BadRequest):
        zoning.classify(_synthetic(), np.ones((60, 80), bool), 9, "quantile")


def test_grid_sampling_inside_field():
    g, _ = geo.validate_field_geometry(FIELD)
    pts = sampling.grid_points(g, 3, 8)
    assert 3 <= len(pts) <= 6  # ~15 ha / 3 ha cells
    for p in pts:
        assert g.contains(p["point"])


def test_zone_sampling_counts_and_buffer():
    g, _ = geo.validate_field_geometry(FIELD)
    minx, miny, maxx, maxy = g.bounds
    mid = (minx + maxx) / 2
    z1 = MultiPolygon([Polygon([(minx, miny), (mid, miny), (mid, maxy), (minx, maxy)])])
    z2 = MultiPolygon([Polygon([(mid, miny), (maxx, miny), (maxx, maxy), (mid, maxy)])])
    pts = sampling.zone_points([(1, z1), (2, z2)], 3, 8)
    assert sum(1 for p in pts if p["zone_class"] == 1) == 3
    assert sum(1 for p in pts if p["zone_class"] == 2) == 3
    for p in pts:
        zone = z1 if p["zone_class"] == 1 else z2
        assert zone.contains(p["point"])


def test_soil_recommendations():
    recs = sampling.recommendations([{"ph": 5.4, "om": 1.5, "p": 10, "k": 100}, {"ph": 6.2}])
    topics = {r["topic"] for r in recs}
    assert {"liming", "organic_matter", "phosphorus", "potassium"} <= topics


def test_prescription_summary_and_exports():
    g, _ = geo.validate_field_geometry(FIELD)
    zones = [{"zone_class": 1, "area_ha": 5.0, "geom": g}, {"zone_class": 2, "area_ha": 10.0, "geom": g}]
    products = [{"name": "Seed", "unit": "seeds/ha", "standard_rate": 70000, "rates": {"1": 60000, "2": 75000}}]
    s = exports.prescription_summary(zones, products)
    assert s["products"][0]["total"] == 5 * 60000 + 10 * 75000
    assert s["products"][0]["flat_rate_total"] == 15 * 70000
    gj = json.loads(exports.geojson(zones, products))
    assert gj["features"][0]["properties"]["Seed"] == 60000
    z = zipfile.ZipFile(io.BytesIO(exports.shapefile_zip(zones, products, "rx test")))
    names = z.namelist()
    assert {"rx_test.shp", "rx_test.shx", "rx_test.dbf", "rx_test.prj"} <= set(names)
    r = shapefile.Reader(shp=io.BytesIO(z.read("rx_test.shp")), shx=io.BytesIO(z.read("rx_test.shx")), dbf=io.BytesIO(z.read("rx_test.dbf")))
    assert [rec[2] for rec in r.records()] == [60000, 75000]


def test_ndvi_anomaly_detection():
    series = [{"date": f"2026-06-{d:02d}", "mean": 0.7} for d in range(1, 11)] + [{"date": "2026-06-20", "mean": 0.4}]
    an = insights.ndvi_anomalies(series)
    assert an and an[0]["date"] == "2026-06-20"
    recs = insights.field_insights(series, [{"date": "2026-06-20", "mean": -0.1}], None, None)
    assert {"vegetation_drop", "moisture_stress"} <= {r["topic"] for r in recs}


def test_scale_offset_respects_earth_search_harmonization():
    asset = {"scale": 0.0001, "offset": -0.1}
    assert indices._scale_offset(asset, {"boa_offset_applied": True}) == (0.0001, 0.0)
    assert indices._scale_offset(asset, {"boa_offset_applied": False}) == (0.0001, -0.1)
    assert indices._scale_offset({}, {"processing_baseline": "05.10"}) == (0.0001, -0.1)
    assert indices._scale_offset({}, {"processing_baseline": "02.14"}) == (0.0001, 0.0)


def test_all_index_formulas_on_known_reflectances():
    # healthy canopy: low red/blue, high NIR, moderate SWIR
    b = {k: np.full((2, 2), v, np.float32) for k, v in
         {"blue": 0.03, "green": 0.06, "red": 0.04, "rededge1": 0.10, "nir": 0.40, "nir08": 0.42, "swir16": 0.20, "swir22": 0.10}.items()}
    expect = {
        "ndvi": (0.40 - 0.04) / 0.44, "ndmi": (0.40 - 0.20) / 0.60, "ndwi": (0.06 - 0.40) / 0.46,
        "savi": 1.5 * 0.36 / (0.44 + 0.5), "gndvi": 0.34 / 0.46, "ndre": 0.32 / 0.52, "reci": 0.40 / 0.10 - 1,
        "ndii": 0.22 / 0.62, "nbr": 0.30 / 0.50, "evi": 2.5 * 0.36 / (0.40 + 0.24 - 0.225 + 1),
        "msavi": (1.8 - np.sqrt(1.8 ** 2 - 8 * 0.36)) / 2,
    }
    assert set(expect) == set(indices.INDEX_DEFS)
    for ix, v in expect.items():
        assert float(indices.compute(ix, b)[0, 0]) == pytest.approx(v, abs=1e-4), ix
        lo, hi = indices.ABS_RANGE[ix]
        assert lo < hi
    assert indices.feature_for("ndvi") == "ndvi" and indices.feature_for("savi") == "advanced_indices"
    assert indices.feature_for("truecolor") == "ndvi"
    with pytest.raises(BadRequest):
        indices.feature_for("bogus")


def test_composite_png_is_rgba_and_masks_outside():
    b = {k: np.full((3, 3), 0.15, np.float32) for k in ("red", "green", "blue", "nir")}
    inside = np.ones((3, 3), bool)
    inside[0, 0] = False
    from PIL import Image
    img = Image.open(io.BytesIO(indices.composite_png(b, inside, "truecolor", upscale=1)))
    assert img.mode == "RGBA" and img.size == (3, 3)
    assert img.getpixel((0, 0))[3] == 0 and img.getpixel((1, 1))[3] == 255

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
    yy, xx = np.mgrid[0 : shape_[0], 0 : shape_[1]]
    return (0.3 + 0.5 * xx / shape_[1]).astype(np.float32)  # productivity gradient west→east


def test_zoning_pipeline_on_synthetic_gradient():
    ndvi = _synthetic()
    valid = np.ones(ndvi.shape, bool)
    pi, v, seasons = zoning.productivity_index([(ndvi, valid), (ndvi * 0.9, valid)])
    assert len(seasons) == 2
    classes, breaks = zoning.classify(pi, v, 3, "quantile")
    assert set(np.unique(classes)) == {1, 2, 3} and len(breaks) == 2
    assert classes[:, 0].max() == 1 and classes[:, -1].min() == 3
    for method in ("kmeans", "jenks", "equal_interval"):
        km, _ = zoning.classify(pi, v, 3, method)
        assert set(np.unique(km)) == {1, 2, 3}, method
        assert km[:, 0].max() == 1 and km[:, -1].min() == 3, method
    stable = zoning.stability(classes, v, seasons, breaks)
    assert stable is not None and stable.mean() > 0.9  # same pattern both seasons → stable
    # vectorize in a UTM zone 36N grid
    from pyproj import CRS

    crs = CRS.from_epsg(32636)
    transform = Affine(10, 0, 500000, 0, -10, 5372000)
    field_proj = Polygon([(500000, 5372000), (500800, 5372000), (500800, 5371400), (500000, 5371400)])
    zones = zoning.vectorize(classes, v, transform, crs, field_proj, 3, pi)
    assert [z["zone_class"] for z in zones] == [1, 2, 3]
    total = sum(z["area_ha"] for z in zones)
    from app.services.geo import area_ha, project

    assert total == pytest.approx(area_ha(project(field_proj, crs, "EPSG:4326")), rel=1e-4)  # exact coverage of the field
    assert total == pytest.approx(48, rel=0.003)  # 800 m × 600 m (UTM scale factor)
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
    assert [rec[3] for rec in r.records()] == [60000, 75000]  # ZONE, ROLE, AREA_HA, product…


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
    refl = {"blue": 0.03, "green": 0.06, "red": 0.04, "rededge1": 0.10, "rededge2": 0.25, "rededge3": 0.33, "nir": 0.40, "nir08": 0.42, "swir16": 0.20, "swir22": 0.10}
    b = {k: np.full((2, 2), v, np.float32) for k, v in refl.items()}
    B2, B3, B4, B5, B6, B7, B8, B8A, B11, B12 = 0.03, 0.06, 0.04, 0.10, 0.25, 0.33, 0.40, 0.42, 0.20, 0.10
    ndvi, ndwi = (B8 - B4) / (B8 + B4), (B3 - B8) / (B3 + B8)
    eta = (2 * (B8**2 - B4**2) + 1.5 * B8 + 0.5 * B4) / (B8 + B4 + 0.5)
    expect = {
        "ndvi": (0.40 - 0.04) / 0.44,
        "ndmi": (0.40 - 0.20) / 0.60,
        "ndwi": (0.06 - 0.40) / 0.46,
        "savi": 1.5 * 0.36 / (0.44 + 0.5),
        "gndvi": 0.34 / 0.46,
        "ndre": 0.30 / 0.50,
        "reci": 0.40 / 0.10 - 1,
        "cigreen": 0.40 / 0.06 - 1,
        "cire": 0.40 / 0.25 - 1,
        "psri": (0.04 - 0.03) / 0.25,
        "vari": (0.06 - 0.04) / (0.06 + 0.04 - 0.03),
        "mndwi": (0.06 - 0.20) / 0.26,
        "lswi": (0.40 - 0.20) / 0.60,
        "ndii": 0.22 / 0.62,
        "nbr": 0.30 / 0.50,
        "evi": 2.5 * 0.36 / (0.40 + 0.24 - 0.225 + 1),
        "msavi": (1.8 - np.sqrt(1.8**2 - 8 * 0.36)) / 2,
        "msi": 0.20 / 0.40,
        "bsi": ((0.20 + 0.04) - (0.40 + 0.03)) / ((0.20 + 0.04) + (0.40 + 0.03)),
        "ndti": 0.10 / 0.30,
        "si": np.sqrt(0.03 * 0.04),
        "cmr": 0.20 / 0.10,
        # the wider catalogue, written straight from the published formulas
        "osavi": (B8 - B4) / (B8 + B4 + 0.16), "evi2": 2.5 * (B8 - B4) / (B8 + 2.4 * B4 + 1), "dvi": B8 - B4, "rvi": B8 / B4,
        "ipvi": B8 / (B8 + B4), "gli": (2 * B3 - B4 - B2) / (2 * B3 + B4 + B2), "rgbvi": (B3**2 - B4 * B2) / (B3**2 + B4 * B2),
        "grvi": B8 / B3, "nirv": ndvi * B8, "wdrvi": (0.1 * B8 - B4) / (0.1 * B8 + B4), "gemi": eta * (1 - 0.25 * eta) - (B4 - 0.125) / (1 - B4),
        "ndre2": (B8 - B6) / (B8 + B6), "ndre3": (B8 - B7) / (B8 + B7), "mtci": (B6 - B5) / (B5 - B4),
        "mcari": ((B5 - B4) - 0.2 * (B5 - B3)) * (B5 / B4), "tcari": 3 * ((B5 - B4) - 0.2 * (B5 - B3) * (B5 / B4)),
        "sipi": (B8 - B2) / (B8 - B4), "ari": 1 / B3 - 1 / B5, "ari2": B8 * (1 / B3 - 1 / B5), "srre": B8 / B5, "msrre": np.sqrt(B8 / B5 - 1),
        "rendvi": (B8A - B5) / (B8A + B5), "nd710": (B7 - B5) / (B7 + B5), "cire2": B8A / B6 - 1, "nbi": B8A / B4,
        "nmdi": (B8 - (B11 - B12)) / (B8 + (B11 - B12)), "gvmi": ((B8 + 0.1) - (B11 + 0.02)) / ((B8 + 0.1) + (B11 + 0.02)),
        "aweinsh": 4 * (B3 - B11) - (0.25 * B8 + 2.75 * B12), "aweish": B2 + 2.5 * B3 - 1.5 * (B8 + B11) - 0.25 * B12,
        "wi2015": 1.7204 + 171 * B3 + 3 * B4 - 70 * B8 - 45 * B11 - 71 * B12, "nddi": (ndvi - ndwi) / (ndvi + ndwi),
        "dbsi": (B11 - B3) / (B11 + B3) - ndvi, "bi": np.sqrt(B4**2 + B8**2), "sirn": (B4 + B8) / 2, "sssi": B11 * B4 / B8,
        "srsi": B4**2 / (B3 * B2), "ri": B4 / B3, "cri": B4 - B3, "ndsis": (B11 - B8) / (B11 + B8), "bi2": np.sqrt(B3**2 + B4**2),
        "srr": B11 / B4, "bssr": B12 / B11, "si2": np.sqrt(B3**2 + B4**2 + B8**2), "si4": np.sqrt(B2**2 + B4**2),
        "s1": B4 / B8, "s3": B2 / B4, "s5": B4 * B8 / B3, "s6": B4 * B8 / B2, "ndsal": (B4 - B8) / (B4 + B8), "salsev": (B2 * B4) ** 0.5,
        "fvc": 100 * min(1, max(0, (ndvi - 0.15) / 0.75)), "fpar": min(0.95, max(0, 1.24 * ndvi - 0.168)),
        "lai": min(6, -np.log((0.69 - 1.5 * 0.36 / (0.44 + 0.5)) / 0.59) / 0.91),
        "cvc": 0.25 * (min(1, ndvi) + min(1, 0.30 / 0.50 / 0.7) + min(1, 0.34 / 0.46 / 0.9) + min(1, (0.20 / 0.60) + 0.4)),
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


def test_jenks_finds_natural_gaps():
    rng = np.random.default_rng(0)
    v = np.concatenate([rng.normal(0.2, 0.01, 300), rng.normal(0.5, 0.01, 300), rng.normal(0.8, 0.01, 300)])
    b = zoning.jenks_breaks(v, 3)
    assert 0.25 < b[0] < 0.45 and 0.55 < b[1] < 0.75


def test_custom_breaks_validated():
    with pytest.raises(BadRequest):
        zoning.breaks_for(np.linspace(0, 1, 100), 3, "custom", [0.5])
    with pytest.raises(BadRequest):
        zoning.breaks_for(np.linspace(0, 1, 100), 3, "custom", [0.8, 0.5])
    assert list(zoning.breaks_for(np.linspace(0, 1, 100), 3, "custom", [0.9, 1.1])) == [0.9, 1.1]


def test_coverage_has_no_gaps_or_overlaps_with_clouds_and_ragged_boundary():
    from pyproj import CRS
    from rasterio.features import geometry_mask
    from shapely.ops import unary_union

    rng = np.random.default_rng(1)
    h, w = 120, 160
    yy, xx = np.mgrid[0:h, 0:w]
    pi = (np.sin(xx / 9) + np.cos(yy / 7) + rng.normal(0, 0.6, (h, w))).astype(np.float32) + 3
    field_proj = Polygon([(500005, 5371205), (501590, 5371230), (501500, 5372390), (500040, 5372300)])
    transform = Affine(10, 0, 500000, 0, -10, 5372400)
    valid = geometry_mask([field_proj], out_shape=(h, w), transform=transform, invert=True)
    valid[40:50, 40:60] = False  # a cloud
    classes, _ = zoning.classify(pi, valid, 4, "quantile")
    zones = zoning.vectorize(classes, valid, transform, CRS.from_epsg(32636), field_proj, 4, pi)
    from app.services.geo import project

    parts = [project(z["geom"], "EPSG:4326", CRS.from_epsg(32636)) for z in zones]
    overlap = sum(parts[i].intersection(parts[j]).area for i in range(len(parts)) for j in range(i + 1, len(parts)))
    gap = field_proj.difference(unary_union(parts)).area
    assert overlap < 1 and gap < 1  # m²: float noise only
    assert sum(z["area_ha"] for z in zones) == pytest.approx(field_proj.area / 10_000, rel=1e-3)


def test_season_windows_by_latitude_and_crop():
    from datetime import date

    today = date(2026, 10, 31)
    north = zoning.season_windows(49.0, 3, today)
    assert north[-1] == (date(2026, 5, 1), date(2026, 8, 31)) and len(north) == 3
    gulf = zoning.season_windows(25.0, 2, today)  # winter crops: Dec–Mar, wrapping over new year
    assert gulf[-1] == (date(2025, 12, 1), date(2026, 3, 31))
    crop = zoning.season_windows(25.0, 3, today, crop_windows=[(date(2025, 11, 15), date(2026, 4, 10))])
    # the recorded season (sowing + a quarter of the season → harvest) plus the same calendar in the two seasons before
    assert crop == [(date(2023, 12, 21), date(2024, 4, 10)), (date(2024, 12, 21), date(2025, 4, 10)), (date(2025, 12, 21), date(2026, 4, 10))]
    two = zoning.season_windows(25.0, 3, today, crop_windows=[(date(2024, 11, 1), date(2025, 4, 1)), (date(2025, 11, 15), date(2026, 4, 10))])
    assert len(two) == 3 and two[1][0] == date(2024, 12, 8) and two[2][0] == date(2025, 12, 21)
    months = zoning.season_windows(25.0, 1, today, months=(6, 9))
    assert months == [(date(2026, 6, 1), date(2026, 9, 30))]


def test_band_cache_is_keyed_by_geometry(monkeypatch):
    from shapely.geometry import box

    reads = []

    def fake(scene, g, names):
        reads.append(g.bounds)
        z = np.zeros((2, 2), np.float32)
        return indices.BandStack({n: z for n in {*names, "red"}}, z > 0, z > 0, None, None, g)

    monkeypatch.setattr(indices, "read_bands", fake)
    a = indices.read_bands_cached({"id": "S2X"}, box(55, 25, 55.01, 25.01), ["nir", "red"])
    b = indices.read_bands_cached({"id": "S2X"}, box(56, 24, 56.01, 24.01), ["nir", "red"])
    c = indices.read_bands_cached({"id": "S2X"}, box(56, 24, 56.01, 24.01), ["red", "nir"])
    assert len(reads) == 2 and a.geom_proj.bounds != b.geom_proj.bounds and b is c


def test_prescription_summary_validation_quantities_cost_and_trial():
    from app.services import exports

    g, field_ha = geo.validate_field_geometry(FIELD)
    minx, miny, maxx, maxy = g.bounds
    mid = (minx + maxx) / 2
    z1 = MultiPolygon([Polygon([(minx, miny), (mid, miny), (mid, maxy), (minx, maxy)])])
    z2 = MultiPolygon([Polygon([(mid, miny), (maxx, miny), (maxx, maxy), (mid, maxy)])])
    zones = [{"zone_class": 1, "geom": z1, "area_ha": geo.area_ha(z1)}, {"zone_class": 2, "geom": z2, "area_ha": geo.area_ha(z2)}]
    prod = {"name": "Urea", "unit": "kg/ha", "standard_rate": 100, "rates": {"1": 80, "2": 120}, "min_rate": 50, "max_rate": 150, "price_per_unit": 0.5, "currency": "USD"}
    s = exports.prescription_summary(zones, [prod], field_area=field_ha)
    p = s["products"][0]
    assert s["valid"] and not s["errors"] and s["coverage_pct"] == pytest.approx(100, abs=0.1)
    assert p["total"] == pytest.approx(zones[0]["area_ha"] * 80 + zones[1]["area_ha"] * 120, abs=0.01)
    assert p["cost"] == pytest.approx(p["total"] * 0.5, abs=0.01) and s["total_cost"] == p["cost"]
    assert [r["zone_class"] for r in p["per_zone"]] == [1, 2]
    water = exports.prescription_summary(zones, [{"name": "Water", "unit": "mm", "standard_rate": 30, "rates": {"1": 30, "2": 30}}], field_area=field_ha)
    assert water["products"][0]["quantity_unit"] == "m3" and water["products"][0]["total"] == pytest.approx(field_ha * 300, rel=1e-3)
    bad = exports.prescription_summary(zones, [{**prod, "rates": {"1": 10, "2": 120}}], field_area=field_ha)
    assert not bad["valid"] and "outside" in bad["errors"][0]
    trial = geo.generate_trial_strips(g, 90, "parallel", 4, 50)  # north–south strips
    t = exports.prescription_summary(zones, [prod], field_area=field_ha, trial_fc=trial)
    assert t["trial"] and {r["role"] for r in t["products"][0]["per_zone"]} == {"zone", "control"}
    assert t["products"][0]["total"] != p["total"]  # control strips at the flat 100 kg/ha
    parts = exports.task_features(zones, trial)
    assert sum(x["area_ha"] for x in parts) == pytest.approx(sum(z["area_ha"] for z in zones), rel=1e-4)
    tif = exports.geotiff(parts, [prod], 5)
    assert tif[:4] in (b"II*\x00", b"MM\x00*")
    csv_ = exports.csv_bytes(parts, [prod]).decode("utf-8-sig")
    assert csv_.splitlines()[0].startswith("zone,role,area_ha,Urea rate (kg/ha),Urea quantity (kg)")


def test_rate_schema_rejects_negative_and_out_of_range():
    from pydantic import ValidationError

    from app.schemas.common import ProductIn

    with pytest.raises(ValidationError):
        ProductIn(name="N", unit="kg/ha", standard_rate=100, rates={"1": -5})
    with pytest.raises(ValidationError):
        ProductIn(name="N", unit="kg/ha", standard_rate=100, rates={"1": 300}, max_rate=200)
    with pytest.raises(ValidationError):
        ProductIn(name="N", unit="bags", standard_rate=1, rates={})
    assert ProductIn(name="N", unit="kg/ha", standard_rate=100, rates={"1": 120}, min_rate=50, max_rate=200).rates == {"1": 120}


def test_zone_edit_merge_split_reclassify():
    from app.services import zone_edit

    g, _ = geo.validate_field_geometry(FIELD)
    minx, miny, maxx, maxy = g.bounds
    mid = (minx + maxx) / 2
    rows = [
        {"id": "a", "zone_class": 1, "geom": MultiPolygon([Polygon([(minx, miny), (mid, miny), (mid, maxy), (minx, maxy)])]), "area_ha": 7.0, "mean_value": 0.9, "homogeneity_pct": None, "stable_pct": None},
        {"id": "b", "zone_class": 3, "geom": MultiPolygon([Polygon([(mid, miny), (maxx, miny), (maxx, maxy), (mid, maxy)])]), "area_ha": 8.0, "mean_value": 1.1, "homogeneity_pct": None, "stable_pct": None},
    ]
    merged = zone_edit.apply(rows, "merge", n_zones=3, field_geom=g, zone_ids=["a", "b"])
    assert len(merged) == 1 and merged[0]["zone_class"] == 3 and merged[0]["mean_value"] == pytest.approx((0.9 * 7 + 1.1 * 8) / 15, abs=1e-4)
    cut = {"type": "LineString", "coordinates": [[minx - 0.001, (miny + maxy) / 2], [mid + 0.0001, (miny + maxy) / 2]]}
    split = zone_edit.apply(rows, "split", n_zones=3, field_geom=g, zone_ids=["a"], line=cut, zone_class=2)
    assert len(split) == 3 and sorted(r["zone_class"] for r in split) == [1, 2, 3]
    total = sum(geo.area_ha(r["geom"]) for r in split)
    assert total == pytest.approx(geo.area_ha(g), rel=1e-6)
    re_ = zone_edit.apply(rows, "reclassify", n_zones=3, field_geom=g, zone_ids=["a"], zone_class=2)
    assert [r["zone_class"] for r in re_] == [2, 3]
    with pytest.raises(BadRequest):
        zone_edit.apply(rows, "reclassify", n_zones=3, field_geom=g, zone_ids=["a"], zone_class=9)
    cmp = zone_edit.compare(rows, re_)
    assert cmp["agreement_pct"] == pytest.approx(100 * geo.area_ha(rows[1]["geom"]) / geo.area_ha(g), abs=0.5)


def test_every_index_is_finite_and_within_its_clip():
    rng = np.random.default_rng(3)
    shape_ = (20, 20)
    bands = {b: rng.uniform(0.01, 0.5, shape_).astype(np.float32) for b in indices.OPTICAL_BANDS}
    bands["red"][0, 0] = 0  # zero denominators must not leak NaN/inf
    for ix, d in indices.INDEX_DEFS.items():
        v = indices.compute(ix, bands)
        lo, hi = d["clip"]
        assert np.all(np.isfinite(v)) and v.min() >= lo and v.max() <= hi, ix
        assert d["ramp"] in indices.RAMPS, ix
    # bare soil (bright SWIR, low NIR) scores high on BSI, vegetation low
    soil = {**bands, "nir": np.full(shape_, 0.2, np.float32), "swir16": np.full(shape_, 0.35, np.float32), "red": np.full(shape_, 0.2, np.float32), "blue": np.full(shape_, 0.1, np.float32)}
    veg = {**bands, "nir": np.full(shape_, 0.45, np.float32), "swir16": np.full(shape_, 0.15, np.float32), "red": np.full(shape_, 0.04, np.float32), "blue": np.full(shape_, 0.03, np.float32)}
    assert indices.compute("bsi", soil).mean() > 0 > indices.compute("bsi", veg).mean()


def test_read_bands_real_geotiffs_parallel_mixed_resolution(tmp_path):
    """The production reader (no fakes) on local GeoTIFFs laid out like Sentinel-2 L2A: 10 m and 20 m bands, SCL cloud
    mask, DN scale — checks windowing, resampling to 10 m, parallel reads, masking and the all-band cache."""
    import rasterio
    from rasterio.transform import from_origin

    x0, y0 = 360000.0, 2690000.0  # UTM 40N near Al Ain
    crs = "EPSG:32640"
    spec = {
        "blue": (10, 400),
        "green": (10, 700),
        "red": (10, 500),
        "nir": (10, 3500),
        "rededge1": (20, 1500),
        "rededge2": (20, 2500),
        "rededge3": (20, 3000),
        "nir08": (20, 3600),
        "swir16": (20, 2000),
        "swir22": (20, 1100),
        "scl": (20, 4),
    }
    assets = {}
    for name, (res, val) in spec.items():
        n = int(2000 / res)
        arr = np.full((n, n), val, dtype=np.uint16 if name != "scl" else np.uint8)
        if name == "scl":
            arr[: n // 10, :] = 9  # a cloud band along the top
        path = tmp_path / f"{name}.tif"
        with rasterio.open(path, "w", driver="GTiff", height=n, width=n, count=1, dtype=arr.dtype, crs=crs, transform=from_origin(x0, y0, res, res)) as ds:
            ds.write(arr, 1)
        assets[name] = {"href": str(path), "scale": 1e-4 if name != "scl" else None, "offset": 0.0 if name != "scl" else None}
    scene = {"id": "LOCAL_TEST", "date": "2026-01-15", "assets": assets, "boa_offset_applied": True}
    from app.services.geo import project

    field = project(Polygon([(360300, 2689700), (361700, 2689700), (361700, 2688300), (360300, 2688300)]), crs, "EPSG:4326")
    st = indices.read_bands(scene, field, ["nir", "red", "rededge1", "swir16"])
    assert set(st.bands) == {"nir", "red", "rededge1", "swir16", "scl"}
    h, w = st.bands["red"].shape
    assert all(b.shape == (h, w) for b in st.bands.values())  # 20 m bands resampled onto the 10 m grid
    assert st.bands["nir"][st.valid].mean() == pytest.approx(0.35, abs=1e-4)
    assert st.bands["swir16"][st.valid].mean() == pytest.approx(0.20, abs=1e-4)
    assert 0.5 < st.valid.sum() / st.inside.sum() <= 1  # cloud rows masked, rest valid
    ndvi = indices.compute("ndvi", st.bands)
    assert ndvi[st.valid].mean() == pytest.approx((0.35 - 0.05) / 0.40, abs=1e-4)
    # cached path reads every optical band once; a second index needs no new read
    indices._BAND_STACK_CACHE.clear()
    a = indices.read_bands_cached(scene, field, ["nir", "red"])
    assert set(indices.OPTICAL_BANDS) <= set(a.bands)
    assert indices.read_bands_cached(scene, field, ["swir16", "swir22"]) is a
    assert indices.analyze(scene, field, "bsi")["stats"]["mean"] is not None


def test_live_tile_from_real_geotiffs(tmp_path):
    """XYZ live tile read straight from (local) COGs: index colours inside the field, transparent outside, grey clouds."""
    import io as _io
    import math

    import rasterio
    from PIL import Image
    from rasterio.transform import from_origin

    from app.services import live_tiles
    from app.services.geo import project

    x0, y0, crs = 360000.0, 2690000.0, "EPSG:32640"
    spec = {
        "blue": (10, 400),
        "green": (10, 700),
        "red": (10, 500),
        "nir": (10, 3500),
        "rededge1": (20, 1500),
        "rededge2": (20, 2500),
        "rededge3": (20, 3000),
        "nir08": (20, 3600),
        "swir16": (20, 2000),
        "swir22": (20, 1100),
        "scl": (20, 4),
    }
    assets = {}
    for name, (res, val) in spec.items():
        n = int(4000 / res)
        arr = np.full((n, n), val, dtype=np.uint16 if name != "scl" else np.uint8)
        if name == "scl":
            arr[: n // 2, : n // 2] = 9
        path = tmp_path / f"{name}.tif"
        with rasterio.open(path, "w", driver="GTiff", height=n, width=n, count=1, dtype=arr.dtype, crs=crs, transform=from_origin(x0, y0, res, res)) as ds:
            ds.write(arr, 1)
        assets[name] = {"href": str(path), "scale": 1e-4 if name != "scl" else None, "offset": 0.0 if name != "scl" else None}
    scene = {"id": "LOCAL_LIVE", "date": "2026-01-15", "assets": assets, "boa_offset_applied": True}
    field = project(Polygon([(360500, 2689500), (363500, 2689500), (363500, 2686500), (360500, 2686500)]), crs, "EPSG:4326")
    lon, lat = field.centroid.x, field.centroid.y
    z = 14
    x = int((lon + 180) / 360 * 2**z)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**z)
    png = live_tiles.render(scene, field, "ndvi", z, x, y)
    img = np.asarray(Image.open(_io.BytesIO(png)).convert("RGBA"))
    assert img.shape == (256, 256, 4)
    alpha = img[..., 3]
    assert (alpha == 255).any() and (alpha == 0).any()  # field coloured, outside the AOI transparent
    rgb = img[..., :3].astype(int)
    cloudy = (alpha == 255) & (rgb.min(axis=-1) >= 200) & (np.ptp(rgb, axis=-1) <= 8)
    assert cloudy.sum() > 500  # the cloud quadrant is drawn as a (near-white, neutral) cloud, not as index colours
    assert live_tiles.render(scene, field, "ndvi", z, x, y) is png  # cached
    assert live_tiles.render(scene, field, "ndvi", z, x + 50, y) == live_tiles.EMPTY_PNG  # far from the field
    tc = np.asarray(Image.open(_io.BytesIO(live_tiles.render(scene, field, "truecolor", z, x, y))).convert("RGBA"))
    assert (tc[..., 3] == 255).any()
    # true colour around the field (not clipped): the whole tile is the photograph, clouds included as they look
    full = np.asarray(Image.open(_io.BytesIO(live_tiles.render(scene, None, "truecolor", z, x, y))).convert("RGBA"))
    covered = full[..., 3] == 255
    assert covered.mean() > 0.9  # the tile is inside the scene: no transparent field-only cut-out


def test_index_image_draws_clouds_as_clouds():
    """A partly cloudy date: the clear part in index colours, the cloud as a soft white cloud shaded by the scene's
    own brightness, its shadow as a dark veil — and the image is tagged with the renderer version."""
    import io as _io

    from affine import Affine
    from PIL import Image
    from shapely.geometry import box

    from app.services import indices

    n = 60
    inside = np.ones((n, n), bool)
    scl = np.full((n, n), 4, np.uint8)
    scl[10:30, 10:30] = 9  # thick cloud
    scl[40:50, 40:50] = 3  # its shadow
    red = np.full((n, n), 0.05, np.float32)
    red[10:30, 10:30] = np.linspace(0.3, 0.6, 20)[None, :]  # a cloud is bright, with texture
    nir = np.full((n, n), 0.4, np.float32)
    valid = inside & ~np.isin(scl, indices.SCL_INVALID)
    st = indices.BandStack({"red": red, "nir": nir, "scl": scl}, inside, valid, Affine(10, 0, 0, 0, -10, n * 10), "EPSG:32640", box(0, 0, n * 10, n * 10))
    png = indices.render_smooth(indices.compute("ndvi", st.bands), st, indices.RAMPS["ndvi"], 0, 1, clouds=True)
    img = np.asarray(Image.open(_io.BytesIO(png)).convert("RGBA")).astype(int)
    up = img.shape[0] // n
    c = img[20 * up, 25 * up]
    assert c[3] == 255 and min(c[:3]) >= 220 and np.ptp(c[:3]) <= 8  # cloud: opaque, near-white, neutral
    assert img[20 * up, 12 * up][:3].mean() < c[:3].mean()  # shaded by the scene's own brightness (real texture)
    s = img[45 * up, 45 * up]
    assert s[:3].mean() < 140  # the shadow is a dark veil over the field
    g = img[55 * up, 5 * up]
    assert g[1] > g[0]  # clear ground keeps its (green, healthy) index colour
    tag_ok = b"ags-render\x00" + indices.RENDER_VERSION.encode() in png
    assert tag_ok


def test_index_known_answers_and_bounds():
    one = lambda **kw: {k: np.full((1, 1), v, np.float32) for k, v in kw.items()}  # noqa: E731
    b = one(blue=0.04, green=0.08, red=0.05, rededge1=0.12, rededge2=0.30, nir=0.4, swir16=0.2)
    ndvi = (0.4 - 0.05) / 0.45
    assert float(indices.compute("ipvi", b)[0, 0]) == pytest.approx((ndvi + 1) / 2, abs=1e-5)
    assert float(indices.compute("nddi", b)[0, 0]) == pytest.approx(13.0, abs=1e-3)
    assert float(indices.compute("mtci", b)[0, 0]) == pytest.approx(2.5714, abs=1e-3)
    # FVC, LAI and FPAR stay in their bounds over every reflectance mix
    rng = np.random.default_rng(1)
    many = {k: rng.uniform(0.001, 0.8, (50, 50)).astype(np.float32) for k in ("red", "nir")}
    for ix, (lo, hi) in {"fvc": (0, 100), "lai": (0, 6), "fpar": (0, 0.95)}.items():
        v = indices.compute(ix, many)
        assert np.isfinite(v).all() and v.min() >= lo and v.max() <= hi, ix
    assert float(indices.compute("lai", one(red=0.02, nir=0.9))[0, 0]) == 6.0  # SAVI ≥ 0.687


def test_every_index_is_drawn_in_colorbrewer_classes():
    """Every index in five clear classes, each family in its own colours (equal steps over the range); a pixel takes
    exactly its class colour."""
    from app.services import index_classes as ic

    pals = ic.table()["palettes"]
    five = pals["RdYlGn5"]["colors"]
    assert five == ["#C0161C", "#F26A1B", "#FFD21F", "#5CBF2A", "#00632E"]  # vigour: the deeper RdYlGn of colour standard c4
    for ix in indices.INDEX_DEFS:
        sc = ic.scheme(ix)
        assert sc and sc["palette"].endswith("5") and sc["palette"] in pals and sc["n"] == 5, ix
        colors = pals[sc["palette"]]["colors"][::-1] if sc["flip"] else pals[sc["palette"]]["colors"]
        assert [c["color"] for c in sc["classes"]] == colors
        lo, hi = sc["range"]
        edges = [c["lo"] for c in sc["classes"][1:]]
        assert edges == pytest.approx([lo + (hi - lo) * i / 5 for i in range(1, 5)], abs=1e-5)  # equal steps
        ramp = indices.RAMPS[indices.INDEX_DEFS[ix]["ramp"]]
        assert set(ramp) == set(colors) and len(ramp) == ic.STEPS  # only class colours, no blends
    # one family, one look: different families never share a scale
    fam = {ix: ic.scheme(ix)["palette"] for ix in ("ndvi", "ndre", "ndmi", "ndwi", "bsi", "si", "psri")}
    assert fam == {"ndvi": "RdYlGn5", "ndre": "YlGn5", "ndmi": "BrBG5", "ndwi": "Blues5", "bsi": "YlOrBr5", "si": "YlOrRd5", "psri": "RdPu5"}
    assert ic.scheme("msi")["flip"] and ic.scheme("msi")["classes"][-1]["color"] == pals["BrBG5"]["colors"][0]  # MSI: high = dry = brown
    v = np.array([[0.0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0, 1.3]], np.float32)  # the middle of each class and the ends
    from PIL import Image

    png = indices.colorize(v, np.ones_like(v, bool), indices.abs_ramp("ndvi"), 0.0, 1.0, upscale=1)
    img = Image.open(io.BytesIO(png)).convert("RGBA")
    got = ["#{:02X}{:02X}{:02X}".format(*img.getpixel((i, 0))[:3]) for i in range(v.shape[1])]
    want = [five[min(4, int(max(0, min(1, x)) * 5))] for x in v[0]]
    assert got == want

"""Geometry helpers: validation, conversion, geodesic area, projection to local UTM."""
import io
import json
import zipfile
from typing import Any

import shapefile  # pyshp
from geoalchemy2.shape import from_shape, to_shape
from pyproj import CRS, Geod, Transformer
from shapely import make_valid
from shapely.affinity import rotate as _rotate
from shapely.geometry import MultiPolygon, Point, Polygon, box, mapping, shape
from shapely.ops import transform, unary_union

_GEOD = Geod(ellps="WGS84")
MAX_FIELD_HA = 20_000


class GeometryError(ValueError):
    pass


def to_multipolygon(geojson: dict[str, Any]) -> MultiPolygon:
    try:
        g = shape(geojson)
    except Exception as e:  # noqa: BLE001 - shapely raises many types
        raise GeometryError(f"Invalid GeoJSON geometry: {e}") from e
    if g.is_empty:
        raise GeometryError("Geometry is empty")
    if not g.is_valid:
        g = make_valid(g)
    polys = [p for p in getattr(g, "geoms", [g]) if isinstance(p, (Polygon, MultiPolygon))]
    flat: list[Polygon] = []
    for p in polys:
        flat.extend(p.geoms if isinstance(p, MultiPolygon) else [p])
    if not flat:
        raise GeometryError("Geometry must be a Polygon or MultiPolygon")
    mp = MultiPolygon(flat)
    minx, miny, maxx, maxy = mp.bounds
    if minx < -180 or maxx > 180 or miny < -90 or maxy > 90:
        raise GeometryError("Coordinates must be WGS84 longitude/latitude")
    return mp


def area_ha(geom) -> float:
    return abs(_GEOD.geometry_area_perimeter(geom)[0]) / 10_000


def validate_field_geometry(geojson: dict[str, Any]) -> tuple[MultiPolygon, float]:
    mp = to_multipolygon(geojson)
    ha = area_ha(mp)
    if ha < 0.01:
        raise GeometryError("Field is smaller than 0.01 ha")
    if ha > MAX_FIELD_HA:
        raise GeometryError(f"Field exceeds {MAX_FIELD_HA} ha")
    return mp, round(ha, 4)


def to_db(geom, srid: int = 4326):
    return from_shape(geom, srid=srid)


def from_db(element):
    return to_shape(element)


def geojson_of(element) -> dict:
    return mapping(to_shape(element))


def utm_crs_for(geom) -> CRS:
    c = geom.centroid
    zone = int((c.x + 180) // 6) + 1
    return CRS.from_epsg((32600 if c.y >= 0 else 32700) + zone)


def project(geom, src: CRS | str, dst: CRS | str):
    t = Transformer.from_crs(src, dst, always_xy=True)
    return transform(t.transform, geom)


def to_utm(geom):
    crs = utm_crs_for(geom)
    return project(geom, "EPSG:4326", crs), crs


def point(lon: float, lat: float) -> Point:
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        raise GeometryError("Invalid coordinates")
    return Point(lon, lat)


def parse_upload(filename: str, data: bytes) -> list[dict]:
    """Parse a GeoJSON or zipped Shapefile into [{name, geometry}] (WGS84 expected)."""
    name = filename.lower()
    out: list[dict] = []
    if name.endswith((".geojson", ".json")):
        try:
            doc = json.loads(data)
        except json.JSONDecodeError as e:
            raise GeometryError("File is not valid JSON") from e
        feats = doc.get("features") if doc.get("type") == "FeatureCollection" else [doc if doc.get("type") == "Feature" else {"type": "Feature", "geometry": doc, "properties": {}}]
        for i, f in enumerate(feats or []):
            props = f.get("properties") or {}
            out.append({"name": str(props.get("name") or props.get("Name") or f"Field {i + 1}"), "geometry": f.get("geometry"),
                        "properties": props})
    elif name.endswith(".zip"):
        try:
            zf = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile as e:
            raise GeometryError("Invalid zip file") from e
        names = zf.namelist()
        shp = next((n for n in names if n.lower().endswith(".shp")), None)
        if not shp:
            raise GeometryError("Zip contains no .shp file")
        base = shp[:-4]
        prj = next((n for n in names if n.lower() == (base + ".prj").lower()), None)
        src_crs = CRS.from_wkt(zf.read(prj).decode("utf-8", "ignore")) if prj else CRS.from_epsg(4326)
        reader = shapefile.Reader(
            shp=io.BytesIO(zf.read(shp)),
            shx=io.BytesIO(zf.read(next(n for n in names if n.lower() == (base + ".shx").lower()))),
            dbf=io.BytesIO(zf.read(next(n for n in names if n.lower() == (base + ".dbf").lower()))),
        )
        fields = [f[0] for f in reader.fields[1:]]
        for i, sr in enumerate(reader.shapeRecords()):
            geom = shape(sr.shape.__geo_interface__)
            if not src_crs.equals(CRS.from_epsg(4326)):
                geom = project(geom, src_crs, "EPSG:4326")
            rec = dict(zip(fields, sr.record, strict=False))
            nm = rec.get("name") or rec.get("NAME") or rec.get("Name") or f"Field {i + 1}"
            out.append({"name": str(nm), "geometry": mapping(geom), "properties": rec})
    else:
        raise GeometryError("Supported formats: .geojson, .json, zipped Shapefile (.zip)")
    if not out:
        raise GeometryError("No features found")
    return out


def dissolve(geoms):
    return unary_union(geoms)


def generate_trial_strips(field_geom, direction_deg: float, orientation: str, n_strips: int, control_width_m: float) -> dict:
    """Alternating control/treatment strip-trial design for an on-farm VRA comparison.

    `direction_deg` is the equipment pass-line bearing (compass degrees, clockwise from north).
    `orientation` "parallel" runs the strips along that bearing (the usual case — each strip is one
    driving lane for a full-field pass); "perpendicular" runs them crosswise instead. The field is
    rotated into a local UTM frame so the cut axis aligns with x, sliced into `n_strips` equal-width
    bands (actual width is the field's own extent along the cut axis divided evenly — `control_width_m`
    is the agronomist's target width, the geometry adapts slightly to fit the boundary evenly), clipped
    to the boundary, then rotated and projected back to WGS84. Bands alternate control/treatment
    starting with control. Returns a FeatureCollection with each feature tagged `properties.role`.
    """
    if n_strips < 2:
        raise GeometryError("At least 2 strips are required for a trial")
    utm_geom, crs = to_utm(field_geom)
    origin = (utm_geom.centroid.x, utm_geom.centroid.y)
    strip_run_deg = direction_deg if orientation == "parallel" else (direction_deg + 90) % 360
    cut_axis_deg = (strip_run_deg + 90) % 360
    # Compass bearing -> math angle (CCW from +x/east) is (90 - bearing); rotate by its negative
    # so the cut axis lands on the x-axis, i.e. rotate by (cut_axis_deg - 90) CCW.
    rot_angle = cut_axis_deg - 90
    rotated = _rotate(utm_geom, rot_angle, origin=origin, use_radians=False)
    minx, miny, maxx, maxy = rotated.bounds
    width = maxx - minx
    if width <= 1e-6:
        raise GeometryError("Field has no extent along the chosen direction")
    band_w = width / n_strips
    pad = max(maxy - miny, width) * 0.05 + 1
    features: list[dict] = []
    for i in range(n_strips):
        x0 = minx + i * band_w
        x1 = maxx if i == n_strips - 1 else minx + (i + 1) * band_w
        band = box(x0, miny - pad, x1, maxy + pad)
        clipped = band.intersection(rotated)
        if clipped.is_empty:
            continue
        role = "control" if i % 2 == 0 else "treatment"
        unrot = _rotate(clipped, -rot_angle, origin=origin, use_radians=False)
        wgs = project(unrot, crs, "EPSG:4326")
        geoms = list(wgs.geoms) if hasattr(wgs, "geoms") else [wgs]
        for g in geoms:
            if g.is_empty or g.area <= 0:
                continue
            features.append({
                "type": "Feature",
                "geometry": mapping(g),
                "properties": {"index": i, "role": role, "area_ha": round(area_ha(g), 4)},
            })
    return {"type": "FeatureCollection", "features": features}


def split_by_line(mp: MultiPolygon, line_geojson: dict[str, Any]) -> list[Polygon]:
    """Cuts every polygon of `mp` with a (multi)line; returns the pieces (≥2 when the line really crosses)."""
    from shapely.ops import split

    try:
        line = shape(line_geojson)
    except Exception as e:  # noqa: BLE001
        raise GeometryError(f"Invalid line: {e}") from e
    if line.geom_type not in ("LineString", "MultiLineString") or line.is_empty:
        raise GeometryError("Split needs a LineString")
    pieces: list[Polygon] = []
    for poly in (mp.geoms if isinstance(mp, MultiPolygon) else [mp]):
        parts = split(poly, line)
        pieces.extend(g for g in parts.geoms if isinstance(g, Polygon) and not g.is_empty)
    if len(pieces) < 2:
        raise GeometryError("The line must cross the polygon completely (start and end outside it)")
    return pieces

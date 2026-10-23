"""Geometry helpers: validation, conversion, geodesic area, projection to local UTM."""
import io
import json
import zipfile
from typing import Any

import shapefile  # pyshp
from geoalchemy2.shape import from_shape, to_shape
from pyproj import CRS, Geod, Transformer
from shapely import make_valid
from shapely.geometry import MultiPolygon, Point, Polygon, mapping, shape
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
            out.append({"name": str(props.get("name") or props.get("Name") or f"Field {i + 1}"), "geometry": f.get("geometry")})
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
            out.append({"name": str(nm), "geometry": mapping(geom)})
    else:
        raise GeometryError("Supported formats: .geojson, .json, zipped Shapefile (.zip)")
    if not out:
        raise GeometryError("No features found")
    return out


def dissolve(geoms):
    return unary_union(geoms)

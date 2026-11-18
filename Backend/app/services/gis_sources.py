"""Read GIS data from files and services into one shape: layers of GeoJSON features (WGS84) with every attribute,
their original ids and a typed field list — or, for map services, a tile address to draw.

Files: GeoJSON, KML / KMZ (placemarks, folders as layers, ExtendedData), zipped Shapefile, zipped File Geodatabase
(every feature class and table), GeoPackage, Excel (.xlsx, every sheet) and CSV (points from coordinate columns or
WKT, otherwise an attribute table). Services: ArcGIS REST (FeatureServer / MapServer / a layer / an ArcGIS Online
item), OGC WFS, WMS and WMTS.
"""

from __future__ import annotations

import csv
import io
import ipaddress
import json
import math
import re
import socket
import tempfile
import zipfile
from datetime import date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse
from xml.etree import ElementTree as ET

import httpx
from shapely.geometry import mapping, shape
from shapely.geometry.polygon import LinearRing

MAX_FEATURES = 50_000
FETCH_TIMEOUT = 40
MAX_DOWNLOAD = 80 * 1024 * 1024


class SourceError(ValueError):
    """Something about the file or the service that the user can act on."""


# ------------------------------------------------------------------ helpers


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def field_type(values: list) -> str:
    """integer · double · boolean · date · string, from the values seen (None ignored)."""
    vals = [v for v in values if v is not None and v != ""]
    if not vals:
        return "string"
    if all(isinstance(v, bool) for v in vals):
        return "boolean"
    if all(isinstance(v, int) and not isinstance(v, bool) for v in vals):
        return "integer"
    if all(_num(v) for v in vals):
        return "double"
    if all(isinstance(v, (date, datetime)) for v in vals):
        return "date"
    if all(isinstance(v, str) for v in vals):
        if all(re.fullmatch(r"-?\d+", v.strip()) for v in vals):
            return "integer"
        if all(re.fullmatch(r"-?\d+(\.\d+)?([eE][-+]?\d+)?", v.strip()) for v in vals):
            return "double"
        if all(re.fullmatch(r"\d{4}-\d{2}-\d{2}([T ][\d:.]+Z?)?", v.strip()) for v in vals):
            return "date"
    return "string"


def plain(v: Any) -> Any:
    """A JSON-safe attribute value (dates as ISO text, NaN as null, bytes dropped)."""
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if isinstance(v, bytes):
        return None
    if hasattr(v, "item"):  # numpy scalars
        return plain(v.item())
    return v


def schema_of(features: list[dict], order: list[str] | None = None, types: dict[str, str] | None = None) -> list[dict]:
    names: list[str] = list(order or [])
    for f in features[:2000]:
        for k in f.get("properties") or {}:
            if k not in names:
                names.append(k)
    out = []
    for n in names:
        t = (types or {}).get(n) or field_type([(f.get("properties") or {}).get(n) for f in features[:2000]])
        out.append({"name": n, "type": t, "alias": n, "autofill": False})
    return out


def geom_kind(features: list[dict]) -> str:
    kinds = {((f.get("geometry") or {}).get("type") or "").replace("Multi", "") for f in features if f.get("geometry")}
    kinds.discard("")
    if not kinds:
        return ""
    return kinds.pop() if len(kinds) == 1 else "mixed"


def bbox_of(geom: dict | None) -> tuple[float, float, float, float] | None:
    if not geom:
        return None
    xs: list[float] = []
    ys: list[float] = []

    def walk(c):
        if not c:
            return
        if isinstance(c[0], (int, float)):
            xs.append(float(c[0]))
            ys.append(float(c[1]))
        else:
            for x in c:
                walk(x)

    if geom.get("type") == "GeometryCollection":
        for g in geom.get("geometries", []):
            b = bbox_of(g)
            if b:
                xs.extend([b[0], b[2]])
                ys.extend([b[1], b[3]])
    else:
        walk(geom.get("coordinates"))
    if not xs:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def layer_bbox(features: list[dict]) -> list[float] | None:
    bs = [b for b in (bbox_of(f.get("geometry")) for f in features) if b]
    if not bs:
        return None
    return [min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs)]


def _to_wgs84(features: list[dict], crs) -> list[dict]:
    """Reproject features from `crs` (anything pyproj understands) to WGS84 lon/lat."""
    from pyproj import CRS, Transformer
    from shapely.ops import transform

    if crs is None:
        return features
    src = CRS.from_user_input(crs)
    if src.equals(CRS.from_epsg(4326)):
        return features
    tr = Transformer.from_crs(src, CRS.from_epsg(4326), always_xy=True)
    for f in features:
        if f.get("geometry"):
            f["geometry"] = mapping(transform(tr.transform, shape(f["geometry"])))
    return features


def _layer(name: str, features: list[dict], *, order=None, types=None, id_field: str = "", crs: str = "EPSG:4326") -> dict:
    return {
        "name": name,
        "geometry_type": geom_kind(features),
        "fields": schema_of(features, order, types),
        "features": features,
        "count": len(features),
        "id_field": id_field,
        "crs": crs,
        "bbox": layer_bbox(features),
    }


def summary(layer: dict) -> dict:
    """What the import dialog shows before anything is stored: no geometry, a few sample rows."""
    return {k: v for k, v in layer.items() if k != "features"} | {"sample": [f.get("properties") for f in layer["features"][:5]]}


# ------------------------------------------------------------------ files


def read_file(filename: str, data: bytes, options: dict | None = None) -> dict:
    """{source_type, layers:[layer]} for any supported file."""
    name = filename.lower()
    opts = options or {}
    if name.endswith((".geojson", ".json")):
        return {"source_type": "geojson", "layers": [_geojson(data, Path(filename).stem)]}
    if name.endswith(".kml"):
        return {"source_type": "kml", "layers": _kml(data, Path(filename).stem)}
    if name.endswith(".kmz"):
        return {"source_type": "kmz", "layers": _kmz(data, Path(filename).stem)}
    if name.endswith((".xlsx", ".xlsm")):
        return {"source_type": "xlsx", "layers": _xlsx(data, opts)}
    if name.endswith((".csv", ".txt")):
        return {"source_type": "csv", "layers": [_csv(data, Path(filename).stem, opts)]}
    if name.endswith(".gpkg"):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "data.gpkg"
            p.write_bytes(data)
            return {"source_type": "gpkg", "layers": _ogr(p)}
    if name.endswith(".zip"):
        try:
            zf = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile as e:
            raise SourceError("The zip file cannot be opened") from e
        names = zf.namelist()
        if any(".gdb/" in n.lower() or n.lower().endswith(".gdbtable") for n in names):
            return {"source_type": "gdb", "layers": _gdb(zf)}
        if any(n.lower().endswith(".shp") for n in names):
            return {"source_type": "shapefile", "layers": _shapefiles(zf)}
        if any(n.lower().endswith(".kml") for n in names):
            return {"source_type": "kmz", "layers": _kmz(data, Path(filename).stem)}
        raise SourceError("The zip holds no Shapefile (.shp) or File Geodatabase (.gdb)")
    raise SourceError("Supported files: GeoJSON, KML, KMZ, zipped Shapefile or File Geodatabase, GeoPackage, Excel (.xlsx), CSV")


def _geojson(data: bytes, name: str) -> dict:
    try:
        doc = json.loads(data)
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        raise SourceError("The file is not valid GeoJSON") from e
    if doc.get("type") == "FeatureCollection":
        feats = doc.get("features") or []
    elif doc.get("type") == "Feature":
        feats = [doc]
    else:
        feats = [{"type": "Feature", "geometry": doc, "properties": {}}]
    out = []
    for i, f in enumerate(feats[:MAX_FEATURES]):
        props = {k: plain(v) for k, v in (f.get("properties") or {}).items()}
        fid = f.get("id", props.get("OBJECTID", props.get("id", i + 1)))
        out.append({"id": str(fid), "geometry": f.get("geometry"), "properties": props})
    crs = ((doc.get("crs") or {}).get("properties") or {}).get("name") or "EPSG:4326"
    if crs not in ("EPSG:4326", "urn:ogc:def:crs:OGC:1.3:CRS84", "urn:ogc:def:crs:EPSG::4326"):
        out = _to_wgs84(out, crs)
    return _layer(doc.get("name") or name, out, id_field="id" if any("id" in (f.get("properties") or {}) for f in feats[:5]) else "", crs=str(crs))


# KML ----------------------------------------------------------------


def _kml_coords(text: str | None) -> list[list[float]]:
    out = []
    for tok in (text or "").split():
        parts = tok.split(",")
        if len(parts) >= 2:
            try:
                out.append([float(parts[0]), float(parts[1])])
            except ValueError:
                continue
    return out


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _kml_geom(el) -> dict | None:
    t = _local(el.tag)
    if t == "Point":
        c = _kml_coords(next((x.text for x in el.iter() if _local(x.tag) == "coordinates"), ""))
        return {"type": "Point", "coordinates": c[0]} if c else None
    if t == "LineString":
        c = _kml_coords(next((x.text for x in el.iter() if _local(x.tag) == "coordinates"), ""))
        return {"type": "LineString", "coordinates": c} if len(c) >= 2 else None
    if t == "Polygon":
        rings = []
        for b in el:
            if _local(b.tag) in ("outerBoundaryIs", "innerBoundaryIs"):
                c = _kml_coords(next((x.text for x in b.iter() if _local(x.tag) == "coordinates"), ""))
                if len(c) >= 3:
                    if c[0] != c[-1]:
                        c.append(c[0])
                    rings.insert(0, c) if _local(b.tag) == "outerBoundaryIs" else rings.append(c)
        return {"type": "Polygon", "coordinates": rings} if rings else None
    if t == "MultiGeometry":
        parts = [g for g in (_kml_geom(c) for c in el) if g]
        kinds = {p["type"] for p in parts}
        if len(kinds) == 1 and parts:
            k = kinds.pop()
            if k in ("Point", "LineString", "Polygon"):
                return {"type": f"Multi{k}", "coordinates": [p["coordinates"] for p in parts]}
        return {"type": "GeometryCollection", "geometries": parts} if parts else None
    return None


def _kml_value(v: str | None) -> Any:
    if v is None:
        return None
    s = v.strip()
    if re.fullmatch(r"-?\d+", s) and len(s) < 16:
        return int(s)
    if re.fullmatch(r"-?\d+\.\d+([eE][-+]?\d+)?", s):
        return float(s)
    return s


def _placemark(pm, i: int) -> dict:
    props: dict[str, Any] = {}
    for c in pm:
        t = _local(c.tag)
        if t in ("name", "description") and c.text:
            props[t] = c.text.strip()
        elif t == "ExtendedData":
            for d in c.iter():
                lt = _local(d.tag)
                if lt == "Data":
                    val = next((x.text for x in d if _local(x.tag) == "value"), None)
                    props[d.get("name") or f"field_{len(props)}"] = _kml_value(val)
                elif lt == "SimpleData":
                    props[d.get("name") or f"field_{len(props)}"] = _kml_value(d.text)
    geom = None
    for c in pm:
        geom = _kml_geom(c)
        if geom:
            break
    fid = pm.get("id") or str(props.get("OBJECTID") or props.get("id") or i + 1)
    return {"id": str(fid), "geometry": geom, "properties": props}


def _kml(data: bytes, name: str) -> list[dict]:
    try:
        root = ET.fromstring(data)
    except ET.ParseError as e:
        raise SourceError("The KML file cannot be read") from e
    doc = next((e for e in root.iter() if _local(e.tag) == "Document"), root)
    folders = [f for f in doc if _local(f.tag) == "Folder"]
    layers: list[dict] = []
    loose = [p for p in doc if _local(p.tag) == "Placemark"]
    if loose or not folders:
        pms = loose if folders else [p for p in doc.iter() if _local(p.tag) == "Placemark"]
        title = next((c.text for c in doc if _local(c.tag) == "name" and c.text), None) or name
        layers.append(_layer(title.strip(), [_placemark(p, i) for i, p in enumerate(pms[:MAX_FEATURES])], id_field="id"))
    for f in folders:
        pms = [p for p in f.iter() if _local(p.tag) == "Placemark"]
        if not pms:
            continue
        title = next((c.text for c in f if _local(c.tag) == "name" and c.text), None) or f"Folder {len(layers) + 1}"
        layers.append(_layer(title.strip(), [_placemark(p, i) for i, p in enumerate(pms[:MAX_FEATURES])], id_field="id"))
    if not layers or not any(ly["count"] for ly in layers):
        raise SourceError("The KML file holds no placemarks")
    return [ly for ly in layers if ly["count"]]


def _kmz(data: bytes, name: str) -> list[dict]:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise SourceError("The KMZ file cannot be opened") from e
    kmls = sorted((n for n in zf.namelist() if n.lower().endswith(".kml")), key=lambda n: (n.count("/"), n.lower() != "doc.kml"))
    if not kmls:
        raise SourceError("The KMZ holds no KML document")
    out = []
    for k in kmls:
        try:
            out.extend(_kml(zf.read(k), Path(k).stem if k.lower() != "doc.kml" else name))
        except SourceError:
            continue
    if not out:
        raise SourceError("The KMZ holds no placemarks")
    return out


# Shapefile / GDB / GPKG ---------------------------------------------------

_DBF_TYPES = {"C": "string", "N": "double", "F": "double", "L": "boolean", "D": "date", "M": "string"}


def _shapefiles(zf: zipfile.ZipFile) -> list[dict]:
    import shapefile
    from pyproj import CRS

    names = zf.namelist()
    out = []
    for shp in [n for n in names if n.lower().endswith(".shp") and not n.startswith("__MACOSX")]:
        base = shp[:-4]

        def part(ext: str, base=base) -> bytes | None:
            n = next((x for x in names if x.lower() == (base + ext).lower()), None)
            return zf.read(n) if n else None

        shx, dbf, prj = part(".shx"), part(".dbf"), part(".prj")
        if not shx or not dbf:
            raise SourceError(f"{Path(shp).name}: the .shx and .dbf files must be in the zip too")
        cpg = part(".cpg")
        enc = (cpg.decode("ascii", "ignore").strip() if cpg else "") or "utf-8"
        try:
            r = shapefile.Reader(shp=io.BytesIO(zf.read(shp)), shx=io.BytesIO(shx), dbf=io.BytesIO(dbf), encoding=enc, encodingErrors="replace")
        except Exception as e:  # noqa: BLE001 - pyshp raises plain Exceptions
            raise SourceError(f"{Path(shp).name} cannot be read: {e}") from e
        fields = r.fields[1:]
        order = [f[0] for f in fields]
        types = {f[0]: ("integer" if f[1] == "N" and f[3] == 0 else _DBF_TYPES.get(f[1], "string")) for f in fields}
        feats = []
        for i, sr in enumerate(r.iterShapeRecords()):
            if i >= MAX_FEATURES:
                break
            props = {k: plain(v) for k, v in zip(order, sr.record, strict=False)}
            g = sr.shape.__geo_interface__ if sr.shape.shapeType != 0 else None
            fid = props.get("OBJECTID", props.get("FID", props.get("ID", i)))
            feats.append({"id": str(fid), "geometry": g, "properties": props})
        crs = CRS.from_wkt(prj.decode("utf-8", "ignore")) if prj else None
        feats = _to_wgs84(feats, crs)
        idf = next((k for k in ("OBJECTID", "FID", "ID", "Id") if k in order), "")
        out.append(_layer(Path(shp).stem, feats, order=order, types=types, id_field=idf, crs=crs.to_string() if crs else "EPSG:4326"))
    return out


def _ogr_types(t: str) -> str:
    t = (t or "").lower()
    if "int" in t:
        return "integer"
    if "real" in t or "float" in t or "double" in t:
        return "double"
    if "date" in t:
        return "date"
    if "bool" in t:
        return "boolean"
    return "string"


def _ogr(path: Path, only: str | None = None) -> list[dict]:
    """Every layer (feature classes and tables) of an OGR data source via pyogrio (GDAL)."""
    try:
        import pyogrio
        from pyogrio import raw
    except ImportError as e:
        raise SourceError("Reading this format needs the pyogrio package (GDAL); it installs with the next update") from e
    from shapely import wkb

    try:
        listed = pyogrio.list_layers(str(path))
    except Exception as e:  # noqa: BLE001
        raise SourceError(f"The data cannot be opened: {e}") from e
    out = []
    for name, gtype in listed:
        if only and name != only:
            continue
        info = pyogrio.read_info(str(path), layer=name)
        try:
            meta, fids, geoms, cols = raw.read(str(path), layer=name, return_fids=True, max_features=MAX_FEATURES)
        except Exception as e:  # noqa: BLE001
            raise SourceError(f"{name}: {e}") from e
        names = list(meta["fields"])
        types = {n: _ogr_types(str(t)) for n, t in zip(names, info.get("dtypes", []), strict=False)}
        feats = []
        n = len(fids) if fids is not None else (len(cols[0]) if cols else 0)
        for i in range(n):
            props = {names[j]: plain(cols[j][i]) for j in range(len(names))}
            g = None
            if geoms is not None and geoms[i] is not None:
                try:
                    g = mapping(wkb.loads(bytes(geoms[i])))
                except Exception:  # noqa: BLE001 - a broken shape stays as attributes only
                    g = None
            fid = props.get("OBJECTID", int(fids[i]) if fids is not None else i)
            feats.append({"id": str(fid), "geometry": g, "properties": props})
        crs = meta.get("crs")
        feats = _to_wgs84(feats, crs) if crs else feats
        ly = _layer(name, feats, order=names, types=types, id_field="OBJECTID" if "OBJECTID" in names else "FID", crs=str(crs or "EPSG:4326"))
        ly["is_table"] = gtype is None
        out.append(ly)
    if not out:
        raise SourceError("No layers found")
    return out


def _gdb(zf: zipfile.ZipFile) -> list[dict]:
    with tempfile.TemporaryDirectory() as d:
        for n in zf.namelist():
            if n.endswith("/") or ".." in Path(n).parts:
                continue
            p = Path(d) / n
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(zf.read(n))
        gdb = next((p for p in Path(d).rglob("*.gdb") if p.is_dir()), None)
        if gdb is None:  # the .gdb folder's contents zipped without the folder itself
            tables = next(Path(d).rglob("*.gdbtable"), None)
            gdb = tables.parent if tables else None
        if gdb is None:
            raise SourceError("No File Geodatabase (.gdb folder) in the zip")
        return _ogr(gdb)


# Excel / CSV ---------------------------------------------------------------

_LON = ("lon", "lng", "long", "longitude", "x", "easting", "خط الطول")
_LAT = ("lat", "latitude", "y", "northing", "خط العرض")
_WKT = ("wkt", "geometry", "geom", "shape", "the_geom")


def _guess(cols: list[str], options: tuple) -> str | None:
    low = {c.lower().strip(): c for c in cols}
    for o in options:
        if o in low:
            return low[o]
    return None


def _rows_to_layer(name: str, header: list[str], rows: list[list], opts: dict, sheet: str = "") -> dict:
    from shapely import wkt as _wkt

    header = [str(h).strip() if h not in (None, "") else f"column_{i + 1}" for i, h in enumerate(header)]
    lon = opts.get("lon_field") or _guess(header, _LON)
    lat = opts.get("lat_field") or _guess(header, _LAT)
    wkt_col = opts.get("wkt_field") or _guess(header, _WKT)
    idf = opts.get("id_field") or _guess(header, ("objectid", "id", "fid", "key", "code"))
    feats = []
    for i, r in enumerate(rows[:MAX_FEATURES]):
        props = {h: plain(r[j] if j < len(r) else None) for j, h in enumerate(header)}
        if all(v in (None, "") for v in props.values()):
            continue
        g = None
        if wkt_col and props.get(wkt_col):
            try:
                g = mapping(_wkt.loads(str(props[wkt_col])))
            except Exception:  # noqa: BLE001
                g = None
        elif lon and lat:
            try:
                x, y = float(props[lon]), float(props[lat])
                if -180 <= x <= 180 and -90 <= y <= 90:
                    g = {"type": "Point", "coordinates": [x, y]}
            except (TypeError, ValueError):
                g = None
        feats.append({"id": str(props.get(idf) if idf and props.get(idf) not in (None, "") else i + 1), "geometry": g, "properties": props})
    ly = _layer(name, feats, order=header, id_field=idf or "")
    ly["is_table"] = not any(f["geometry"] for f in feats)
    ly["columns"] = {"lon": lon, "lat": lat, "wkt": wkt_col, "sheet": sheet}
    return ly


def _xlsx(data: bytes, opts: dict) -> list[dict]:
    from openpyxl import load_workbook

    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as e:  # noqa: BLE001
        raise SourceError("The Excel file cannot be opened") from e
    out = []
    for ws in wb.worksheets:
        if opts.get("sheet") and ws.title != opts["sheet"]:
            continue
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        rows = [r for r in rows if any(v not in (None, "") for v in r)]
        if not rows:
            continue
        out.append(_rows_to_layer(ws.title, rows[0], rows[1:], opts, sheet=ws.title))
    if not out:
        raise SourceError("The workbook has no rows")
    return out


def _csv(data: bytes, name: str, opts: dict) -> dict:
    text = data.decode("utf-8-sig", errors="replace")
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = [r for r in csv.reader(io.StringIO(text), dialect) if any(c.strip() for c in r)]
    if not rows:
        raise SourceError("The file has no rows")
    body = [[_kml_value(c) if c != "" else None for c in r] for r in rows[1:]]
    return _rows_to_layer(name, rows[0], body, opts)


# ------------------------------------------------------------------ services


def check_url(url: str, allow_private: bool) -> str:
    u = urlparse(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname:
        raise SourceError("Enter a full http(s) address")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80))
    except socket.gaierror as e:
        raise SourceError(f"{u.hostname} cannot be reached (no network or unknown host)") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            raise SourceError("This address is not allowed")
        if not allow_private and (ip.is_private or ip.is_loopback):
            raise SourceError("Addresses on the local network are not allowed on this server")
    return url.strip()


def _get(url: str, params: dict | None = None, *, as_json: bool = True):
    try:
        with httpx.Client(timeout=FETCH_TIMEOUT, follow_redirects=True, headers={"User-Agent": "AgroSyntra GIS"}) as c:
            r = c.get(url, params=params)
    except httpx.HTTPError as e:
        raise SourceError(f"The service did not answer: {e.__class__.__name__}") from e
    if r.status_code >= 400:
        raise SourceError(f"The service answered {r.status_code}")
    if len(r.content) > MAX_DOWNLOAD:
        raise SourceError("The service sent too much data")
    if not as_json:
        return r
    try:
        doc = r.json()
    except ValueError as e:
        raise SourceError("The service did not return JSON") from e
    if isinstance(doc, dict) and doc.get("error"):
        err = doc["error"]
        raise SourceError(f"The service refused: {err.get('message') if isinstance(err, dict) else err}")
    return doc


def _strip_query(url: str) -> tuple[str, dict]:
    u = urlparse(url)
    q = {k.lower(): v[0] for k, v in parse_qs(u.query).items()}
    return urlunparse(u._replace(query="")), q


def detect(url: str) -> str:
    low = url.lower()
    if "/featureserver" in low or "/mapserver" in low or "/imageserver" in low or "arcgis.com/home/item" in low or "/rest/services" in low:
        return "arcgis"
    _, q = _strip_query(url)
    svc = (q.get("service") or "").lower()
    if svc in ("wfs", "wms", "wmts"):
        return svc
    if "wmts" in low or "{tilematrix}" in low:
        return "wmts"
    if "wfs" in low:
        return "wfs"
    if "wms" in low:
        return "wms"
    return "arcgis" if "arcgis" in low else "wfs"


def inspect_url(url: str, kind: str | None = None, token: str | None = None) -> dict:
    kind = kind or detect(url)
    if kind == "arcgis":
        return {"source_type": "arcgis", **_arcgis_inspect(url, token)}
    if kind == "wfs":
        return {"source_type": "wfs", **_wfs_inspect(url)}
    if kind == "wms":
        return {"source_type": "wms", **_wms_inspect(url)}
    if kind == "wmts":
        return {"source_type": "wmts", **_wmts_inspect(url)}
    raise SourceError("Unknown service type")


# ArcGIS REST ----------------------------------------------------------------

_ESRI_TYPES = {
    "esriFieldTypeOID": "integer",
    "esriFieldTypeInteger": "integer",
    "esriFieldTypeSmallInteger": "integer",
    "esriFieldTypeBigInteger": "integer",
    "esriFieldTypeDouble": "double",
    "esriFieldTypeSingle": "double",
    "esriFieldTypeDate": "date",
    "esriFieldTypeDateOnly": "date",
    "esriFieldTypeString": "string",
    "esriFieldTypeGUID": "string",
    "esriFieldTypeGlobalID": "string",
}
_ESRI_GEOM = {"esriGeometryPoint": "Point", "esriGeometryMultipoint": "Point", "esriGeometryPolyline": "LineString", "esriGeometryPolygon": "Polygon", "esriGeometryEnvelope": "Polygon"}


def _arcgis_base(url: str, token: str | None) -> tuple[str, dict]:
    base, q = _strip_query(url)
    params = {"f": "json"}
    if token or q.get("token"):
        params["token"] = token or q["token"]
    m = re.search(r"arcgis\.com/home/item\.html", url, re.I)
    if m:
        item = q.get("id")
        if not item:
            raise SourceError("The ArcGIS Online item address has no id")
        info = _get(f"https://www.arcgis.com/sharing/rest/content/items/{item}", params)
        if not info.get("url"):
            raise SourceError("This ArcGIS Online item is not a map or feature service")
        base = info["url"]
    return base.rstrip("/"), params


def _arcgis_inspect(url: str, token: str | None) -> dict:
    base, params = _arcgis_base(url, token)
    doc = _get(base, params)
    title = doc.get("name") or doc.get("serviceDescription") or doc.get("mapName") or base.rsplit("/", 2)[-2]
    layers = []
    if "fields" in doc or doc.get("type") in ("Feature Layer", "Table", "Raster Layer", "Group Layer"):  # a single layer
        layers.append(_arcgis_layer_summary(base, doc))
        title = doc.get("name") or title
    else:
        is_map = "/mapserver" in base.lower()
        for ly in (doc.get("layers") or []) + (doc.get("tables") or []):
            if ly.get("subLayerIds"):
                continue  # group layers: their children are listed too
            info = {"id": ly.get("id"), "name": ly.get("name"), "geometryType": ly.get("geometryType"), "type": ly.get("type") or ("Table" if ly in (doc.get("tables") or []) else "Feature Layer")}
            layers.append(_arcgis_layer_summary(f"{base}/{ly.get('id')}", info, light=True))
        if is_map:
            layers.insert(0, {"id": "__image__", "name": f"{title} (map image)", "kind": "raster", "url": base, "geometry_type": "", "fields": []})
    if not layers:
        raise SourceError("The service lists no layers")
    return {"title": title, "url": base, "layers": layers}


def _arcgis_layer_summary(url: str, doc: dict, light: bool = False) -> dict:
    gt = _ESRI_GEOM.get(doc.get("geometryType") or "", "")
    fields = [{"name": f["name"], "alias": f.get("alias") or f["name"], "type": _ESRI_TYPES.get(f.get("type"), "string"), "autofill": False} for f in (doc.get("fields") or [])]
    return {
        "id": str(doc.get("id", url.rsplit("/", 1)[-1])),
        "name": doc.get("name") or "Layer",
        "url": url,
        "geometry_type": gt,
        "kind": "table" if (doc.get("type") == "Table" or not doc.get("geometryType")) and not light else ("vector" if gt else "table"),
        "fields": fields,
        "id_field": doc.get("objectIdField") or next((f["name"] for f in doc.get("fields") or [] if f.get("type") == "esriFieldTypeOID"), ""),
    }


def _esri_to_geojson(g: dict | None) -> dict | None:
    if not g:
        return None
    if "x" in g and "y" in g:
        return {"type": "Point", "coordinates": [g["x"], g["y"]]} if g["x"] is not None else None
    if "points" in g:
        return {"type": "MultiPoint", "coordinates": g["points"]}
    if "paths" in g:
        p = g["paths"]
        return {"type": "LineString", "coordinates": p[0]} if len(p) == 1 else {"type": "MultiLineString", "coordinates": p}
    if "rings" in g:
        polys: list[list] = []
        holes = []
        for ring in g["rings"]:
            if len(ring) < 4:
                continue
            (holes if LinearRing(ring).is_ccw else polys).append(ring)  # Esri: outer rings clockwise
        polys = [[r] for r in polys]
        for h in holes:
            from shapely.geometry import Polygon

            host = next((p for p in polys if Polygon(p[0]).contains(Polygon(h).representative_point())), None)
            (host.append(h) if host else polys.append([h]))
        if not polys:
            return None
        return {"type": "Polygon", "coordinates": polys[0]} if len(polys) == 1 else {"type": "MultiPolygon", "coordinates": polys}
    return None


def arcgis_features(url: str, token: str | None = None, where: str = "1=1") -> dict:
    base, params = _arcgis_base(url, token)
    info = _get(base, params)
    summary_ = _arcgis_layer_summary(base, info)
    page = int(info.get("maxRecordCount") or 1000)
    feats: list[dict] = []
    offset = 0
    oid = summary_["id_field"]
    while len(feats) < MAX_FEATURES:
        q = {**params, "where": where, "outFields": "*", "outSR": 4326, "returnGeometry": "true", "resultOffset": offset, "resultRecordCount": page, "f": "json"}
        if oid:
            q["orderByFields"] = oid
        doc = _get(f"{base}/query", q)
        batch = doc.get("features") or []
        for f in batch:
            props = {k: plain(v) for k, v in (f.get("attributes") or {}).items()}
            for fld in summary_["fields"]:
                if fld["type"] == "date" and isinstance(props.get(fld["name"]), (int, float)):
                    props[fld["name"]] = datetime.utcfromtimestamp(props[fld["name"]] / 1000).isoformat()  # noqa: DTZ004 - epoch ms
            feats.append({"id": str(props.get(oid, len(feats) + 1)), "geometry": _esri_to_geojson(f.get("geometry")), "properties": props})
        if not batch or not (doc.get("exceededTransferLimit") or len(batch) >= page):
            break
        offset += len(batch)
        if not info.get("advancedQueryCapabilities", {}).get("supportsPagination", True):
            break
    order = [f["name"] for f in summary_["fields"]]
    types = {f["name"]: f["type"] for f in summary_["fields"]}
    ly = _layer(info.get("name") or "Layer", feats, order=order, types=types, id_field=oid)
    for f in ly["fields"]:
        f["alias"] = next((x["alias"] for x in summary_["fields"] if x["name"] == f["name"]), f["name"])
    ly["is_table"] = summary_["kind"] == "table"
    return ly


def arcgis_image_tiles(url: str, token: str | None = None) -> str:
    base, params = _arcgis_base(url, token)
    q = {"bbox": "__BBOX__", "bboxSR": 3857, "imageSR": 3857, "size": "256,256", "format": "png32", "transparent": "true", "f": "image"}
    if params.get("token"):
        q["token"] = params["token"]
    return f"{base}/export?{urlencode(q)}".replace("__BBOX__", "{bbox-epsg-3857}")


# OGC ----------------------------------------------------------------------


def _caps(url: str, service: str, version: str) -> ET.Element:
    base, _ = _strip_query(url)
    r = _get(base, {"SERVICE": service, "REQUEST": "GetCapabilities", "VERSION": version}, as_json=False)
    try:
        return ET.fromstring(r.content)
    except ET.ParseError as e:
        raise SourceError(f"The {service} capabilities cannot be read") from e


def _first(el: ET.Element, name: str) -> str:
    x = next((c for c in el if _local(c.tag) == name), None)
    return (x.text or "").strip() if x is not None and x.text else ""


def _wfs_inspect(url: str) -> dict:
    root = _caps(url, "WFS", "2.0.0")
    layers = []
    for ft in (e for e in root.iter() if _local(e.tag) == "FeatureType"):
        name = _first(ft, "Name")
        if name:
            layers.append({"id": name, "name": _first(ft, "Title") or name, "kind": "vector", "geometry_type": "", "fields": []})
    if not layers:
        raise SourceError("The WFS lists no feature types")
    title = next((_first(e, "Title") for e in root.iter() if _local(e.tag) == "ServiceIdentification"), "") or "WFS"
    return {"title": title, "url": _strip_query(url)[0], "layers": layers}


def wfs_features(url: str, type_name: str) -> dict:
    base, _ = _strip_query(url)
    last: Exception | None = None
    for fmt in ("application/json", "json", "application/geo+json", "geojson"):
        for ver, key, count in (("2.0.0", "typeNames", "count"), ("1.1.0", "typeName", "maxFeatures")):
            try:
                doc = _get(base, {"SERVICE": "WFS", "REQUEST": "GetFeature", "VERSION": ver, key: type_name, "outputFormat": fmt, "srsName": "EPSG:4326", count: MAX_FEATURES})
                if isinstance(doc, dict) and doc.get("type") == "FeatureCollection":
                    ly = _geojson(json.dumps(doc).encode(), type_name)
                    # some servers answer EPSG:4326 as lat, lon: put it right when latitudes come out of range
                    if _looks_swapped(ly):
                        for f in ly["features"]:
                            f["geometry"] = _swap(f["geometry"])
                        ly["bbox"] = layer_bbox(ly["features"])
                    ly["name"] = type_name.split(":")[-1]
                    return ly
            except SourceError as e:
                last = e
    raise SourceError(f"The WFS does not return GeoJSON for {type_name}" + (f" ({last})" if last else ""))


def _looks_swapped(ly: dict) -> bool:
    b = ly["bbox"]
    return bool(b) and (b[1] < -90 or b[3] > 90)


def _swap(g: dict | None) -> dict | None:
    if not g:
        return g

    def sw(c):
        return [c[1], c[0], *c[2:]] if c and isinstance(c[0], (int, float)) else [sw(x) for x in c]

    return {**g, "coordinates": sw(g.get("coordinates"))}


def _wms_inspect(url: str) -> dict:
    root = _caps(url, "WMS", "1.3.0")
    layers = []
    for ly in (e for e in root.iter() if _local(e.tag) == "Layer"):
        name = _first(ly, "Name")
        if name:
            layers.append({"id": name, "name": _first(ly, "Title") or name, "kind": "raster", "geometry_type": "", "fields": [], "queryable": ly.get("queryable") == "1"})
    if not layers:
        raise SourceError("The WMS lists no layers")
    title = next((_first(e, "Title") for e in root.iter() if _local(e.tag) == "Service"), "") or "WMS"
    return {"title": title, "url": _strip_query(url)[0], "layers": layers}


def wms_tiles(url: str, layer: str) -> str:
    base, _ = _strip_query(url)
    q = {
        "SERVICE": "WMS",
        "REQUEST": "GetMap",
        "VERSION": "1.3.0",
        "LAYERS": layer,
        "STYLES": "",
        "FORMAT": "image/png",
        "TRANSPARENT": "true",
        "CRS": "EPSG:3857",
        "WIDTH": 256,
        "HEIGHT": 256,
        "BBOX": "__BBOX__",
    }
    return f"{base}?{urlencode(q)}".replace("__BBOX__", "{bbox-epsg-3857}")


def _wmts_inspect(url: str) -> dict:
    if "{z}" in url.lower() or "{tilematrix}" in url.lower():  # already a tile template
        t = re.sub(r"\{TileMatrix\}", "{z}", re.sub(r"\{TileRow\}", "{y}", re.sub(r"\{TileCol\}", "{x}", url, flags=re.I), flags=re.I), flags=re.I)
        return {"title": "Tiles", "url": url, "layers": [{"id": "tiles", "name": "Tiles", "kind": "raster", "geometry_type": "", "fields": [], "template": t}]}
    root = _caps(url, "WMTS", "1.0.0")
    sets: dict[str, bool] = {}
    for tms in (e for e in root.iter() if _local(e.tag) == "TileMatrixSet" and any(_local(c.tag) == "TileMatrix" for c in e)):
        ident = _first(tms, "Identifier")
        crs = _first(tms, "SupportedCRS")
        sets[ident] = "3857" in crs or "900913" in crs or ident.lower() in ("googlemapscompatible", "webmercatorquad")
    layers = []
    base, _ = _strip_query(url)
    for ly in (e for e in root.iter() if _local(e.tag) == "Layer" and any(_local(c.tag) == "TileMatrixSetLink" for c in e)):
        ident = _first(ly, "Identifier")
        links = [_first(lnk, "TileMatrixSet") for lnk in ly if _local(lnk.tag) == "TileMatrixSetLink"]
        tms = next((s for s in links if sets.get(s)), None)
        if not ident or not tms:
            continue
        style = next((_first(s, "Identifier") for s in ly if _local(s.tag) == "Style"), "default") or "default"
        res = next((r for r in ly if _local(r.tag) == "ResourceURL" and r.get("resourceType") == "tile"), None)
        if res is not None:
            t = res.get("template", "")
        else:
            fmt = _first(ly, "Format") or "image/png"
            t = (
                f"{base}?"
                + urlencode({"SERVICE": "WMTS", "REQUEST": "GetTile", "VERSION": "1.0.0", "LAYER": ident, "STYLE": style, "FORMAT": fmt, "TILEMATRIXSET": tms})
                + "&TILEMATRIX={TileMatrix}&TILEROW={TileRow}&TILECOL={TileCol}"
            )
        t = (
            t.replace("{Style}", style)
            .replace("{style}", style)
            .replace("{TileMatrixSet}", tms)
            .replace("{tilematrixset}", tms)
            .replace("{TileMatrix}", "{z}")
            .replace("{TileRow}", "{y}")
            .replace("{TileCol}", "{x}")
        )
        layers.append({"id": ident, "name": _first(ly, "Title") or ident, "kind": "raster", "geometry_type": "", "fields": [], "template": t})
    if not layers:
        raise SourceError("The WMTS has no layer in Web Mercator (EPSG:3857) tiles")
    return {"title": "WMTS", "url": base, "layers": layers}

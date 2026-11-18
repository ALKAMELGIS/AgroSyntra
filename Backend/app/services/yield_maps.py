"""Yield-monitor data → cleaned yield map → yield report (OneSoil "Yield analysis").

Input: the per-pass points a combine logs (zipped Shapefile, GeoJSON or CSV with lat/lon). Cleaning follows the usual
yield-monitor practice (Sudduth & Drummond 2007; Lyle et al. 2014), in this order:
  1. invalid values (missing, ≤ 0)               4. global outliers (Tukey fences, 3 × IQR)
  2. outside the field boundary (minus 3 m)      5. local outliers (vs. the 30 m neighbourhood median)
  3. abnormal speed (stops, turns, Tukey on speed)
The clean points are gridded at 10 m (median per cell), small gaps are filled from neighbours and the grid is lightly
smoothed. Everything is reported in t/ha.
"""

from __future__ import annotations

import csv
import io
import json
import re
import warnings
import zipfile
from dataclasses import dataclass
from types import SimpleNamespace

import numpy as np
import shapefile
from affine import Affine
from pyproj import CRS
from rasterio.features import geometry_mask
from shapely.geometry import mapping, shape

from app.core.errors import BadRequest
from app.services import geo, indices

CELL = 10.0
YIELD_RAMP = ["#B42318", "#F04438", "#F79009", "#FDB022", "#FEE08B", "#D9EF8B", "#A6D96A", "#32D583", "#039855", "#05603A"]
MAX_POINTS = 1_500_000

# Column-name hints used by John Deere, Case IH / New Holland, Trimble, Ag Leader, Climate exports.
# (Shapefile truncates names to 10 characters: "Yld_Mass_Dry" → "Yld_Mass_D"; mass is preferred over volume.)
_YIELD_HINTS = [r"^yld_?mass_?d", r"^dry_?yield", r"^yield_?dry", r"dry.*yield", r"^yld_?mass", r"^yld_?vol_?d", r"^yld_?vol", r"^yield$", r"^yld$", r"yield", r"^yld", r"ertrag", r"rendimiento", r"rendement"]
_SPEED_HINTS = [r"^speed", r"^spd", r"velocity", r"ground_?speed", r"^vel"]
_MOIST_HINTS = [r"moist", r"humid", r"^h2o"]
_LON_HINTS = [r"^lon", r"^lng", r"^long", r"^x$", r"easting", r"longitude"]
_LAT_HINTS = [r"^lat", r"^y$", r"northing", r"latitude"]


def _match(names: list[str], hints: list[str]) -> str | None:
    low = {n: n.lower().strip() for n in names}
    for h in hints:
        for n, lo in low.items():
            if re.search(h, lo):
                return n
    return None


@dataclass
class Points:
    lon: np.ndarray
    lat: np.ndarray
    cols: dict[str, np.ndarray]  # numeric columns only (NaN where empty)


def _numeric(vals: list) -> np.ndarray | None:
    out = np.full(len(vals), np.nan, np.float64)
    ok = 0
    for i, v in enumerate(vals):
        if v is None or v == "":
            continue
        try:
            out[i] = float(str(v).replace(",", ".")) if not isinstance(v, (int, float)) else float(v)
            ok += 1
        except ValueError:
            continue
    return out if ok >= max(1, 0.5 * sum(1 for v in vals if v not in (None, ""))) else None


def read_points(filename: str, data: bytes) -> Points:
    name = filename.lower()
    if name.endswith(".zip"):
        return _read_shp(data)
    if name.endswith((".geojson", ".json")):
        return _read_geojson(data)
    if name.endswith((".csv", ".txt")):
        return _read_csv(data)
    raise BadRequest("Supported yield files: zipped Shapefile (.zip), GeoJSON or CSV with latitude/longitude columns")


def _finish(lon: list | np.ndarray, lat: list | np.ndarray, records: dict[str, list]) -> Points:
    lon_a, lat_a = np.asarray(lon, np.float64), np.asarray(lat, np.float64)
    if lon_a.size == 0:
        raise BadRequest("The file contains no points")
    if lon_a.size > MAX_POINTS:
        raise BadRequest(f"Too many points ({lon_a.size:,}); split the file by field")
    cols = {}
    for k, v in records.items():
        a = _numeric(v)
        if a is not None:
            cols[k] = a
    return Points(lon_a, lat_a, cols)


def _read_shp(data: bytes) -> Points:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise BadRequest("Invalid zip file") from e
    names = zf.namelist()
    shp = next((n for n in names if n.lower().endswith(".shp")), None)
    if not shp:
        raise BadRequest("The zip contains no .shp file")
    base = shp[:-4].lower()
    pick = lambda ext: next((n for n in names if n.lower() == base + ext), None)  # noqa: E731
    if not pick(".dbf"):
        raise BadRequest("The Shapefile has no .dbf attribute table")
    prj = pick(".prj")
    src = CRS.from_wkt(zf.read(prj).decode("utf-8", "ignore")) if prj else CRS.from_epsg(4326)
    r = shapefile.Reader(shp=io.BytesIO(zf.read(shp)), shx=io.BytesIO(zf.read(pick(".shx"))) if pick(".shx") else None, dbf=io.BytesIO(zf.read(pick(".dbf"))))
    fields = [f[0] for f in r.fields[1:]]
    xs, ys = [], []
    recs: dict[str, list] = {f: [] for f in fields}
    for sr in r.iterShapeRecords():
        g = sr.shape
        if g.shapeType == 0 or not g.points:
            continue
        if g.shapeType in (1, 11, 21):
            x, y = g.points[0][:2]
        else:  # polygons / lines from some monitors: use the centre
            c = shape(g.__geo_interface__).centroid
            x, y = c.x, c.y
        xs.append(x)
        ys.append(y)
        for f, v in zip(fields, sr.record, strict=False):
            recs[f].append(v)
    if not src.equals(CRS.from_epsg(4326)) and xs:
        from pyproj import Transformer

        xs, ys = Transformer.from_crs(src, "EPSG:4326", always_xy=True).transform(np.asarray(xs), np.asarray(ys))
    return _finish(xs, ys, recs)


def _read_geojson(data: bytes) -> Points:
    try:
        doc = json.loads(data)
    except json.JSONDecodeError as e:
        raise BadRequest("File is not valid JSON") from e
    feats = doc.get("features") or []
    xs, ys = [], []
    recs: dict[str, list] = {}
    for f in feats:
        g = f.get("geometry") or {}
        if not g:
            continue
        if g.get("type") == "Point":
            x, y = g["coordinates"][:2]
        else:
            c = shape(g).centroid
            x, y = c.x, c.y
        i = len(xs)
        xs.append(x)
        ys.append(y)
        for k, v in (f.get("properties") or {}).items():
            recs.setdefault(k, [None] * i).append(v)
        for k in recs:
            if len(recs[k]) < i + 1:
                recs[k].append(None)
    return _finish(xs, ys, recs)


def _read_csv(data: bytes) -> Points:
    text = data.decode("utf-8-sig", "ignore")
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    rows = list(csv.reader(io.StringIO(text), dialect))
    if len(rows) < 2:
        raise BadRequest("The CSV has no data rows")
    head = [h.strip() for h in rows[0]]
    lon_c, lat_c = _match(head, _LON_HINTS), _match(head, _LAT_HINTS)
    if not lon_c or not lat_c:
        raise BadRequest("The CSV needs longitude and latitude columns (e.g. 'Longitude', 'Latitude')")
    cols = {h: [r[i] if i < len(r) else None for r in rows[1:]] for i, h in enumerate(head)}
    lon, lat = _numeric(cols.pop(lon_c)), _numeric(cols.pop(lat_c))
    if lon is None or lat is None:
        raise BadRequest("Longitude/latitude columns are not numeric")
    ok = np.isfinite(lon) & np.isfinite(lat)
    cols = {k: [v for v, m in zip(vals, ok, strict=False) if m] for k, vals in cols.items()}
    return _finish(lon[ok], lat[ok], cols)


def describe(p: Points, field_geom) -> dict:
    """Preview: columns with stats, detected yield/speed/moisture columns and unit, share of points inside the field."""
    names = list(p.cols)
    ycol = _match(names, _YIELD_HINTS)
    if ycol is None:
        ycol = max(names, key=lambda n: np.nanstd(p.cols[n]) if np.isfinite(p.cols[n]).any() else -1, default=None)
    cols = []
    for n, a in p.cols.items():
        f = a[np.isfinite(a)]
        cols.append({"name": n, "min": float(f.min()) if f.size else None, "max": float(f.max()) if f.size else None, "median": float(np.median(f)) if f.size else None, "valid": int(f.size)})
    gp, crs = geo.to_utm(field_geom)
    inside = _inside_mask(p, gp, crs, buffer_m=0)
    return {
        "n_points": int(p.lon.size),
        "columns": cols,
        "yield_column": ycol,
        "unit": guess_unit(p.cols.get(ycol), ycol) if ycol else "t/ha",
        "speed_column": _match(names, _SPEED_HINTS),
        "moisture_column": _match(names, _MOIST_HINTS),
        "inside_pct": round(100 * float(inside.mean()), 1),
    }


def guess_unit(values: np.ndarray | None, colname: str | None) -> str:
    n = (colname or "").lower()
    if "bu" in n or "vol" in n:
        return "bu/ac"
    if values is None:
        return "t/ha"
    f = values[np.isfinite(values) & (values > 0)]
    if not f.size:
        return "t/ha"
    m = float(np.median(f))
    return "kg/ha" if m > 300 else "t/ha"


# bushel weights (kg) for bu/ac conversion
BUSHEL_KG = {"corn": 25.40, "maize": 25.40, "sorghum": 25.40, "wheat": 27.22, "soy": 27.22, "soybean": 27.22, "barley": 21.77, "oat": 14.51, "rice": 20.41}


def to_t_ha(values: np.ndarray, unit: str, crop: str = "") -> np.ndarray:
    if unit == "t/ha":
        return values
    if unit == "kg/ha":
        return values / 1000.0
    if unit == "bu/ac":
        kg = next((v for k, v in BUSHEL_KG.items() if k in crop.lower()), 25.40)
        return values * kg / 1000.0 / 0.404686
    if unit == "t/ac":
        return values / 0.404686
    raise BadRequest(f"Unknown unit '{unit}'")


def _inside_mask(p: Points, gp, crs, buffer_m: float) -> np.ndarray:
    from pyproj import Transformer
    from shapely import contains_xy

    x, y = Transformer.from_crs("EPSG:4326", crs, always_xy=True).transform(p.lon, p.lat)
    poly = gp.buffer(-buffer_m) if buffer_m else gp
    if poly.is_empty:
        poly = gp
    return np.asarray(contains_xy(poly, x, y), bool)


def _tukey(a: np.ndarray, k: float) -> tuple[float, float]:
    q1, q3 = np.nanpercentile(a, [25, 75])
    iqr = q3 - q1
    return q1 - k * iqr, q3 + k * iqr


def clean_and_grid(p: Points, field_geom, yield_column: str, unit: str, crop: str = "", speed_column: str | None = None) -> dict:
    if yield_column not in p.cols:
        raise BadRequest(f"Column '{yield_column}' is not a numeric column of this file")
    from pyproj import Transformer

    gp, crs = geo.to_utm(field_geom)
    y = to_t_ha(p.cols[yield_column].astype(np.float64), unit, crop)
    x_m, y_m = Transformer.from_crs("EPSG:4326", crs, always_xy=True).transform(p.lon, p.lat)
    n = y.size
    keep = np.ones(n, bool)
    removed: dict[str, int] = {}

    def drop(name: str, bad: np.ndarray) -> None:
        bad = bad & keep
        removed[name] = int(bad.sum())
        keep[bad] = False

    drop("invalid", ~np.isfinite(y) | (y <= 0) | ~np.isfinite(x_m) | ~np.isfinite(y_m))
    drop("outside_field", ~_inside_mask(p, gp, crs, buffer_m=3))
    if speed_column and speed_column in p.cols:
        s = p.cols[speed_column]
        ok = np.isfinite(s) & keep
        if ok.sum() > 20:
            lo, hi = _tukey(s[ok], 1.5)
            drop("speed", ~np.isfinite(s) | (s < max(lo, 0.5 if np.nanmedian(s[ok]) > 2 else 0.1)) | (s > hi))
        else:
            removed["speed"] = 0
    else:
        removed["speed"] = 0
    if keep.sum() < 20:
        raise BadRequest(f"Only {int(keep.sum())} usable points after cleaning — check the yield column, unit and that the file belongs to this field")
    lo, hi = _tukey(y[keep], 3.0)
    med = float(np.median(y[keep]))
    drop("global_outlier", (y < max(lo, 0.05 * med)) | (y > min(hi, 4 * med)))

    # grid geometry (10 m, field UTM)
    minx, miny, maxx, maxy = gp.bounds
    minx, maxy = np.floor(minx / CELL) * CELL - CELL, np.ceil(maxy / CELL) * CELL + CELL
    w = int(np.ceil((maxx - minx) / CELL)) + 2
    h = int(np.ceil((maxy - miny) / CELL)) + 2
    transform = Affine(CELL, 0, minx, 0, -CELL, maxy)
    col = np.clip(((x_m - minx) / CELL).astype(int), 0, w - 1)
    row = np.clip(((maxy - y_m) / CELL).astype(int), 0, h - 1)

    def cell_median(mask: np.ndarray) -> np.ndarray:
        g = np.full((h, w), np.nan, np.float32)
        idx = row[mask] * w + col[mask]
        vals = y[mask]
        order = np.argsort(idx, kind="stable")
        idx, vals = idx[order], vals[order]
        uniq, start = np.unique(idx, return_index=True)
        ends = np.append(start[1:], idx.size)
        for u, s0, e0 in zip(uniq, start, ends, strict=False):
            g.flat[u] = np.median(vals[s0:e0])
        return g

    # local outliers: compare each point with the 3×3-cell (≈30 m) neighbourhood median
    g0 = cell_median(keep)
    pad = np.pad(g0, 1, constant_values=np.nan)
    stack = np.stack([pad[dr : dr + h, dc : dc + w] for dr in range(3) for dc in range(3)])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        local = np.nanmedian(stack, axis=0)
    resid = y - local[row, col]
    r = resid[keep & np.isfinite(resid)]
    sigma = 1.4826 * float(np.median(np.abs(r - np.median(r)))) if r.size else 0.0
    if sigma > 0:
        drop("local_outlier", np.isfinite(resid) & (np.abs(resid) > 3.0 * sigma))
    else:
        removed["local_outlier"] = 0

    grid = cell_median(keep)
    inside = geometry_mask([mapping(gp)], (h, w), transform, invert=True, all_touched=False)
    # fill gaps up to ~3 cells from data, then light 3×3 smoothing
    measured = np.isfinite(grid)
    filled = grid.copy()
    for _ in range(3):
        gap = ~np.isfinite(filled)
        if not gap.any():
            break
        pd = np.pad(filled, 1, constant_values=np.nan)
        nb = np.stack([pd[:-2, 1:-1], pd[2:, 1:-1], pd[1:-1, :-2], pd[1:-1, 2:], pd[:-2, :-2], pd[:-2, 2:], pd[2:, :-2], pd[2:, 2:]])
        cnt = np.isfinite(nb).sum(0)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            m = np.nanmean(nb, axis=0)
        filled = np.where(gap & (cnt >= 2), m, filled)
    pd = np.pad(filled, 1, constant_values=np.nan)
    nb = np.stack([pd[dr : dr + h, dc : dc + w] for dr in range(3) for dc in range(3)])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        smooth = np.where(np.isfinite(filled), np.nanmean(nb, axis=0), np.nan).astype(np.float32)
    smooth[~inside] = np.nan
    valid = np.isfinite(smooth)
    if valid.sum() < 3:
        raise BadRequest("The cleaned points don't cover the field — is this the right field?")

    vals = smooth[valid]
    cell_ha = CELL * CELL / 10_000
    field_ha = float(inside.sum()) * cell_ha
    stats = {
        "mean_t_ha": round(float(vals.mean()), 3),
        "median_t_ha": round(float(np.median(vals)), 3),
        "p10_t_ha": round(float(np.percentile(vals, 10)), 3),
        "p90_t_ha": round(float(np.percentile(vals, 90)), 3),
        "min_t_ha": round(float(vals.min()), 3),
        "max_t_ha": round(float(vals.max()), 3),
        "cv_pct": round(float(vals.std() / vals.mean() * 100), 1) if vals.mean() else None,
        "coverage_pct": round(100 * float(valid.sum()) / max(int(inside.sum()), 1), 1),
        "measured_cells_pct": round(100 * float((measured & inside).sum()) / max(int(inside.sum()), 1), 1),
        "area_ha": round(field_ha, 2),
        "total_t": round(float(vals.mean()) * field_ha, 1),
        "points_raw": int(n),
        "points_clean": int(keep.sum()),
        "removed": removed,
    }
    vmin, vmax = float(np.percentile(vals, 3)), float(np.percentile(vals, 97))
    st = SimpleNamespace(valid=valid, inside=inside, transform=transform, geom_proj=gp)
    png = indices.render_smooth(np.where(valid, smooth, 0).astype(np.float32), st, YIELD_RAMP, vmin, vmax, upscale=4)
    return {"grid": smooth, "transform": transform, "crs": crs, "stats": stats, "png": png, "range": [round(vmin, 3), round(vmax, 3)], "corners": indices.corners(transform, smooth.shape, crs)}


def pack_grid(grid: np.ndarray, transform: Affine, crs) -> bytes:
    buf = io.BytesIO()
    np.savez_compressed(buf, grid=grid.astype(np.float32), transform=np.array(transform[:6], np.float64), epsg=np.array([crs.to_epsg()]))
    return buf.getvalue()


def unpack_grid(data: bytes) -> tuple[np.ndarray, Affine, CRS]:
    z = np.load(io.BytesIO(data))
    return z["grid"], Affine(*z["transform"]), CRS.from_epsg(int(z["epsg"][0]))


def geotiff(grid: np.ndarray, transform: Affine, crs, units: str = "t/ha", source: str = "AgroSyntra cleaned yield map") -> bytes:
    import rasterio

    with rasterio.MemoryFile() as mf:
        with mf.open(driver="GTiff", width=grid.shape[1], height=grid.shape[0], count=1, dtype="float32", crs=crs, transform=transform, nodata=-9999, compress="deflate") as ds:
            ds.write(np.where(np.isfinite(grid), grid, -9999).astype(np.float32), 1)
            ds.update_tags(units=units, source=source)
        return mf.read()


def _mean_in(grid: np.ndarray, transform: Affine, crs, geom4326) -> tuple[float | None, float, int]:
    g = geo.project(geom4326, "EPSG:4326", crs)
    m = geometry_mask([mapping(g)], grid.shape, transform, invert=True, all_touched=False) & np.isfinite(grid)
    k = int(m.sum())
    return (float(grid[m].mean()) if k else None), k * CELL * CELL / 10_000, k


def report(grid: np.ndarray, transform: Affine, crs, field_mean: float, zones: list[dict] | None, rx: dict | None) -> dict:
    """Yield by productivity zone, by applied rate, and the strip-trial result (treatment vs control)."""
    out: dict = {"zones": [], "rates": [], "trial": None}
    if zones:
        for z in zones:
            mean, ha, _ = _mean_in(grid, transform, crs, z["geom"])
            out["zones"].append(
                {
                    "zone_class": z["zone_class"],
                    "name": z.get("name") or f"Zone {z['zone_class']}",
                    "area_ha": round(ha, 2),
                    "mean_t_ha": round(mean, 3) if mean is not None else None,
                    "vs_field_pct": round((mean / field_mean - 1) * 100, 1) if mean and field_mean else None,
                    "total_t": round(mean * ha, 1) if mean is not None else None,
                }
            )
    if rx and zones:
        prod = (rx.get("products") or [{}])[0]
        rates = prod.get("rates") or {}
        for zrow in out["zones"]:
            r = rates.get(str(zrow["zone_class"]))
            if r is not None and zrow["mean_t_ha"] is not None:
                out["rates"].append({"zone_class": zrow["zone_class"], "rate": float(r), "unit": prod.get("unit", ""), "mean_t_ha": zrow["mean_t_ha"], "area_ha": zrow["area_ha"]})
        out["product"] = {"name": prod.get("name", ""), "unit": prod.get("unit", ""), "standard_rate": prod.get("standard_rate")}
        trial = rx.get("trial_geojson")
        if trial and trial.get("features"):
            ctrl = [f for f in trial["features"] if (f.get("properties") or {}).get("role") == "control"]
            treat = [f for f in trial["features"] if (f.get("properties") or {}).get("role") != "control"]
            if ctrl and treat:
                from shapely.ops import unary_union

                cu = unary_union([shape(f["geometry"]) for f in ctrl])
                tu = unary_union([shape(f["geometry"]) for f in treat])
                cm, cha, ck = _mean_in(grid, transform, crs, cu)
                tm, tha, tk = _mean_in(grid, transform, crs, tu)
                per_zone = []
                for z in zones:
                    zg = z["geom"]
                    zc, _, nc = _mean_in(grid, transform, crs, zg.intersection(cu)) if zg.intersects(cu) else (None, 0, 0)
                    zt, _, nt = _mean_in(grid, transform, crs, zg.intersection(tu)) if zg.intersects(tu) else (None, 0, 0)
                    if zc is not None and zt is not None and nc >= 3 and nt >= 3:
                        per_zone.append(
                            {"zone_class": z["zone_class"], "control_t_ha": round(zc, 3), "vra_t_ha": round(zt, 3), "diff_t_ha": round(zt - zc, 3), "diff_pct": round((zt / zc - 1) * 100, 1) if zc else None}
                        )
                if cm is not None and tm is not None:
                    out["trial"] = {
                        "control_t_ha": round(cm, 3),
                        "vra_t_ha": round(tm, 3),
                        "diff_t_ha": round(tm - cm, 3),
                        "diff_pct": round((tm / cm - 1) * 100, 1) if cm else None,
                        "control_ha": round(cha, 2),
                        "vra_ha": round(tha, 2),
                        "reliable": ck >= 30 and tk >= 30,
                        "per_zone": per_zone,
                    }
    return out


# How a crop's harvest is carried, for the yield card: grain in sacks, grass hay and legume hay in small square bales
# (golden / green), vegetables and fruit in crates, dates in cartons. Unknown crops: sacks.
LOAD_KIND = {
    "rhodes grass": "grass",
    "alfalfa": "legume",
    "berseem": "legume",
    "tomato": "veg",
    "cucumber": "veg",
    "potato": "veg",
    "onion": "veg",
    "citrus": "veg",
    "mango": "veg",
    "olive": "veg",
    "date palm": "dates",
}
_LOAD_WORDS = (
    ("grass", ("rhodes", "sudan grass", "sudangrass", "grass hay", "رودس", "حشيشة", "ثمام")),
    ("legume", ("alfalfa", "lucerne", "berseem", "clover", "برسيم", "فصة", "جت")),
    ("dates", ("date", "palm", "تمر", "نخيل", "نخل")),
    ("veg", ("tomato", "cucumber", "pepper", "potato", "onion", "vegetable", "طماطم", "بندورة", "خيار", "فلفل", "بطاطس", "بصل", "خضار")),
)


def load_kind(crop: str) -> str:
    from app.services import crops as crop_facts

    key = crop_facts.find(crop or "") if crop else None
    if key:
        return LOAD_KIND.get(key, "grain")
    low = (crop or "").lower()
    return next((k for k, words in _LOAD_WORDS if any(w in low for w in words)), "grain")


def yield_classes(grid: np.ndarray, transform: Affine, n: int = 5) -> dict:
    """The yield map in n classes (quintiles, rounded to 0.1 t/ha) for the card: per class its range, area, share, mean and
    tonnes, plus the class of every 10 m cell (uint8 rows, base64; 0 = outside) to highlight a class on the map."""
    import base64

    valid = np.isfinite(grid)
    vals = grid[valid].astype(np.float64)
    if vals.size == 0:
        raise BadRequest("Empty yield map")
    qs = np.percentile(vals, np.linspace(0, 100, n + 1)[1:-1])
    breaks: list[float] = []
    for q in qs:
        b = round(float(q), 1)
        if (not breaks or b > breaks[-1]) and vals.min() < b <= vals.max():
            breaks.append(b)
    cls = np.zeros(grid.shape, np.uint8)
    cls[valid] = (np.digitize(grid[valid], breaks) + 1).astype(np.uint8)
    k = len(breaks) + 1
    cell_ha = abs(transform.a * transform.e) / 10_000
    total = int(valid.sum())
    rows = []
    for c in range(1, k + 1):
        m = cls == c
        cnt = int(m.sum())
        mean = float(grid[m].mean()) if cnt else None
        rows.append(
            {
                "k": c,
                "lo": breaks[c - 2] if c > 1 else None,
                "hi": breaks[c - 1] if c <= len(breaks) else None,
                "area_ha": round(cnt * cell_ha, 3),
                "pct": round(100 * cnt / total, 2),
                "mean_t_ha": round(mean, 3) if mean is not None else None,
                "total_t": round(mean * cnt * cell_ha, 2) if mean is not None else 0.0,
            }
        )
    return {"n": k, "breaks": breaks, "classes": rows, "w": int(grid.shape[1]), "h": int(grid.shape[0]), "pixel_ha": round(cell_ha, 6), "grid": base64.b64encode(np.ascontiguousarray(cls).tobytes()).decode()}

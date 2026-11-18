"""Measured field layers from files: soil electrical conductivity, soil-lab results and as-applied rates.

The same readers as yield maps (zipped Shapefile, GeoJSON, CSV/TXT with latitude/longitude — including Veris and Geonics
EM38-MK2 exports). Dense surveys (EC carts, as-applied logs: many points per hectare) are cleaned of gross outliers and
gridded as cell medians at 10 m with small gaps filled; sparse lab samples (about one per hectare or fewer) are
interpolated over the field by inverse-distance weighting from the nearest samples. Grids stay in the field's UTM
zone; the map image is rendered with a fixed colour ramp per kind.
"""

from __future__ import annotations

import re
import warnings
from types import SimpleNamespace

import numpy as np
from affine import Affine
from rasterio.features import geometry_mask
from shapely.geometry import mapping

from app.core.errors import BadRequest
from app.services import geo, indices
from app.services import yield_maps as ym

KINDS = ("ec", "soil", "as_applied")
CELL = 10.0
SPARSE_PER_HA = 5.0  # below this many points per hectare a file is treated as samples (interpolated)

RAMPS = {
    "ec": ["#FFFFE5", "#FEE391", "#FEC44F", "#FE9929", "#EC7014", "#CC4C02", "#8C2D04"],  # low → high conductivity
    "soil": ["#440154", "#3B528B", "#21918C", "#5EC962", "#FDE725"],  # perceptual, neutral for any property
    "as_applied": ["#F7FBFF", "#C6DBEF", "#6BAED6", "#2171B5", "#08306B"],  # light → heavy rate
}

_EC_HINTS = [r"^ec_?sh", r"^ec_?shallow", r"^eca_?sh", r"^ec_?dp", r"^ec_?deep", r"^eca", r"^ec(_|$)", r"^emv", r"^emh", r"cond", r"^ec"]
_RATE_HINTS = [r"applied", r"app_?rate", r"^rate", r"actual", r"as_?applied", r"product", r"dose", r"target"]
_SOIL_HINTS = {
    "ph": r"^p_?h(_|$|\b)",
    "om": r"^(om|soc|organic)",
    "n": r"^(n|no3|nitrate|n_?tot)(_|$)",
    "p": r"^(p|p_?olsen|olsen|p2o5|p_?bray)(_|$)",
    "k": r"^(k|k2o|k_?exch)(_|$)",
    "ec": r"^(ec|ece|salinity|ec_?e)(_|$)",
    "ca": r"^ca(_|$)",
    "mg": r"^mg(_|$)",
    "s": r"^(s|so4)(_|$)",
    "zn": r"^zn(_|$)",
    "fe": r"^fe(_|$)",
    "mn": r"^mn(_|$)",
    "cu": r"^cu(_|$)",
    "b": r"^b(_|$)",
    "na": r"^(na|esp|sar)(_|$)",
    "cec": r"^cec",
    "clay": r"^clay",
    "sand": r"^sand",
    "silt": r"^silt",
    "moisture": r"moist",
}
_IGNORE = re.compile(r"^(id|fid|objectid|sample|sample_?id|point|no|num|number|elev|elevation|alt|altitude|time|date|heading|speed|depth|gps|hdop|pdop|sats?)(_|$)", re.I)
UNITS = {"ec": "mS/m", "as_applied": "kg/ha"}


def _first(names: list[str], hints: list[str]) -> str | None:
    for h in hints:
        for n in names:
            if re.search(h, n, re.I):
                return n
    return None


def read(filename: str, data: bytes) -> ym.Points:
    name = (filename or "").lower()
    if name.endswith((".rar", ".tar", ".gz", ".tgz")):
        raise BadRequest("Please upload the Shapefile as a .zip (or the scanner's .txt / .csv)")
    return ym.read_points(filename, data)


def describe(p: ym.Points, field_geom, kind: str) -> dict:
    """Preview: numeric columns with ranges, the suggested column(s) for this kind, share of points inside the field."""
    if kind not in KINDS:
        raise BadRequest("Unknown data type")
    names = [n for n in p.cols if not _IGNORE.match(n)]
    cols = []
    for n in names:
        a = p.cols[n][np.isfinite(p.cols[n])]
        cols.append({"name": n, "min": float(a.min()) if a.size else None, "max": float(a.max()) if a.size else None, "median": float(np.median(a)) if a.size else None, "valid": int(a.size)})
    if kind == "ec":
        pick = [c for c in (_first(names, [h]) for h in (r"^ec_?sh|^eca_?sh|^ec_?shallow|^emv", r"^ec_?dp|^ec_?deep|^emh")) if c]
        pick = list(dict.fromkeys(pick)) or [c for c in [_first(names, _EC_HINTS)] if c]
    elif kind == "as_applied":
        pick = [c for c in [_first(names, _RATE_HINTS)] if c]
    else:
        pick = [n for n in names if any(re.search(rx, n, re.I) for rx in _SOIL_HINTS.values())]
    if not pick and names:
        pick = [max(names, key=lambda n: float(np.nanstd(p.cols[n])) if np.isfinite(p.cols[n]).any() else -1)]
    gp, crs = geo.to_utm(field_geom)
    inside = ym._inside_mask(p, gp, crs, buffer_m=0)
    area = max(gp.area / 10_000, 1e-6)
    density = float(inside.sum()) / area
    return {
        "n_points": int(p.lon.size),
        "columns": cols,
        "suggested": pick,
        "unit": UNITS.get(kind, ""),
        "inside_pct": round(100 * float(inside.mean()), 1),
        "points_per_ha": round(density, 2),
        "method": "idw" if density < SPARSE_PER_HA else "grid",
    }


def _grid_frame(gp):
    minx, miny, maxx, maxy = gp.bounds
    minx, maxy = np.floor(minx / CELL) * CELL - CELL, np.ceil(maxy / CELL) * CELL + CELL
    w = int(np.ceil((maxx - minx) / CELL)) + 2
    h = int(np.ceil((maxy - miny) / CELL)) + 2
    return Affine(CELL, 0, minx, 0, -CELL, maxy), h, w


def _idw(xs: np.ndarray, ys: np.ndarray, vs: np.ndarray, gx: np.ndarray, gy: np.ndarray, k: int = 12, power: float = 2.0) -> np.ndarray:
    """Inverse-distance weighting from the k nearest samples, in chunks (memory stays small for big fields)."""
    k = min(k, xs.size)
    out = np.empty(gx.size, np.float64)
    pts = np.stack([xs, ys], 1)
    for s in range(0, gx.size, 20_000):
        q = np.stack([gx[s : s + 20_000], gy[s : s + 20_000]], 1)
        d2 = ((q[:, None, :] - pts[None, :, :]) ** 2).sum(-1)
        idx = np.argpartition(d2, k - 1, axis=1)[:, :k] if k < xs.size else np.broadcast_to(np.arange(xs.size), (q.shape[0], xs.size))
        dk = np.take_along_axis(d2, idx, 1)
        w = 1.0 / np.maximum(dk, 1e-6) ** (power / 2)
        out[s : s + 20_000] = (w * vs[idx]).sum(1) / w.sum(1)
    return out


def build(p: ym.Points, field_geom, kind: str, column: str) -> dict:
    if kind not in KINDS:
        raise BadRequest("Unknown data type")
    if column not in p.cols:
        raise BadRequest(f"Column '{column}' is not a numeric column of this file")
    from pyproj import Transformer

    gp, crs = geo.to_utm(field_geom)
    v = p.cols[column].astype(np.float64)
    x_m, y_m = Transformer.from_crs("EPSG:4326", crs, always_xy=True).transform(p.lon, p.lat)
    ok = np.isfinite(v) & np.isfinite(x_m) & np.isfinite(y_m) & ym._inside_mask(p, gp, crs, buffer_m=15)
    if kind != "soil":
        ok &= v >= 0  # conductivity and rates are never negative (logger fill values often are)
    n_raw, n_in = int(v.size), int(ok.sum())
    transform, h, w = _grid_frame(gp)
    inside = geometry_mask([mapping(gp)], (h, w), transform, invert=True, all_touched=False)
    area_ha = max(gp.area / 10_000, 1e-6)
    sparse = n_in / area_ha < SPARSE_PER_HA
    removed = 0
    if sparse:
        if n_in < 3:
            raise BadRequest(f"Only {n_in} samples fall in this field: at least 3 are needed to map it")
        rr, cc = np.nonzero(inside)
        gx = transform.c + (cc + 0.5) * CELL
        gy = transform.f - (rr + 0.5) * CELL
        grid = np.full((h, w), np.nan, np.float32)
        grid[rr, cc] = _idw(np.asarray(x_m)[ok], np.asarray(y_m)[ok], v[ok], gx, gy).astype(np.float32)
        method = "idw"
    else:
        if n_in < 20:
            raise BadRequest(f"Only {n_in} usable points in this field — check the column and that the file belongs to this field")
        lo, hi = ym._tukey(v[ok], 3.0)
        bad = ok & ((v < lo) | (v > hi))
        removed = int(bad.sum())
        keep = ok & ~bad
        col = np.clip(((np.asarray(x_m) - transform.c) / CELL).astype(int), 0, w - 1)
        row = np.clip(((transform.f - np.asarray(y_m)) / CELL).astype(int), 0, h - 1)
        grid = np.full((h, w), np.nan, np.float32)
        idx = row[keep] * w + col[keep]
        vals = v[keep]
        order = np.argsort(idx, kind="stable")
        idx, vals = idx[order], vals[order]
        uniq, start = np.unique(idx, return_index=True)
        for u, s0, e0 in zip(uniq, start, np.append(start[1:], idx.size), strict=False):
            grid.flat[u] = np.median(vals[s0:e0])
        for _ in range(4):  # fill gaps between passes (up to ~40 m), then light smoothing
            gap = ~np.isfinite(grid)
            if not gap.any():
                break
            pd = np.pad(grid, 1, constant_values=np.nan)
            nb = np.stack([pd[dr : dr + h, dc : dc + w] for dr in range(3) for dc in range(3)])
            cnt = np.isfinite(nb).sum(0)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", RuntimeWarning)
                m = np.nanmean(nb, axis=0)
            grid = np.where(gap & (cnt >= 2), m, grid).astype(np.float32)
        pd = np.pad(grid, 1, constant_values=np.nan)
        nb = np.stack([pd[dr : dr + h, dc : dc + w] for dr in range(3) for dc in range(3)])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            grid = np.where(np.isfinite(grid), np.nanmean(nb, axis=0), np.nan).astype(np.float32)
        method = "grid"
    grid[~inside] = np.nan
    valid = np.isfinite(grid)
    if valid.sum() < 3:
        raise BadRequest("The points don't cover this field — is the file for another field?")
    vals = grid[valid]
    vmin, vmax = float(np.percentile(vals, 2)), float(np.percentile(vals, 98))
    if vmax - vmin < 1e-9:
        vmin, vmax = vmin - 0.5, vmax + 0.5
    # three equal-area classes (low / medium / high) for the report
    t1, t2 = (float(x) for x in np.percentile(vals, [33.3, 66.7]))
    cell_ha = CELL * CELL / 10_000
    classes = []
    for label, m in (("low", vals <= t1), ("medium", (vals > t1) & (vals <= t2)), ("high", vals > t2)):
        classes.append({"class": label, "area_ha": round(float(m.sum()) * cell_ha, 2), "share_pct": round(100 * float(m.mean()), 1), "mean": round(float(vals[m].mean()), 4) if m.any() else None})
    stats = {
        "mean": round(float(vals.mean()), 4),
        "median": round(float(np.median(vals)), 4),
        "p10": round(float(np.percentile(vals, 10)), 4),
        "p90": round(float(np.percentile(vals, 90)), 4),
        "min": round(float(vals.min()), 4),
        "max": round(float(vals.max()), 4),
        "cv_pct": round(float(vals.std() / vals.mean() * 100), 1) if vals.mean() else None,
        "coverage_pct": round(100 * float(valid.sum()) / max(int(inside.sum()), 1), 1),
        "area_ha": round(float(inside.sum()) * cell_ha, 2),
        "points_raw": n_raw,
        "points_used": n_in - removed,
        "outliers_removed": removed,
        "classes": classes,
    }
    st = SimpleNamespace(valid=valid, inside=inside, transform=transform, geom_proj=gp)
    png = indices.render_smooth(np.where(valid, grid, 0).astype(np.float32), st, RAMPS[kind], vmin, vmax, upscale=4)
    samples = None
    if sparse:
        samples = [[round(float(a), 7), round(float(b), 7), round(float(c), 4)] for a, b, c in zip(p.lon[ok], p.lat[ok], v[ok], strict=False)][:2000]
    return {
        "grid": grid,
        "transform": transform,
        "crs": crs,
        "stats": stats,
        "png": png,
        "range": [round(vmin, 4), round(vmax, 4)],
        "corners": indices.corners(transform, grid.shape, crs),
        "method": method,
        "ramp": RAMPS[kind],
        "samples": samples,
    }


ZONE_COUNTS = (3, 5, 7)
ZONE_METHODS = ("quantile", "jenks", "kmeans", "equal_interval")


def zones(grid: np.ndarray, transform, crs, field_geom, n: int, method: str, min_zone_ha: float | None = None) -> dict:
    """A layer's grid → n management zones as vector polygons: classes from the chosen breaks, specks smaller than
    `min_zone_ha` merged into their neighbours, then a gap- and overlap-free coverage of the field (shared edges)."""
    from app.services import zoning

    if n not in ZONE_COUNTS:
        raise BadRequest("Choose 3, 5 or 7 zones")
    if method not in ZONE_METHODS:
        raise BadRequest(f"method must be one of {', '.join(ZONE_METHODS)}")
    valid = np.isfinite(grid)
    if valid.sum() < n * 10:
        raise BadRequest("This map has too few cells to split into zones")
    cell_ha = abs(transform.a * transform.e) / 10_000
    field_ha = float(valid.sum()) * cell_ha
    if min_zone_ha is None:
        min_zone_ha = min(1.0, max(0.1, field_ha / 150))
    values = np.where(valid, grid, 0).astype(np.float64)
    # classify a lightly smoothed surface (two 3×3 passes ≈ 30–50 m): zones follow the soil pattern, not cell noise,
    # and their edges come out as smooth curves instead of 10 m stair-steps
    sm = grid.astype(np.float64)
    h, w = sm.shape
    for _ in range(2):
        pd = np.pad(sm, 1, constant_values=np.nan)
        nb = np.stack([pd[dr : dr + h, dc : dc + w] for dr in range(3) for dc in range(3)])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            sm = np.where(valid, np.nanmean(nb, axis=0), np.nan)
    # then classify on a 3× finer bilinear grid so the zone edges are curves, not 10 m cell steps
    up = 3
    filled = np.where(valid, sm, np.nan)
    for _ in range(3):  # extend values a few cells past the edge so interpolation near the boundary isn't pulled to 0
        if np.isfinite(filled).all():
            break
        pd = np.pad(filled, 1, constant_values=np.nan)
        nb = np.stack([pd[dr : dr + h, dc : dc + w] for dr in range(3) for dc in range(3)])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            filled = np.where(np.isfinite(filled), filled, np.nanmean(nb, axis=0))
    filled = np.where(np.isfinite(filled), filled, float(np.nanmean(sm)))
    fy = (np.arange(h * up) + 0.5) / up - 0.5
    fx_ = (np.arange(w * up) + 0.5) / up - 0.5
    y0 = np.clip(np.floor(fy).astype(int), 0, h - 1)
    y1 = np.clip(y0 + 1, 0, h - 1)
    wy = np.clip(fy - y0, 0, 1)[:, None]
    x0 = np.clip(np.floor(fx_).astype(int), 0, w - 1)
    x1 = np.clip(x0 + 1, 0, w - 1)
    wx = np.clip(fx_ - x0, 0, 1)[None, :]
    fine = (filled[y0][:, x0] * (1 - wx) + filled[y0][:, x1] * wx) * (1 - wy) + (filled[y1][:, x0] * (1 - wx) + filled[y1][:, x1] * wx) * wy
    ftr = transform * Affine.scale(1 / up)
    field_proj = geo.project(field_geom, "EPSG:4326", crs)
    fvalid = np.repeat(np.repeat(valid, up, 0), up, 1) | geometry_mask([mapping(field_proj)], fine.shape, ftr, invert=True)
    fvalid &= geometry_mask([mapping(field_proj.buffer(abs(transform.a)))], fine.shape, ftr, invert=True)
    fine = np.where(fvalid, fine, 0)
    fclasses, brk = zoning.classify(fine, fvalid, n, method, breaks=zoning.breaks_for(sm[valid], n, method))
    fcell_ha = cell_ha / (up * up)
    min_px = max(4, int(round(min_zone_ha / fcell_ha)))
    raw_fine = np.where(fvalid, np.repeat(np.repeat(np.where(valid, grid, filled), up, 0), up, 1), 0)
    out = zoning.vectorize(fclasses, fvalid, ftr, crs, field_proj, n, raw_fine, min_pixels=min_px, tolerance=0.5 * abs(transform.a))
    smooth = np.where(valid, sm, 0)
    classes = (np.digitize(smooth, brk) + 1).astype(np.int32)
    classes[~valid] = 0
    if not out:
        raise BadRequest("No zones could be drawn from this map")
    ranges = []
    for c in range(1, n + 1):
        m = (classes == c) & valid
        ranges.append({"zone_class": c, "min": round(float(smooth[m].min()), 4) if m.any() else None, "max": round(float(smooth[m].max()), 4) if m.any() else None})
    stats = {"breaks": [round(float(b), 4) for b in brk], "ranges": ranges, "min_zone_ha": round(min_zone_ha, 2), "field_mean": round(float(values[valid].mean()), 4)}
    return {"zones": out, "stats": stats}

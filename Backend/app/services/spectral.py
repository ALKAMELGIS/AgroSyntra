"""Spectral lab: any Sentinel-2 L2A band, colour composites, custom index formulas and date-to-date change, for one field.

Pixels come from the same windowed COG reads as the rest of the platform (only the blocks covering the field are
fetched over HTTP range requests, bands in parallel), from Sentinel Hub or — always available as the backup — the free
Earth Search archive on AWS. Reflectance is scaled with each asset's scale/offset (and the processing-baseline 04.00
offset), no-data and the scene classification's cloud, shadow, cirrus and snow classes are masked, and everything
stays in the scene's UTM CRS. Formulas are parsed into a small whitelisted expression tree (bands, numbers,
+ − × ÷ ^ and a few functions): user text is never executed.
"""

from __future__ import annotations

import ast
import base64
import hashlib
import json
import re
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

import numpy as np
import shapely

from app.core.errors import BadRequest
from app.services import indices, storage

# ------------------------------------------------------------------ bands
# code, Earth Search asset key, name, centre wavelength (nm), native resolution (m)
BANDS: list[dict[str, Any]] = [
    {"code": "B01", "key": "coastal", "name": "Coastal aerosol", "nm": 443, "res": 60},
    {"code": "B02", "key": "blue", "name": "Blue", "nm": 490, "res": 10},
    {"code": "B03", "key": "green", "name": "Green", "nm": 560, "res": 10},
    {"code": "B04", "key": "red", "name": "Red", "nm": 665, "res": 10},
    {"code": "B05", "key": "rededge1", "name": "Red edge 1", "nm": 705, "res": 20},
    {"code": "B06", "key": "rededge2", "name": "Red edge 2", "nm": 740, "res": 20},
    {"code": "B07", "key": "rededge3", "name": "Red edge 3", "nm": 783, "res": 20},
    {"code": "B08", "key": "nir", "name": "NIR", "nm": 842, "res": 10},
    {"code": "B8A", "key": "nir08", "name": "Narrow NIR", "nm": 865, "res": 20},
    {"code": "B09", "key": "nir09", "name": "Water vapour", "nm": 945, "res": 60},
    {"code": "B11", "key": "swir16", "name": "SWIR 1", "nm": 1610, "res": 20},
    {"code": "B12", "key": "swir22", "name": "SWIR 2", "nm": 2190, "res": 20},
]
BY_CODE = {b["code"]: b for b in BANDS}
_ALIASES = {**{b["code"]: b["code"] for b in BANDS}, **{f"B{int(b['code'][1:])}": b["code"] for b in BANDS if b["code"][1:].isdigit()}}
GRID_BAND = {10: "red", 20: "rededge1", 60: "coastal"}  # a band on each native grid, to read the others onto

COMPOSITES: list[dict[str, Any]] = [
    {"id": "true", "name": "True colour", "bands": ["B04", "B03", "B02"], "about": "What the eye sees."},
    {"id": "false", "name": "Colour infrared", "bands": ["B08", "B04", "B03"], "about": "Healthy vegetation in bright red."},
    {"id": "agri", "name": "Agriculture", "bands": ["B11", "B08", "B02"], "about": "Crops bright green, bare soil mauve."},
    {"id": "swir", "name": "Short-wave infrared", "bands": ["B12", "B8A", "B04"], "about": "Soil moisture and burn scars."},
    {"id": "health", "name": "Vegetation health", "bands": ["B08", "B11", "B02"], "about": "Vigorous canopy in orange-red."},
    {"id": "moisture", "name": "Moisture", "bands": ["B8A", "B11", "B12"], "about": "Wet canopy and soil stand out."},
    {"id": "rededge", "name": "Red edge", "bands": ["B07", "B05", "B04"], "about": "Chlorophyll differences within the canopy."},
]

PRESETS: list[dict[str, Any]] = [
    {"id": "ndvi", "name": "NDVI", "expr": "(B08 - B04) / (B08 + B04)", "range": [0.0, 0.9], "ramp": "ndvi", "about": "Green biomass and vigour."},
    {"id": "ndmi", "name": "NDMI", "expr": "(B08 - B11) / (B08 + B11)", "range": [-0.2, 0.6], "ramp": "ndmi", "about": "Canopy water content."},
    {"id": "ndwi", "name": "NDWI", "expr": "(B03 - B08) / (B03 + B08)", "range": [-0.6, 0.2], "ramp": "ndwi", "about": "Open water and waterlogging."},
    {"id": "evi", "name": "EVI", "expr": "2.5 * (B08 - B04) / (B08 + 6 * B04 - 7.5 * B02 + 1)", "range": [0.0, 0.8], "ramp": "ndvi", "about": "Vigour in dense canopies (less saturation than NDVI)."},
    {"id": "savi", "name": "SAVI", "expr": "1.5 * (B08 - B04) / (B08 + B04 + 0.5)", "range": [0.0, 0.8], "ramp": "ndvi", "about": "Vigour with the soil background corrected."},
    {"id": "nbr", "name": "NBR", "expr": "(B08 - B12) / (B08 + B12)", "range": [-0.2, 0.8], "ramp": "ndvi", "about": "Burn severity and stubble."},
    {"id": "ndre", "name": "NDRE", "expr": "(B8A - B05) / (B8A + B05)", "range": [0.0, 0.6], "ramp": "ndvi", "about": "Nitrogen status in mid–late season."},
    {"id": "gndvi", "name": "GNDVI", "expr": "(B08 - B03) / (B08 + B03)", "range": [0.0, 0.9], "ramp": "ndvi", "about": "Chlorophyll concentration."},
]
PRESET_BY_ID = {p["id"]: p for p in PRESETS}
RAMP_IDS = ("ndvi", "ndmi", "ndwi", "stress", "soil", "salinity", "residue", "productivity")
CHANGE_RAMP = ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#F7F7F7", "#A6D96A", "#66BD63", "#1A9850", "#006837"]


# ------------------------------------------------------------------ safe formula parser
_FUNCS: dict[str, Callable[..., np.ndarray]] = {"sqrt": np.sqrt, "abs": np.abs, "log": np.log, "exp": np.exp, "min": np.minimum, "max": np.maximum}
_BIN = {ast.Add: np.add, ast.Sub: np.subtract, ast.Mult: np.multiply, ast.Div: np.divide, ast.Pow: np.power}


def band_code(name: str) -> str:
    code = _ALIASES.get(name.upper())
    if code is None:
        raise BadRequest(f"Unknown band '{name}'. Use B01–B12 or B8A (B10 is not in L2A products)")
    return code


def parse(expr: str) -> tuple[Callable[[dict[str, np.ndarray]], np.ndarray], list[str]]:
    """Formula → (evaluator over {code: reflectance}, band codes used). Only bands, numbers, + - * / ** and
    sqrt/abs/log/exp/min/max are allowed."""
    text = (expr or "").strip().replace("^", "**")
    if not text:
        raise BadRequest("Enter a formula, e.g. (B08 - B04) / (B08 + B04)")
    if len(text) > 300:
        raise BadRequest("Formula too long (300 characters at most)")
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError as e:
        raise BadRequest(f"Formula is not valid: {e.msg}") from e
    used: list[str] = []

    def check(n: ast.AST) -> None:
        if isinstance(n, ast.Expression):
            check(n.body)
        elif isinstance(n, ast.BinOp) and type(n.op) in _BIN:
            if isinstance(n.op, ast.Pow) and not (isinstance(n.right, ast.Constant) or (isinstance(n.right, ast.UnaryOp) and isinstance(n.right.operand, ast.Constant))):
                raise BadRequest("Powers must be a number, e.g. B08 ** 2")
            check(n.left)
            check(n.right)  # noqa: E702
        elif isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            check(n.operand)
        elif isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            if abs(n.value) > 1e6:
                raise BadRequest("Numbers must be between -1e6 and 1e6")
        elif isinstance(n, ast.Name):
            c = band_code(n.id)
            if c not in used:
                used.append(c)
        elif isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id.lower() in _FUNCS and not n.keywords:
            want = 2 if n.func.id.lower() in ("min", "max") else 1
            if len(n.args) != want:
                raise BadRequest(f"{n.func.id}() takes {want} argument{'s' if want > 1 else ''}")
            for a in n.args:
                check(a)
        else:
            raise BadRequest("Only bands (B01–B12, B8A), numbers, + − × ÷ ^ and sqrt/abs/log/exp/min/max are allowed")

    check(tree)
    if not used:
        raise BadRequest("The formula must use at least one band")

    def ev(n: ast.AST, b: dict[str, np.ndarray]):
        if isinstance(n, ast.Expression):
            return ev(n.body, b)
        if isinstance(n, ast.BinOp):
            return _BIN[type(n.op)](ev(n.left, b), ev(n.right, b))
        if isinstance(n, ast.UnaryOp):
            v = ev(n.operand, b)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.Constant):
            return np.float32(n.value)
        if isinstance(n, ast.Name):
            return b[band_code(n.id)]
        f = _FUNCS[n.func.id.lower()]  # type: ignore[union-attr]
        return f(*[ev(a, b) for a in n.args])

    def run(b: dict[str, np.ndarray]) -> np.ndarray:
        with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
            v = np.asarray(ev(tree, b), dtype=np.float32)
        return v

    return run, used


# ------------------------------------------------------------------ reading
def _grid_for(codes: list[str], resolution: str) -> int:
    if resolution == "native":
        return max(BY_CODE[c]["res"] for c in codes)
    return 10


def _read(scene: dict, geom4326, codes: list[str], grid: int) -> indices.BandStack:
    keys = [BY_CODE[c]["key"] for c in codes]
    if scene.get("provider") != "sentinel-hub":
        missing = [BY_CODE[c]["code"] for c in codes if BY_CODE[c]["key"] not in scene.get("assets", {}) and scene.get("assets")]
        if missing:
            raise BadRequest(f"This scene has no {', '.join(missing)}")
    if grid == 10:
        return indices.read_bands_cached(scene, geom4326, keys)
    # coarser native grid (20 / 60 m): read straight onto it; cached like the 10 m reads
    key = (scene["id"], ",".join(sorted(keys)), hashlib.sha1(shapely.to_wkb(geom4326)).hexdigest(), grid)
    with _lock:
        hit = _native_cache.get(key)
        if hit is not None:
            _native_cache.move_to_end(key)
            return hit
    st = indices.read_bands(scene, geom4326, keys, ref=GRID_BAND[grid])
    with _lock:
        _native_cache[key] = st
        while len(_native_cache) > 24:
            _native_cache.popitem(last=False)
    return st


_lock = threading.Lock()
_native_cache: OrderedDict[tuple, indices.BandStack] = OrderedDict()
_results: OrderedDict[str, dict] = OrderedDict()
_RESULTS_MAX = 64


def _disk_key(key: str) -> str:
    return f"cache/spectral/{key[:2]}/{key}.json"


def _remember(key: str, out: dict) -> None:
    with _lock:
        _results[key] = out
        while len(_results) > _RESULTS_MAX:
            _results.popitem(last=False)


def _cached(key: str, make: Callable[[], dict]) -> dict:
    """Results are kept in memory and on disk: an archived scene never changes and the key covers the exact field
    geometry and every parameter, so a result made once is served again (after a restart too) without re-reading."""
    with _lock:
        hit = _results.get(key)
        if hit is not None:
            _results.move_to_end(key)
            return {**hit, "meta": {**hit["meta"], "cached": True}}
    try:
        if storage.exists(_disk_key(key)):
            hit = json.loads(storage.get(_disk_key(key)))
            _remember(key, hit)
            return {**hit, "meta": {**hit["meta"], "cached": True}}
    except Exception:  # noqa: BLE001 - a damaged cache entry is recomputed
        pass
    out = make()
    _remember(key, out)
    try:
        storage.put_at(_disk_key(key), json.dumps(out, separators=(",", ":")).encode())
    except Exception:  # noqa: BLE001 - caching is best effort
        pass
    return out


def is_cached(key: str) -> bool:
    with _lock:
        if key in _results:
            return True
    try:
        return storage.exists(_disk_key(key))
    except Exception:  # noqa: BLE001
        return False


def cache_key(field_id: str, geom4326, body: dict) -> str:
    raw = repr((field_id, hashlib.sha1(shapely.to_wkb(geom4326)).hexdigest(), sorted(body.items())))
    return hashlib.sha1(raw.encode()).hexdigest()


# ------------------------------------------------------------------ outputs
def _data_url(png: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(png).decode()


def _meta(scene: dict, stack: indices.BandStack, codes: list[str], grid: int, t: dict[str, float]) -> dict:
    n_inside = int(stack.inside.sum())
    epsg = stack.crs.to_epsg() if hasattr(stack.crs, "to_epsg") else None
    return {
        "scene_id": scene["id"],
        "date": scene.get("date"),
        "cloud_cover": scene.get("cloud_cover"),
        "tile": scene.get("mgrs_tile"),
        "provider": "Sentinel Hub" if scene.get("provider") == "sentinel-hub" else "Earth Search (AWS Open Data)",
        "bands": [{k: BY_CODE[c][k] for k in ("code", "name", "nm", "res")} for c in codes],
        "grid_m": grid,
        "crs": f"EPSG:{epsg}" if epsg else str(stack.crs),
        "shape": list(stack.inside.shape),
        "pixels": n_inside,
        "clear_fraction": round(int(stack.valid.sum()) / max(n_inside, 1), 4),
        "timings_ms": {k: round(v * 1000) for k, v in t.items()},
        "cached": False,
    }


def _histogram(values: np.ndarray, valid: np.ndarray, lo: float, hi: float, bins: int = 24) -> list[int]:
    v = values[valid & np.isfinite(values)]
    if not v.size:
        return [0] * bins
    h, _ = np.histogram(np.clip(v, lo, hi), bins=bins, range=(lo, hi))
    return [int(x) for x in h]


def composite(scene: dict, geom4326, rgb: list[str], stretch: str = "auto", resolution: str = "10", mask_clouds: bool = False) -> dict:
    codes = [band_code(c) for c in rgb]
    if len(codes) != 3:
        raise BadRequest("Pick three bands for red, green and blue")
    t0 = time.perf_counter()
    grid = _grid_for(codes, resolution)
    st = _read(scene, geom4326, codes, grid)
    t1 = time.perf_counter()
    chans = []
    for c in codes:
        a = st.bands[BY_CODE[c]["key"]]
        sample = a[st.valid] if st.valid.any() else a[st.inside]
        if stretch == "auto" and sample.size:
            lo, hi = np.percentile(sample, [2, 98])
            hi = hi if hi - lo > 1e-4 else lo + 0.05
        else:
            lo, hi = 0.0, 0.3 if c in ("B02", "B03", "B04", "B01") else 0.5
        chans.append(np.clip((a - lo) / (hi - lo), 0, 1) ** (1 / 1.25))
    rgb_img = (np.stack(chans, -1) * 255).astype(np.uint8)
    alpha = st.valid if mask_clouds else st.inside
    png = _rgba_png(rgb_img, alpha)
    t2 = time.perf_counter()
    return {
        "kind": "composite",
        "png": _data_url(png),
        "corners": indices.corners(st.transform, st.inside.shape, st.crs),
        "stats": None,
        "histogram": None,
        "range": None,
        "ramp": None,
        "meta": _meta(scene, st, codes, grid, {"read": t1 - t0, "render": t2 - t1}),
    }


def _rgba_png(rgb: np.ndarray, alpha: np.ndarray, upscale: int = 4) -> bytes:
    import io

    from PIL import Image

    h, w = alpha.shape
    up = max(1, min(upscale, indices.MAX_RENDER_PX // max(h, w, 1)))
    img = Image.fromarray(np.dstack([rgb, np.where(alpha, 255, 0).astype(np.uint8)]), "RGBA")
    if up > 1:
        img = img.resize((w * up, h * up), Image.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def index(scene: dict, geom4326, expr: str, ramp: str = "ndvi", value_range: list[float] | None = None, resolution: str = "10") -> dict:
    run, codes = parse(expr)
    if ramp not in indices.RAMPS:
        raise BadRequest(f"Unknown colour ramp '{ramp}'")
    t0 = time.perf_counter()
    grid = _grid_for(codes, resolution)
    st = _read(scene, geom4326, codes, grid)
    t1 = time.perf_counter()
    values = run({c: st.bands[BY_CODE[c]["key"]] for c in codes})
    if values.shape != st.inside.shape:
        values = np.broadcast_to(values, st.inside.shape).astype(np.float32)
    finite = np.isfinite(values)
    valid = st.valid & finite
    values = np.where(finite, values, 0).astype(np.float32)
    stats = indices.statistics(values, valid, st.inside)
    if value_range and len(value_range) == 2 and value_range[1] > value_range[0]:
        lo, hi = float(value_range[0]), float(value_range[1])
    elif valid.any():
        lo, hi = (float(x) for x in np.percentile(values[valid], [2, 98]))
        if hi - lo < 1e-6:
            lo, hi = lo - 0.05, hi + 0.05
    else:
        lo, hi = 0.0, 1.0
    stack = indices.BandStack(st.bands, st.inside, valid, st.transform, st.crs, st.geom_proj)
    t2 = time.perf_counter()
    png = indices.render_smooth(values, stack, indices.RAMPS[ramp], lo, hi)
    t3 = time.perf_counter()
    return {
        "kind": "index",
        "png": _data_url(png),
        "corners": indices.corners(st.transform, values.shape, st.crs),
        "stats": stats,
        "histogram": _histogram(values, valid, lo, hi),
        "range": [round(lo, 4), round(hi, 4)],
        "ramp": indices.RAMPS[ramp],
        "meta": {**_meta(scene, st, codes, grid, {"read": t1 - t0, "compute": t2 - t1, "render": t3 - t2}), "formula": expr.strip()},
    }


def compare(scene_a: dict, scene_b: dict, geom4326, expr: str, resolution: str = "10", threshold: float = 0.05) -> dict:
    """Change of a formula between two dates on the first date's grid: B minus A, green where it rose."""
    from rasterio.warp import Resampling, reproject

    run, codes = parse(expr)
    t0 = time.perf_counter()
    grid = _grid_for(codes, resolution)
    sa = _read(scene_a, geom4326, codes, grid)
    sb = _read(scene_b, geom4326, codes, grid)
    t1 = time.perf_counter()
    va = run({c: sa.bands[BY_CODE[c]["key"]] for c in codes})
    vb = run({c: sb.bands[BY_CODE[c]["key"]] for c in codes})
    ok_b = sb.valid & np.isfinite(vb)
    if vb.shape != va.shape or sb.transform != sa.transform or sb.crs != sa.crs:  # other tile / orbit: onto A's grid
        dst = np.zeros(va.shape, np.float32)
        reproject(
            np.where(ok_b, vb, np.nan).astype(np.float32),
            dst,
            src_transform=sb.transform,
            src_crs=sb.crs,
            dst_transform=sa.transform,
            dst_crs=sa.crs,
            resampling=Resampling.bilinear,
            src_nodata=np.nan,
            dst_nodata=np.nan,
        )
        vb, ok_b = dst, np.isfinite(dst)
    valid = sa.valid & np.isfinite(va) & ok_b
    diff = np.where(valid, vb - va, 0).astype(np.float32)
    if valid.any():
        m = float(np.percentile(np.abs(diff[valid]), 98))
        span = max(m, threshold * 2)
    else:
        span = 0.2
    stack = indices.BandStack(sa.bands, sa.inside, valid, sa.transform, sa.crs, sa.geom_proj)
    t2 = time.perf_counter()
    png = indices.render_smooth(diff, stack, CHANGE_RAMP, -span, span)
    t3 = time.perf_counter()
    n = int(valid.sum())
    stats = indices.statistics(diff, valid, sa.inside)
    summary = {
        "mean_a": round(float(va[valid].mean()), 4) if n else None,
        "mean_b": round(float(vb[valid].mean()), 4) if n else None,
        "mean_change": stats["mean"],
        "threshold": threshold,
        "rose_pct": round(100 * float((diff[valid] > threshold).sum()) / max(n, 1), 1),
        "fell_pct": round(100 * float((diff[valid] < -threshold).sum()) / max(n, 1), 1),
    }
    summary["steady_pct"] = round(100 - summary["rose_pct"] - summary["fell_pct"], 1) if n else None
    meta = _meta(scene_a, sa, codes, grid, {"read": t1 - t0, "compute": t2 - t1, "render": t3 - t2})
    meta |= {"formula": expr.strip(), "scene_b": {"scene_id": scene_b["id"], "date": scene_b.get("date"), "cloud_cover": scene_b.get("cloud_cover")}}
    return {
        "kind": "compare",
        "png": _data_url(png),
        "corners": indices.corners(sa.transform, diff.shape, sa.crs),
        "stats": stats,
        "change": summary,
        "histogram": _histogram(diff, valid, -span, span),
        "range": [round(-span, 4), round(span, 4)],
        "ramp": CHANGE_RAMP,
        "meta": meta,
    }


# ------------------------------------------------------------------ time series of any formula
def series_point(scene: dict, geom4326, expr: str, resolution: str = "10") -> dict:
    """Statistics of a formula over the field's clear pixels for one scene (clouds, shadows, snow and no-data masked)."""
    run, codes = parse(expr)
    grid = _grid_for(codes, resolution)
    st = _read(scene, geom4326, codes, grid)
    values = run({c: st.bands[BY_CODE[c]["key"]] for c in codes})
    if values.shape != st.inside.shape:
        values = np.broadcast_to(values, st.inside.shape).astype(np.float32)
    finite = np.isfinite(values)
    valid = st.valid & finite
    stats = indices.statistics(np.where(finite, values, 0).astype(np.float32), valid, st.inside)
    return {"scene_id": scene["id"], "date": scene.get("date"), "cloud_cover": scene.get("cloud_cover"), **stats}


def series(scenes: list[dict], geom4326, expr: str, resolution: str = "10", min_clear: float = 0.3, on_progress: Callable[[float], None] | None = None, workers: int = 6) -> dict:
    """One point per scene, read concurrently (each scene is a handful of ranged HTTP reads of only the field's blocks).
    Scenes with too few clear pixels in the field are reported, not plotted; one failing scene never fails the series."""
    from concurrent.futures import ThreadPoolExecutor

    parse(expr)  # a bad formula fails before any read
    points: list[dict] = []
    skipped: list[dict] = []
    t0 = time.perf_counter()

    def one(sc: dict) -> tuple[dict, dict | None, str | None]:
        try:
            return sc, series_point(sc, geom4326, expr, resolution), None
        except Exception as e:  # noqa: BLE001
            return sc, None, getattr(e, "detail", {}).get("message") if isinstance(getattr(e, "detail", None), dict) else str(e)

    with ThreadPoolExecutor(max_workers=max(1, min(workers, len(scenes)))) as pool:
        for i, (sc, pt, error) in enumerate(pool.map(one, scenes)):
            if pt is None:
                skipped.append({"scene_id": sc["id"], "date": sc.get("date"), "reason": (error or "read failed")[:160]})
            elif (pt.get("valid_fraction") or 0) < min_clear or pt.get("mean") is None:
                skipped.append({"scene_id": sc["id"], "date": sc.get("date"), "reason": f"only {round(100 * (pt.get('valid_fraction') or 0))}% of the field clear"})
            else:
                points.append(pt)
            if on_progress:
                on_progress(0.05 + 0.95 * (i + 1) / max(len(scenes), 1))
    points.sort(key=lambda p: p["date"] or "")
    trend = None
    if len(points) >= 3:
        days = np.array([(np.datetime64(p["date"]) - np.datetime64(points[0]["date"])).astype(int) for p in points], dtype=float)
        means = np.array([p["mean"] for p in points], dtype=float)
        if days[-1] > 0:
            slope = float(np.polyfit(days, means, 1)[0])
            trend = {"per_30_days": round(slope * 30, 4), "first": round(float(means[0]), 4), "last": round(float(means[-1]), 4)}
    return {"formula": expr.strip(), "points": points, "skipped": skipped, "scenes": len(scenes), "trend": trend, "elapsed_ms": round((time.perf_counter() - t0) * 1000)}


# ------------------------------------------------------------------ GeoTIFF export (scientific values, native grid and CRS)
def geotiff(scene: dict, geom4326, *, bands: list[str] | None = None, expr: str | None = None, resolution: str = "native") -> tuple[bytes, str]:
    """A Cloud-Optimized-friendly GeoTIFF of the field window: surface reflectance of the chosen bands, or the formula's
    values, float32 with NaN outside the field and under clouds, in the scene's own UTM CRS and grid."""
    from rasterio.io import MemoryFile

    if expr:
        run, codes = parse(expr)
    else:
        codes = [band_code(b) for b in (bands or [])]
        if not codes:
            raise BadRequest("Pick at least one band")
        if len(codes) > len(BANDS):
            raise BadRequest("Too many bands")
    grid = _grid_for(codes, resolution)
    st = _read(scene, geom4326, codes, grid)
    if expr:
        v = run({c: st.bands[BY_CODE[c]["key"]] for c in codes})
        v = np.broadcast_to(v, st.inside.shape) if v.shape != st.inside.shape else v
        layers = [np.where(st.valid & np.isfinite(v), v, np.nan).astype(np.float32)]
        names = [expr.strip()]
    else:
        layers = [np.where(st.inside & np.isfinite(st.bands[BY_CODE[c]["key"]]), st.bands[BY_CODE[c]["key"]], np.nan).astype(np.float32) for c in codes]
        names = [f"{c} {BY_CODE[c]['name']} ({BY_CODE[c]['nm']} nm, surface reflectance)" for c in codes]
    h, w = st.inside.shape
    profile = {
        "driver": "GTiff",
        "height": h,
        "width": w,
        "count": len(layers),
        "dtype": "float32",
        "crs": st.crs,
        "transform": st.transform,
        "nodata": float("nan"),
        "compress": "deflate",
        "predictor": 3,
        "tiled": w >= 256 and h >= 256,
    }
    with MemoryFile() as mem:
        with mem.open(**profile) as dst:
            for i, (arr, name) in enumerate(zip(layers, names, strict=False), start=1):
                dst.write(arr, i)
                dst.set_band_description(i, name[:200])
            dst.update_tags(
                scene_id=scene["id"],
                date=scene.get("date") or "",
                source="Sentinel-2 L2A",
                provider="Sentinel Hub" if scene.get("provider") == "sentinel-hub" else "Earth Search (AWS Open Data)",
                mask="clouds, shadows, snow and no-data set to NaN" if expr else "outside the field set to NaN",
            )
        data = mem.read()
    label = re.sub(r"[^A-Za-z0-9]+", "-", (expr and "index") or "-".join(codes)).strip("-").lower()
    return data, f"{scene.get('date') or scene['id']}_{label}_{grid}m.tif"


def catalogue() -> dict:
    return {
        "bands": BANDS,
        "composites": COMPOSITES,
        "indices": PRESETS,
        "ramps": {k: indices.RAMPS[k] for k in RAMP_IDS},
        "functions": sorted(_FUNCS),
        "note": "B10 (cirrus) is only in L1C products; L2A carries B01–B09, B8A, B11, B12 and the scene classification.",
    }

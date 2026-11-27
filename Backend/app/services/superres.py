"""Sentinel-2 super-resolution: 10 m / 20 m bands to 5 m with the CESBIO CARN model (EVOLAND, Apache-2.0).

The model (`app/assets/superres/carn_s2_5m.onnx`) takes ten bands — B2 B3 B4 B8 B5 B6 B7 B8A B11 B12 — at 10 m in
reflectance × 10 000 and returns the same ten bands at 5 m. It runs on the CPU with onnxruntime, tile by tile with a
32-pixel margin so tile edges do not show. A field of a few hundred hectares takes a second or two.

The extra detail is produced by the network: good for edges, rows, tracks and the 20 m red-edge / SWIR bands, but an
enhancement, not a new measurement. Every result carries `enhanced: True` and the UI says so.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import numpy as np
from affine import Affine
from rasterio.features import geometry_mask

from app.core.errors import BadRequest
from app.services import geo, indices

MODEL_PATH = Path(__file__).resolve().parent.parent / "assets" / "superres" / "carn_s2_5m.onnx"
MODEL = {"id": "carn-s2-5m", "name": "CARN · Sen2Venµs (CESBIO / EVOLAND)", "licence": "Apache-2.0", "factor": 2, "margin": 32}
# Earth Search asset names in the model's band order: B2 B3 B4 B8 B5 B6 B7 B8A B11 B12
BANDS = ["blue", "green", "red", "nir", "rededge1", "rededge2", "rededge3", "nir08", "swir16", "swir22"]
TILE = 192  # input pixels per tile side (10 m), margin included
MAX_PIXELS = 1_500_000  # 10 m pixels of the field window: ~15 000 ha, beyond that the 5 m image is not interactive

_session = None
_session_lock = threading.Lock()


def available() -> bool:
    try:
        import onnxruntime  # noqa: F401
    except ImportError:
        return False
    return MODEL_PATH.exists()


def _model():
    global _session
    with _session_lock:
        if _session is None:
            import onnxruntime as ort

            so = ort.SessionOptions()
            so.intra_op_num_threads = 4
            _session = ort.InferenceSession(str(MODEL_PATH), sess_options=so, providers=["CPUExecutionProvider"])
        return _session


def upscale(stack10: np.ndarray) -> np.ndarray:
    """(10, H, W) reflectance × 10 000 at 10 m → (10, 2H, 2W) at 5 m. Tiles of TILE px overlap by the model margin;
    only the centre of each tile is kept."""
    c, h, w = stack10.shape
    m = MODEL["margin"] // MODEL["factor"]  # margin in input pixels
    f = MODEL["factor"]
    core = TILE - 2 * m
    pad = np.pad(stack10, ((0, 0), (m, m + core), (m, m + core)), mode="reflect")
    out = np.zeros((c, h * f, w * f), np.float32)
    sess = _model()
    for y in range(0, h, core):
        for x in range(0, w, core):
            tile = pad[:, y : y + TILE, x : x + TILE]
            res = sess.run(None, {"input": tile[None].astype(np.float32)})[0][0]
            res = res[:, m * f : (m + core) * f, m * f : (m + core) * f]
            hh, ww = min(core, h - y) * f, min(core, w - x) * f
            out[:, y * f : y * f + hh, x * f : x * f + ww] = res[:, :hh, :ww]
    return out


def _buffered(geom4326, metres: float):
    g, crs = geo.to_utm(geom4326)
    return geo.project(g.buffer(metres), crs, "EPSG:4326")


def analyze(scene: dict, geom4326, index: str) -> dict[str, Any]:
    """One index (or a colour composite) of one scene over one field at 5 m: the PNG, its corners and the field
    statistics, like `indices.analyze` does at 10 m."""
    if not available():
        raise BadRequest("Super-resolution is not installed on this server")
    composite = index in indices.COMPOSITES
    if not composite and index not in indices.INDEX_DEFS:
        raise BadRequest(f"Unknown layer '{index}'")
    need = list(indices.COMPOSITES[index]) if composite else list(indices.INDEX_BANDS[index])
    if any(b not in BANDS for b in need):
        raise BadRequest("This layer uses a band the 5 m model does not produce (B1, B9 or B10)")
    # read a margin around the field so the network sees the neighbourhood of every field pixel
    wide = indices.read_bands(scene, _buffered(geom4326, MODEL["margin"] * 10 + 20), BANDS)
    h, w = wide.inside.shape
    if h * w > MAX_PIXELS:
        raise BadRequest("Field too large for the 5 m image; use 10 m")
    x = np.stack([wide.bands[b] for b in BANDS]).astype(np.float32) * 10000.0
    nodata = ~np.isfinite(x).all(axis=0) | (x <= 0).all(axis=0)  # no data reads 0 (or the -1000 offset) in every band
    if nodata.any():  # holes would smear into their neighbours: fill them with each band's median first
        for i in range(x.shape[0]):
            x[i][nodata] = float(np.nanmedian(np.where(nodata, np.nan, x[i]))) if (~nodata).any() else 0.0
    y = upscale(x) / 10000.0
    f = MODEL["factor"]
    t5 = wide.transform * Affine.scale(1 / f)
    # the field's own window on the 5 m grid (the margin is dropped)
    geom_proj = geo.project(geom4326, "EPSG:4326", wide.crs)
    inside_all = geometry_mask([geom_proj], out_shape=(h * f, w * f), transform=t5, invert=True)
    rows, cols = np.where(inside_all)
    if not rows.size:
        raise BadRequest("Field is outside this scene")
    r0, r1 = max(rows.min() - 4, 0), min(rows.max() + 5, h * f)
    c0, c1 = max(cols.min() - 4, 0), min(cols.max() + 5, w * f)
    bands5 = {b: y[i, r0:r1, c0:c1] for i, b in enumerate(BANDS)}
    transform = t5 * Affine.translation(c0, r0)
    inside = inside_all[r0:r1, c0:c1]
    ok10 = ~nodata & ~np.isin(wide.bands["scl"], indices.SCL_INVALID)
    ok5 = np.repeat(np.repeat(ok10, f, axis=0), f, axis=1)[r0:r1, c0:c1]
    bands5["scl"] = np.repeat(np.repeat(wide.bands["scl"], f, axis=0), f, axis=1)[r0:r1, c0:c1]
    stack = indices.BandStack(bands5, inside, inside & ok5, transform, wide.crs, geom_proj)
    meta = {"resolution_m": 5, "enhanced": True, "model": MODEL["name"], "licence": MODEL["licence"]}
    if composite:
        n_inside = int(inside.sum())
        stats = {k: None for k in ("mean", "median", "std", "p10", "p90", "min", "max")}
        stats |= {"valid_fraction": round(int(stack.valid.sum()) / max(n_inside, 1), 4), "pixels": n_inside}
        png = indices.composite_png(stack.bands, inside, index, upscale=2, valid=stack.valid)
        return {"stats": stats, "png": png, "png_contrast": None, "corners": indices.corners(transform, inside.shape, wide.crs), "range": None, **meta}
    values = indices.compute(index, stack.bands)
    stats = indices.statistics(values, stack.valid, inside, index)
    ramp = indices.RAMPS[indices.INDEX_DEFS[index]["ramp"]]
    cmin, cmax = indices.render_range(index, values, stack.valid, "relative")
    return {
        "stats": stats,
        "png": indices.render_smooth(values, stack, indices.abs_ramp(index), *indices.ABS_RANGE[index], upscale=2, clouds=True),
        "png_contrast": indices.render_smooth(values, stack, ramp, cmin, cmax, upscale=2, clouds=True),
        "corners": indices.corners(transform, values.shape, wide.crs),
        "range": list(indices.ABS_RANGE[index]),
        "range_contrast": [round(cmin, 4), round(cmax, 4)],
        **meta,
    }

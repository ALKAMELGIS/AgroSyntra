"""Sentinel-2 super-resolution with the CESBIO models of sentinel2_superresolution (EVOLAND, Apache-2.0).

2.5 m (default): ESRGAN ×4 trained on WorldStrat, blue / green / red / NIR at 10 m → 2.5 m (NDVI, EVI, GNDVI, colour
pictures…). 5 m: CARN ×2 trained on Sen2Venµs, all ten 10 / 20 m bands → 5 m (red edge, SWIR: NDRE, NDMI…). Input
is reflectance × 10 000; both run on the CPU with onnxruntime, tile by tile with the model's margin so tile edges do
not show. A field of a few hundred hectares takes a few seconds.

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

ASSETS = Path(__file__).resolve().parent.parent / "assets" / "superres"
# Earth Search asset names in each model's band order (B2 B3 B4 B8 B5 B6 B7 B8A B11 B12 / B2 B3 B4 B8)
MODELS: dict[float, dict[str, Any]] = {
    # 2.5 m, the default: ESRGAN trained on WorldStrat (SPOT 6/7), the four 10 m bands only
    2.5: {"file": "wsx4_rgbn_2m5.onnx", "name": "ESRGAN · WorldStrat (CESBIO / EVOLAND)", "factor": 4, "margin": 130,
          "bands": ["blue", "green", "red", "nir"], "max_pixels": 400_000},
    # 5 m: CARN trained on Sen2Venµs, all ten 10 / 20 m bands (red edge, SWIR)
    5.0: {"file": "carn_s2_5m.onnx", "name": "CARN · Sen2Venµs (CESBIO / EVOLAND)", "factor": 2, "margin": 32,
          "bands": ["blue", "green", "red", "nir", "rededge1", "rededge2", "rededge3", "nir08", "swir16", "swir22"], "max_pixels": 1_500_000},
}
MODEL = {"id": "cesbio-evoland", "name": "CESBIO / EVOLAND", "licence": "Apache-2.0", "resolutions": [2.5, 5.0]}
BANDS = MODELS[5.0]["bands"]
TILE = 192  # input pixels per tile side (10 m), margin included

_sessions: dict[float, Any] = {}
_session_lock = threading.Lock()


def available() -> bool:
    try:
        import onnxruntime  # noqa: F401
    except ImportError:
        return False
    return all((ASSETS / m["file"]).exists() for m in MODELS.values())


def model_for(index_bands: list[str], resolution: float) -> float:
    """2.5 m when the layer needs only blue, green, red and NIR; otherwise the 5 m model (red edge, SWIR)."""
    if resolution <= 2.5 and all(b in MODELS[2.5]["bands"] for b in index_bands):
        return 2.5
    return 5.0


def _model(res: float):
    with _session_lock:
        if res not in _sessions:
            import onnxruntime as ort

            so = ort.SessionOptions()
            so.intra_op_num_threads = 4
            _sessions[res] = ort.InferenceSession(str(ASSETS / MODELS[res]["file"]), sess_options=so, providers=["CPUExecutionProvider"])
        return _sessions[res]


def upscale(stack10: np.ndarray, res: float = 5.0) -> np.ndarray:
    """(C, H, W) reflectance × 10 000 at 10 m → (C, fH, fW). Tiles of TILE px overlap by the model margin; only the
    centre of each tile is kept."""
    spec = MODELS[res]
    c, h, w = stack10.shape
    f = spec["factor"]
    m = -(-spec["margin"] // f)  # margin in input pixels, rounded up
    core = TILE - 2 * m
    pad = np.pad(stack10, ((0, 0), (m, m + core), (m, m + core)), mode="reflect")
    out = np.zeros((c, h * f, w * f), np.float32)
    sess = _model(res)
    for y in range(0, h, core):
        for x in range(0, w, core):
            tile = pad[:, y : y + TILE, x : x + TILE]
            res = sess.run(None, {"input": tile[None].astype(np.float32)})[0][0]
            res = res[:, m * f : (m + core) * f, m * f : (m + core) * f]
            hh, ww = min(core, h - y) * f, min(core, w - x) * f
            out[:, y * f : y * f + hh, x * f : x * f + ww] = res[:, :hh, :ww]
    return out


def keep_radiometry(y: np.ndarray, x: np.ndarray, f: int) -> np.ndarray:
    """Make each output band average back to the 10 m pixel it came from: the network adds detail, never a bias
    (the 2.5 m model, trained on SPOT, reads blue and red ~5 % low). The 10 m difference is spread smoothly
    (bilinear), so the correction does not show as blocks."""
    from PIL import Image

    c, h, w = x.shape
    down = y.reshape(c, h, f, w, f).mean(axis=(2, 4))
    out = np.empty_like(y)
    for i in range(c):
        d = Image.fromarray((x[i] - down[i]).astype(np.float32), mode="F").resize((w * f, h * f), Image.BILINEAR)
        out[i] = y[i] + np.asarray(d, np.float32)
    return out


def _buffered(geom4326, metres: float):
    g, crs = geo.to_utm(geom4326)
    return geo.project(g.buffer(metres), crs, "EPSG:4326")


def analyze(scene: dict, geom4326, index: str, resolution: float = 2.5) -> dict[str, Any]:
    """One index (or a colour composite) of one scene over one field at 2.5 m (blue / green / red / NIR layers) or
    5 m (the others): the PNG, its corners and the field statistics, like `indices.analyze` does at 10 m."""
    if not available():
        raise BadRequest("Super-resolution is not installed on this server")
    composite = index in indices.COMPOSITES
    if not composite and index not in indices.INDEX_DEFS:
        raise BadRequest(f"Unknown layer '{index}'")
    need = list(indices.COMPOSITES[index]) if composite else list(indices.INDEX_BANDS[index])
    if any(b not in BANDS for b in need):
        raise BadRequest("This layer uses a band the super-resolution models do not produce (B7); use 10 m")
    res = model_for(need, resolution)
    spec = MODELS[res]
    bands_in = spec["bands"]
    # read a margin around the field so the network sees the neighbourhood of every field pixel
    wide = indices.read_bands(scene, _buffered(geom4326, spec["margin"] / spec["factor"] * 10 + 20), bands_in)
    h, w = wide.inside.shape
    if h * w > spec["max_pixels"]:
        raise BadRequest(f"Field too large for the {res:g} m image; use 10 m")
    x = np.stack([wide.bands[b] for b in bands_in]).astype(np.float32) * 10000.0
    nodata = ~np.isfinite(x).all(axis=0) | (x <= 0).all(axis=0)  # no data reads 0 (or the -1000 offset) in every band
    if nodata.any():  # holes would smear into their neighbours: fill them with each band's median first
        for i in range(x.shape[0]):
            x[i][nodata] = float(np.nanmedian(np.where(nodata, np.nan, x[i]))) if (~nodata).any() else 0.0
    y = keep_radiometry(upscale(x, res), x, MODELS[res]["factor"]) / 10000.0
    f = spec["factor"]
    t5 = wide.transform * Affine.scale(1 / f)
    # the field's own window on the 5 m grid (the margin is dropped)
    geom_proj = geo.project(geom4326, "EPSG:4326", wide.crs)
    inside_all = geometry_mask([geom_proj], out_shape=(h * f, w * f), transform=t5, invert=True)
    rows, cols = np.where(inside_all)
    if not rows.size:
        raise BadRequest("Field is outside this scene")
    r0, r1 = max(rows.min() - 4, 0), min(rows.max() + 5, h * f)
    c0, c1 = max(cols.min() - 4, 0), min(cols.max() + 5, w * f)
    bands5 = {b: y[i, r0:r1, c0:c1] for i, b in enumerate(bands_in)}
    transform = t5 * Affine.translation(c0, r0)
    inside = inside_all[r0:r1, c0:c1]
    ok10 = ~nodata & ~indices.scl_masked(wide.bands["scl"], wide.bands)
    ok5 = np.repeat(np.repeat(ok10, f, axis=0), f, axis=1)[r0:r1, c0:c1]
    bands5["scl"] = np.repeat(np.repeat(wide.bands["scl"], f, axis=0), f, axis=1)[r0:r1, c0:c1]
    stack = indices.BandStack(bands5, inside, inside & ok5, transform, wide.crs, geom_proj)
    meta = {"resolution_m": res, "enhanced": True, "model": spec["name"], "licence": MODEL["licence"]}
    up = 1 if res <= 2.5 else 2
    if composite:
        n_inside = int(inside.sum())
        stats = {k: None for k in ("mean", "median", "std", "p10", "p90", "min", "max")}
        stats |= {"valid_fraction": round(int(stack.valid.sum()) / max(n_inside, 1), 4), "pixels": n_inside}
        png = indices.composite_png(stack.bands, inside, index, upscale=up, valid=stack.valid)
        return {"stats": stats, "png": png, "png_contrast": None, "corners": indices.corners(transform, inside.shape, wide.crs), "range": None, **meta}
    values = indices.compute(index, stack.bands)
    stats = indices.statistics(values, stack.valid, inside, index)
    ramp = indices.RAMPS[indices.INDEX_DEFS[index]["ramp"]]
    cmin, cmax = indices.render_range(index, values, stack.valid, "relative")
    return {
        "stats": stats,
        "png": indices.render_smooth(values, stack, indices.abs_ramp(index), *indices.ABS_RANGE[index], upscale=up, clouds=True),
        "png_contrast": indices.render_smooth(values, stack, ramp, cmin, cmax, upscale=up, clouds=True),
        "corners": indices.corners(transform, values.shape, wide.crs),
        "range": list(indices.ABS_RANGE[index]),
        "range_contrast": [round(cmin, 4), round(cmax, 4)],
        **meta,
    }

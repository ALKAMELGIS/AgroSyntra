"""Vegetation / moisture / water indices from Sentinel-2 L2A COGs, clipped to a field."""
import io
from dataclasses import dataclass
from typing import Any

import numpy as np
import rasterio
from affine import Affine
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.windows import Window, from_bounds
from rasterio.windows import bounds as window_bounds

from app.core.errors import BadRequest, UpstreamError
from app.services.geo import project

# SCL classes treated as invalid: no data, saturated, cloud shadow, cloud medium/high, cirrus, snow
SCL_INVALID = (0, 1, 3, 8, 9, 10, 11)

INDEX_BANDS = {"ndvi": ("nir", "red"), "ndmi": ("nir", "swir16"), "ndwi": ("green", "nir")}

RAMPS = {
    "ndvi": ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#FEE08B", "#D9EF8B", "#A6D96A", "#66BD63", "#1A9850", "#006837"],
    "ndmi": ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"],
    "ndwi": ["#F7FBFF", "#DEEBF7", "#C6DBEF", "#9ECAE1", "#6BAED6", "#4292C6", "#2171B5", "#08519C", "#08306B"],
    "zones": ["#E9D8A6", "#C9D77E", "#8CC46B", "#4FA65F", "#1F7A4D", "#0B4F35", "#06331F"],
    "productivity": ["#B42318", "#F04438", "#FDB022", "#FEE08B", "#A6D96A", "#32D583", "#039855", "#05603A"],
}
ABS_RANGE = {"ndvi": (0.0, 0.9), "ndmi": (-0.2, 0.6), "ndwi": (-0.6, 0.2)}

GDAL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "AWS_NO_SIGN_REQUEST": "YES",
    "GDAL_HTTP_MULTIRANGE": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF,.tiff",
    "VSI_CACHE": "TRUE",
    "GDAL_HTTP_MAX_RETRY": "3",
    "GDAL_HTTP_RETRY_DELAY": "1",
}


@dataclass
class BandStack:
    bands: dict[str, np.ndarray]  # reflectance float32
    inside: np.ndarray  # pixels inside the field polygon
    valid: np.ndarray  # inside & cloud-free & has data
    transform: Affine
    crs: Any
    geom_proj: Any


def _scale_offset(asset: dict, scene: dict) -> tuple[float, float]:
    scale = asset.get("scale") or 1e-4
    if scene.get("boa_offset_applied"):
        return float(scale), 0.0
    offset = asset.get("offset")
    if offset is None:
        baseline = scene.get("processing_baseline")
        offset = -0.1 if baseline and baseline >= "04.00" else 0.0
    return float(scale), float(offset)


def read_bands(scene: dict, geom4326, names: list[str]) -> BandStack:
    assets = scene["assets"]
    missing = [n for n in [*names, "red", "scl"] if n not in assets]
    if missing:
        raise UpstreamError(f"Scene {scene['id']} missing assets: {missing}")
    try:
        with rasterio.Env(**GDAL_ENV):
            with rasterio.open(assets["red"]["href"]) as ref:
                crs = ref.crs
                geom_proj = project(geom4326, "EPSG:4326", crs)
                b = geom_proj.buffer(20).bounds
                win = from_bounds(*b, transform=ref.transform).round_offsets().round_lengths()
                full = Window(0, 0, ref.width, ref.height)
                try:
                    win.intersection(full)
                except rasterio.errors.WindowError as e:
                    raise BadRequest("Field is outside this scene") from e
                transform = ref.window_transform(win)
                shape = (int(win.height), int(win.width))
                wb = window_bounds(win, ref.transform)
            if shape[0] * shape[1] > 4_000_000:
                raise BadRequest("Field too large for interactive analysis")
            out: dict[str, np.ndarray] = {}
            raw_nodata = np.zeros(shape, dtype=bool)
            for name in dict.fromkeys([*names, "scl"]):
                with rasterio.open(assets[name]["href"]) as src:
                    w = from_bounds(*wb, transform=src.transform)
                    rs = Resampling.nearest if name == "scl" else Resampling.bilinear
                    arr = src.read(1, window=w, out_shape=shape, resampling=rs, boundless=True, fill_value=0)
                if name == "scl":
                    out[name] = arr.astype(np.uint8)
                else:
                    raw_nodata |= arr == 0
                    s, o = _scale_offset(assets[name], scene)
                    out[name] = arr.astype(np.float32) * s + o
    except rasterio.errors.RasterioIOError as e:
        raise UpstreamError(f"Could not read imagery for scene {scene['id']}: {e}") from e
    inside = geometry_mask([geom_proj], out_shape=shape, transform=transform, invert=True)
    valid = inside & ~raw_nodata & ~np.isin(out["scl"], SCL_INVALID)
    return BandStack(out, inside, valid, transform, crs, geom_proj)


def compute(index: str, bands: dict[str, np.ndarray]) -> np.ndarray:
    if index not in INDEX_BANDS:
        raise BadRequest(f"Unknown index '{index}'. Use one of {sorted(INDEX_BANDS)}")
    a, b = (bands[k] for k in INDEX_BANDS[index])
    with np.errstate(divide="ignore", invalid="ignore"):
        v = (a - b) / (a + b)
    return np.clip(np.nan_to_num(v, nan=0.0, posinf=0.0, neginf=0.0), -1, 1).astype(np.float32)


def statistics(values: np.ndarray, valid: np.ndarray, inside: np.ndarray) -> dict[str, float | None]:
    n_inside = int(inside.sum())
    v = values[valid]
    if v.size == 0:
        return {"mean": None, "median": None, "std": None, "p10": None, "p90": None, "min": None, "max": None,
                "valid_fraction": 0.0, "pixels": n_inside}
    p10, med, p90 = np.percentile(v, [10, 50, 90])
    return {
        "mean": round(float(v.mean()), 4), "median": round(float(med), 4), "std": round(float(v.std()), 4),
        "p10": round(float(p10), 4), "p90": round(float(p90), 4),
        "min": round(float(v.min()), 4), "max": round(float(v.max()), 4),
        "valid_fraction": round(v.size / max(n_inside, 1), 4), "pixels": n_inside,
    }


def _hex(h: str) -> tuple[int, int, int]:
    return int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)


def colorize(values: np.ndarray, valid: np.ndarray, ramp: list[str], vmin: float, vmax: float, upscale: int = 4) -> bytes:
    stops = np.array([_hex(c) for c in ramp], dtype=np.float32)
    t = np.clip((values - vmin) / max(vmax - vmin, 1e-6), 0, 1) * (len(ramp) - 1)
    xs = np.arange(len(ramp))
    rgba = np.zeros((*values.shape, 4), dtype=np.uint8)
    for ch in range(3):
        rgba[..., ch] = np.interp(t, xs, stops[:, ch]).astype(np.uint8)
    rgba[..., 3] = np.where(valid, 255, 0)
    img = Image.fromarray(rgba, "RGBA")
    if upscale > 1:
        img = img.resize((img.width * upscale, img.height * upscale), Image.NEAREST)
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def colorize_classes(classes: np.ndarray, valid: np.ndarray, n: int, upscale: int = 4) -> bytes:
    ramp = RAMPS["zones"][:max(n, 2)] if n <= len(RAMPS["zones"]) else RAMPS["zones"]
    return colorize(classes.astype(np.float32), valid & (classes > 0), ramp, 1, max(n, 2), upscale)


def corners(transform: Affine, shape: tuple[int, int], crs) -> list[list[float]]:
    from shapely.geometry import MultiPoint

    h, w = shape
    pts = [transform @ (0, 0), transform @ (w, 0), transform @ (w, h), transform @ (0, h)]
    mp = project(MultiPoint(pts), crs, "EPSG:4326")
    return [[round(p.x, 7), round(p.y, 7)] for p in mp.geoms]


def render_range(index: str, values: np.ndarray, valid: np.ndarray, stretch: str) -> tuple[float, float]:
    if stretch == "relative" and valid.any():
        lo, hi = np.percentile(values[valid], [2, 98])
        if hi - lo > 0.02:
            return float(lo), float(hi)
    return ABS_RANGE[index]


def analyze(scene: dict, geom4326, index: str, stretch: str = "absolute") -> dict[str, Any]:
    if index not in INDEX_BANDS:
        raise BadRequest(f"Unknown index '{index}'")
    stack = read_bands(scene, geom4326, list(INDEX_BANDS[index]))
    values = compute(index, stack.bands)
    stats = statistics(values, stack.valid, stack.inside)
    vmin, vmax = render_range(index, values, stack.valid, stretch)
    return {
        "stats": stats,
        "png": colorize(values, stack.valid, RAMPS[index], vmin, vmax),
        "corners": corners(stack.transform, values.shape, stack.crs),
        "range": [round(vmin, 4), round(vmax, 4)],
        "values": values,
        "stack": stack,
    }

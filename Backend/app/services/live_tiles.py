"""Live Sentinel-2 map tiles (XYZ, Web Mercator) straight from the Cloud-Optimized GeoTIFFs — no pre-computed image.

Each 256 px tile reads only the COG windows/overviews it needs (ranged HTTP), computes the index, colours it with
the index ramp and clips it to the field (AOI). Tiles are cached in memory, so panning back is instant.
"""
from __future__ import annotations

import io
import math
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds as transform_from_bounds
from rasterio.vrt import WarpedVRT

from app.core.errors import BadRequest, UpstreamError
from app.services import indices
from app.services.geo import project

TILE = 256
_R = 6378137.0
_CACHE: OrderedDict[tuple, bytes] = OrderedDict()
_CACHE_MAX = 600
_lock = threading.Lock()


def _empty() -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (TILE, TILE), (0, 0, 0, 0)).save(buf, "PNG")
    return buf.getvalue()


EMPTY_PNG = _empty()


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """Web-Mercator bounds of an XYZ tile."""
    n = 2 ** z
    size = 2 * math.pi * _R / n
    minx = -math.pi * _R + x * size
    maxy = math.pi * _R - y * size
    return minx, maxy - size, minx + size, maxy


def _read_tile(href: str, bounds, resampling: Resampling) -> np.ndarray:
    """Warp just this tile's footprint (GDAL picks the matching COG overview) onto a 256 px Web-Mercator grid."""
    t = transform_from_bounds(*bounds, TILE, TILE)
    with rasterio.Env(**indices.GDAL_ENV), rasterio.open(href) as src, \
            WarpedVRT(src, crs="EPSG:3857", transform=t, width=TILE, height=TILE, resampling=resampling, src_nodata=0, nodata=0) as vrt:
        return vrt.read(1)


_RAW: OrderedDict[tuple, dict] = OrderedDict()
_RAW_MAX = 300


def _tile_bands(scene: dict, names: list[str], z: int, x: int, y: int) -> dict[str, np.ndarray]:
    """Raw band windows for one tile, cached — several fields (and layers) on the same scene share one read."""
    assets = scene.get("assets") or {}
    out: dict[str, np.ndarray] = {}
    todo = []
    with _lock:
        for n in names:
            hit = _RAW.get((scene["id"], n, z, x, y))
            if hit is not None:
                out[n] = hit["a"]
                _RAW.move_to_end((scene["id"], n, z, x, y))
            else:
                todo.append(n)
    if todo:
        missing = [n for n in todo if n not in assets]
        if missing:
            raise UpstreamError(f"Scene {scene['id']} has no {missing} assets for live tiles")
        bounds = tile_bounds(z, x, y)

        def one(name: str):
            rs = Resampling.nearest if name == "scl" else Resampling.bilinear
            return name, _read_tile(assets[name]["href"], bounds, rs)

        try:
            with ThreadPoolExecutor(max_workers=len(todo)) as pool:
                got = dict(pool.map(one, todo))
        except rasterio.errors.RasterioIOError as e:
            raise UpstreamError(f"Could not read imagery for scene {scene['id']}: {e}") from e
        with _lock:
            for n, a in got.items():
                _RAW[(scene["id"], n, z, x, y)] = {"a": a}
            while len(_RAW) > _RAW_MAX:
                _RAW.popitem(last=False)
        out |= got
    return out


def rgba_tile(scene: dict, geom4326, layer: str, z: int, x: int, y: int, vmin: float | None = None, vmax: float | None = None) -> np.ndarray | None:
    """RGBA array (256×256) of `layer` clipped to `geom4326` (None: the whole tile, e.g. true colour around a field),
    or None when the geometry misses the tile."""
    if layer not in indices.INDEX_DEFS and layer not in indices.COMPOSITES:
        raise BadRequest(f"Unknown layer '{layer}'")
    bounds = tile_bounds(z, x, y)
    g3857 = project(geom4326, "EPSG:4326", "EPSG:3857") if geom4326 is not None else None
    if g3857 is not None:
        gx0, gy0, gx1, gy1 = g3857.bounds
        if gx1 < bounds[0] or gx0 > bounds[2] or gy1 < bounds[1] or gy0 > bounds[3]:
            return None
    assets = scene.get("assets") or {}
    bands = list(indices.COMPOSITES[layer]) if layer in indices.COMPOSITES else list(indices.INDEX_BANDS[layer])
    raw = _tile_bands(scene, list(dict.fromkeys([*bands, "scl"])), z, x, y)
    data = {}
    nodata = np.zeros((TILE, TILE), bool)
    for n in bands:
        nodata |= raw[n] == 0
        s_, o = indices._scale_offset(assets[n], scene)
        data[n] = raw[n].astype(np.float32) * s_ + o
    transform = transform_from_bounds(*bounds, TILE, TILE)
    inside = geometry_mask([g3857], out_shape=(TILE, TILE), transform=transform, invert=True, all_touched=False) if g3857 is not None \
        else np.ones((TILE, TILE), bool)
    if not inside.any():
        return None
    scl = raw["scl"].astype(np.uint8)
    cloud = inside & ~nodata & np.isin(scl, indices.SCL_INVALID)
    valid = inside & ~nodata & ~cloud
    if layer in indices.COMPOSITES:
        rgb = np.stack([data[b] for b in indices.COMPOSITES[layer]], axis=-1)
        img8 = indices.rgb8(rgb, layer)  # fixed range: neighbouring tiles must match
        rgba = np.dstack([img8, np.where(inside & ~nodata, 255, 0).astype(np.uint8)])
        # true colour: the clouds as photographed
        return rgba
    values = indices.compute(layer, data)
    lo, hi = (vmin, vmax) if vmin is not None and vmax is not None and vmax > vmin else indices.ABS_RANGE[layer]
    ramp = indices.RAMPS[indices.INDEX_DEFS[layer]["ramp"]]
    stops = np.array([indices._hex(c) for c in ramp], dtype=np.float32)
    t = np.clip((values - lo) / max(hi - lo, 1e-6), 0, 1) * (len(ramp) - 1)
    rgba = np.zeros((TILE, TILE, 4), np.uint8)
    for ch in range(3):
        rgba[..., ch] = np.interp(t, np.arange(len(ramp)), stops[:, ch]).astype(np.uint8)
    rgba[..., 3] = np.where(valid, 255, 0)
    if cloud.any():  # clouds over the field drawn as clouds (same look as the stored images), the index under thin ones
        st = indices.BandStack({**data, "scl": scl}, inside & ~nodata, valid, transform, None, None)
        cl = indices.cloud_layer(st)
        if cl is not None:
            from PIL import ImageFilter

            crgb, ca = cl
            ca = np.asarray(Image.fromarray((ca * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float32) / 255
            ca *= inside & ~nodata
            base = rgba[..., :3].astype(np.float32)
            crgb = np.where(cloud[..., None], crgb, 235)
            base[cloud] = crgb[cloud]  # no index under the cloud on a tile (no neighbours to fill from): the cloud itself
            rgba[..., :3] = np.clip(base * (1 - ca[..., None]) + crgb * ca[..., None], 0, 255).astype(np.uint8)
            rgba[..., 3] = np.where(valid | cloud | (ca > 0.02), 255, 0)
    return rgba


def encode(rgba: np.ndarray | None) -> bytes:
    if rgba is None or not rgba[..., 3].any():
        return EMPTY_PNG
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=False, compress_level=3)
    return buf.getvalue()


def _cached(key: tuple, make) -> bytes:
    with _lock:
        hit = _CACHE.get(key)
        if hit is not None:
            _CACHE.move_to_end(key)
            return hit
    png = make()
    with _lock:
        _CACHE[key] = png
        while len(_CACHE) > _CACHE_MAX:
            _CACHE.popitem(last=False)
    return png


def render(scene: dict, geom4326, layer: str, z: int, x: int, y: int, vmin: float | None = None, vmax: float | None = None) -> bytes:
    key = (scene["id"], layer, z, x, y, vmin, vmax, geom4326.wkb_hex[:64] if geom4326 is not None else "-", len(geom4326.wkb) if geom4326 is not None else 0)
    return _cached(key, lambda: encode(rgba_tile(scene, geom4326, layer, z, x, y, vmin, vmax)))


def render_farm(parts: list[tuple[dict, object, float | None, float | None]], layer: str, z: int, x: int, y: int, key: tuple) -> bytes:
    """Many fields in one tile, each from its own latest clear scene (and its own contrast range)."""
    def make() -> bytes:
        out = np.zeros((TILE, TILE, 4), np.uint8)
        for scene, geom, lo, hi in parts:
            try:
                a = rgba_tile(scene, geom, layer, z, x, y, lo, hi)
            except UpstreamError:
                continue  # one unreadable scene must not blank the farm
            if a is not None:
                m = a[..., 3] > 0
                out[m] = a[m]
        return encode(out)
    return _cached(("farm", layer, z, x, y, *key), make)


def forget_all() -> None:
    """Drop rendered tiles (a deleted field must not be drawn from memory)."""
    with _lock:
        _CACHE.clear()

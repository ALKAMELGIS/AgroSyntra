"""Live Sentinel-2 map tiles (XYZ, Web Mercator) straight from the Cloud-Optimized GeoTIFFs — no pre-computed image.

Each 256 px tile reads only the COG windows/overviews it needs (ranged HTTP), computes the index, colours it with
the index ramp and clips it to the field (AOI). Tiles are cached in memory, so panning back is instant.

Kept light on purpose:
 - remote COGs stay open per worker thread (no new HTTP handshake + header read for every tile and band);
 - a band window wanted by several tiles/fields at the same moment is read once (the others wait for that read);
 - index tiles are written as 8-bit palette PNGs (the ramp in 254 steps): several times smaller and faster to encode
   than RGBA, same colours on screen;
 - a tile clipped to a field is cut from that field's band window (one read per band for the whole field, kept in
   memory and on disk by the analysis), so opening the map costs no remote reads once a field has been analysed.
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
from app.services.geo import area_ha, project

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
    n = 2**z
    size = 2 * math.pi * _R / n
    minx = -math.pi * _R + x * size
    maxy = math.pi * _R - y * size
    return minx, maxy - size, minx + size, maxy


_local = threading.local()
_OPEN_MAX = 32  # open COGs kept per worker thread


def _open(href: str):
    """The COG opened once per worker thread and reused: opening a remote file costs round trips (header, IFDs)."""
    ds: OrderedDict | None = getattr(_local, "ds", None)
    if ds is None:
        ds = _local.ds = OrderedDict()
    src = ds.get(href)
    if src is not None and not src.closed:
        ds.move_to_end(href)
        return src
    src = ds[href] = rasterio.open(href)
    while len(ds) > _OPEN_MAX:
        ds.popitem(last=False)[1].close()
    return src


def _read_tile(href: str, bounds, resampling: Resampling) -> np.ndarray:
    """Warp just this tile's footprint (GDAL picks the matching COG overview) onto a 256 px Web-Mercator grid."""
    t = transform_from_bounds(*bounds, TILE, TILE)
    with rasterio.Env(**indices.GDAL_ENV):
        try:
            src = _open(href)
        except rasterio.errors.RasterioIOError:
            getattr(_local, "ds", {}).pop(href, None)
            raise
        with WarpedVRT(src, crs="EPSG:3857", transform=t, width=TILE, height=TILE, resampling=resampling, src_nodata=0, nodata=0) as vrt:
            return vrt.read(1)


# band reads run on long-lived threads (so each keeps its open COGs); identical reads in flight are shared
_BANDS = ThreadPoolExecutor(max_workers=12, thread_name_prefix="tile-bands")
_INFLIGHT: dict[tuple, object] = {}


_RAW: OrderedDict[tuple, dict] = OrderedDict()
_RAW_MAX = 300


def _tile_bands(scene: dict, names: list[str], z: int, x: int, y: int) -> dict[str, np.ndarray]:
    """Raw band windows for one tile, cached — several fields (and layers) on the same scene share one read, and a read
    already running for another request is waited for instead of being repeated."""
    assets = scene.get("assets") or {}
    out: dict[str, np.ndarray] = {}
    missing = [n for n in names if n not in assets]
    if missing:
        raise UpstreamError(f"Scene {scene['id']} has no {missing} assets for live tiles")
    bounds = tile_bounds(z, x, y)
    waits = {}
    with _lock:
        for n in names:
            k = (scene["id"], n, z, x, y)
            hit = _RAW.get(k)
            if hit is not None:
                out[n] = hit["a"]
                _RAW.move_to_end(k)
            elif k in _INFLIGHT:
                waits[n] = _INFLIGHT[k]
            else:
                rs = Resampling.nearest if n == "scl" else Resampling.bilinear
                waits[n] = _INFLIGHT[k] = _BANDS.submit(_read_tile, assets[n]["href"], bounds, rs)
    try:
        for n, fut in waits.items():
            out[n] = fut.result()
    except rasterio.errors.RasterioIOError as e:
        raise UpstreamError(f"Could not read imagery for scene {scene['id']}: {e}") from e
    finally:
        with _lock:
            for n, fut in waits.items():
                k = (scene["id"], n, z, x, y)
                if _INFLIGHT.get(k) is fut:
                    del _INFLIGHT[k]
                    if fut.done() and not fut.exception():
                        _RAW[k] = {"a": fut.result()}
            while len(_RAW) > _RAW_MAX:
                _RAW.popitem(last=False)
    return out


FIELD_WINDOW_MAX_HA = 2_000  # larger fields: per-tile reads (a whole window would be too big for one tile)


def _field_tile_bands(scene: dict, geom4326, names: list[str], z: int, x: int, y: int):
    """Reflectance + SCL of one tile cut from the field's cached band window (indices.read_bands_cached): every tile of
    the field — at every zoom — comes from one read per band, which the analysis has usually saved on disk already."""
    from rasterio.warp import reproject

    st = indices.read_bands_cached(scene, geom4326, names, superset=False)
    t = transform_from_bounds(*tile_bounds(z, x, y), TILE, TILE)
    coarse = 156543.034 / 2**z * math.cos(math.radians(geom4326.centroid.y)) > 12  # tile pixel coarser than 10 m
    data: dict[str, np.ndarray] = {}
    for n in names:
        dst = np.full((TILE, TILE), np.nan, np.float32)
        reproject(
            st.bands[n],
            dst,
            src_transform=st.transform,
            src_crs=st.crs,
            dst_transform=t,
            dst_crs="EPSG:3857",
            resampling=Resampling.average if coarse else Resampling.bilinear,
            src_nodata=np.nan,
            dst_nodata=np.nan,
        )
        data[n] = dst
    scl = np.zeros((TILE, TILE), np.uint8)
    reproject(st.bands["scl"], scl, src_transform=st.transform, src_crs=st.crs, dst_transform=t, dst_crs="EPSG:3857", resampling=Resampling.nearest, src_nodata=None, dst_nodata=0)
    nodata = scl == 0
    for a in data.values():
        nodata |= ~np.isfinite(a)
    return data, scl, nodata


def prewarm(items: list[tuple[dict, object, str]]) -> None:
    """Read the band windows the farm map is about to draw (scene, field, index) in the background, so its first tiles
    are cut from memory. Reads already cached or in flight are shared (read_bands_cached is single-flight)."""

    def one(it):
        scene, geom, index = it
        try:
            if area_ha(geom) <= FIELD_WINDOW_MAX_HA:
                indices.read_bands_cached(scene, geom, list(indices.INDEX_BANDS[index]), superset=False)
        except Exception:  # noqa: BLE001 - warming is best effort; the tile itself reports real errors
            pass

    for it in items:
        _BANDS.submit(one, it)


_LUT: dict[str, np.ndarray] = {}


def _lut(layer: str, classed: bool = False, n: int | None = None) -> np.ndarray:
    """The index colours in 254 steps (+ transparent at 255) as an RGBA table: colour = LUT[step]. `classed`: the
    absolute view, flat class colours over the index's display range; else the smooth ramp (Contrast)."""
    d = indices.INDEX_DEFS[layer]
    name = (d.get("ramp_abs") or d["ramp"]) if classed else d["ramp"]
    if classed and n:
        return _lut_classes(name, n)
    hit = _LUT.get(name)
    if hit is None:
        ramp = indices.RAMPS[name]
        stops = np.array([indices._hex(c) for c in ramp], dtype=np.float32)
        t = np.linspace(0, len(ramp) - 1, 255)
        hit = np.zeros((256, 4), np.uint8)
        for ch in range(3):
            hit[:255, ch] = np.round(np.interp(t, np.arange(len(ramp)), stops[:, ch])).astype(np.uint8)
        hit[:255, 3] = 255
        _LUT[name] = hit
    return hit


def _lut_classes(name: str, n: int) -> np.ndarray:
    """`n` equal classes over the display range, the same colours: class k takes the ramp's colour at k / (n − 1),
    so 5 classes are the ramp's own colours and 10 / 15 add the shades between them."""
    key = f"{name}#{n}"
    hit = _LUT.get(key)
    if hit is None:
        ramp = list(dict.fromkeys(indices.RAMPS[name]))  # the class colours (the ramp repeats each one)
        stops = np.array([indices._hex(c) for c in ramp], dtype=np.float32)
        cls = np.minimum((np.arange(255) * n) // 255, n - 1)
        t = cls / max(n - 1, 1) * (len(ramp) - 1)
        hit = np.zeros((256, 4), np.uint8)
        for ch in range(3):
            hit[:255, ch] = np.round(np.interp(t, np.arange(len(ramp)), stops[:, ch])).astype(np.uint8)
        hit[:255, 3] = 255
        _LUT[key] = hit
    return hit


class Steps:
    """An index tile as ramp steps (uint8, 255 = transparent): encoded as a palette PNG."""

    __slots__ = ("classed", "layer", "n", "q")

    def __init__(self, layer: str, q: np.ndarray, classed: bool = False, n: int | None = None):
        self.layer, self.q, self.classed, self.n = layer, q, classed, n

    def rgba(self) -> np.ndarray:
        return _lut(self.layer, self.classed, self.n)[self.q]


def rgba_tile(scene: dict, geom4326, layer: str, z: int, x: int, y: int, vmin: float | None = None, vmax: float | None = None, steps: bool = False, n: int | None = None) -> np.ndarray | Steps | None:
    """RGBA array (256×256) of `layer` clipped to `geom4326` (None: the whole tile, e.g. true colour around a field),
    or None when the geometry misses the tile. With `steps`, a cloud-free index tile comes back as ramp steps."""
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
    if geom4326 is not None and area_ha(geom4326) <= FIELD_WINDOW_MAX_HA:
        data, scl, nodata = _field_tile_bands(scene, geom4326, bands, z, x, y)
    else:
        raw = _tile_bands(scene, list(dict.fromkeys([*bands, "scl"])), z, x, y)
        data = {}
        nodata = np.zeros((TILE, TILE), bool)
        for n in bands:
            nodata |= raw[n] == 0
            s_, o = indices._scale_offset(assets[n], scene)
            data[n] = raw[n].astype(np.float32) * s_ + o
        scl = raw["scl"].astype(np.uint8)
    transform = transform_from_bounds(*bounds, TILE, TILE)
    inside = geometry_mask([g3857], out_shape=(TILE, TILE), transform=transform, invert=True, all_touched=False) if g3857 is not None else np.ones((TILE, TILE), bool)
    if not inside.any():
        return None
    cloud = inside & ~nodata & indices.scl_masked(scl, data)
    valid = inside & ~nodata & ~cloud
    if layer in indices.COMPOSITES:
        rgb = np.stack([data[b] for b in indices.COMPOSITES[layer]], axis=-1)
        img8 = indices.rgb8(rgb, layer)  # fixed range: neighbouring tiles must match
        rgba = np.dstack([img8, np.where(inside & ~nodata, 255, 0).astype(np.uint8)])
        # true colour: the clouds as photographed
        return rgba
    values = indices.compute(layer, data)
    stretched = vmin is not None and vmax is not None and vmax > vmin
    lo, hi = (vmin, vmax) if stretched else indices.ABS_RANGE[layer]
    with np.errstate(invalid="ignore"):
        q = np.round(np.clip((values - lo) / max(hi - lo, 1e-6), 0, 1) * 254)
    q = np.where(valid & np.isfinite(q), q, 255).astype(np.uint8)
    if not cloud.any():
        return Steps(layer, q, not stretched, n) if steps else Steps(layer, q, not stretched, n).rgba()
    rgba = Steps(layer, q, not stretched, n).rgba()
    # clouds over the field drawn as clouds (same look as the stored images), the index under thin ones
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


def encode(img: np.ndarray | Steps | None) -> bytes:
    if img is None:
        return EMPTY_PNG
    buf = io.BytesIO()
    if isinstance(img, Steps):
        if (img.q == 255).all():
            return EMPTY_PNG
        lut = _lut(img.layer, img.classed, img.n)
        im = Image.fromarray(img.q, "P")
        im.putpalette(lut[:, :3].reshape(-1).tolist())
        im.save(buf, "PNG", optimize=False, compress_level=6, transparency=bytes(lut[:, 3].tolist()))  # tRNS: step 255 clear
        return buf.getvalue()
    if not img[..., 3].any():
        return EMPTY_PNG
    Image.fromarray(img, "RGBA").save(buf, "PNG", optimize=False, compress_level=3)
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


def render(scene: dict, geom4326, layer: str, z: int, x: int, y: int, vmin: float | None = None, vmax: float | None = None, n: int | None = None) -> bytes:
    import hashlib

    # the whole boundary in the key: a boundary edit that keeps the point count must not reuse the old clip
    key = (scene["id"], layer, z, x, y, vmin, vmax, n, hashlib.sha1(geom4326.wkb).hexdigest() if geom4326 is not None else "-")
    return _cached(key, lambda: encode(rgba_tile(scene, geom4326, layer, z, x, y, vmin, vmax, steps=True, n=n)))


def render_farm(parts: list[tuple[dict, object, float | None, float | None]], layer: str, z: int, x: int, y: int, key: tuple, n: int | None = None) -> bytes:
    """Many fields in one tile, each from its own latest clear scene (and its own contrast range)."""
    classed = all(lo is None for _, _, lo, _ in parts)  # the absolute view: class colours

    def make() -> bytes:
        q: np.ndarray | None = None  # all parts as ramp steps → one palette tile
        out: np.ndarray | None = None  # any part with clouds → RGBA
        for scene, geom, lo, hi in parts:
            try:
                a = rgba_tile(scene, geom, layer, z, x, y, lo, hi, steps=True, n=n)
            except UpstreamError:
                continue  # one unreadable scene must not blank the farm
            if a is None:
                continue
            if isinstance(a, Steps) and out is None:
                if q is None:
                    q = np.full((TILE, TILE), 255, np.uint8)
                m = a.q != 255
                q[m] = a.q[m]
                continue
            if out is None:
                out = Steps(layer, q, classed, n).rgba() if q is not None else np.zeros((TILE, TILE, 4), np.uint8)
            a = a.rgba() if isinstance(a, Steps) else a
            m = a[..., 3] > 0
            out[m] = a[m]
        if out is not None:
            return encode(out)
        return encode(Steps(layer, q, classed, n)) if q is not None and layer in indices.INDEX_DEFS else EMPTY_PNG

    return _cached(("farm", layer, z, x, y, n, *key), make)

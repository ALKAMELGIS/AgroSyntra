"""OpenLandMap (OpenGeoHub): open global maps of soil, land cover, terrain and climate, read straight from the
official Cloud-Optimized GeoTIFFs — no third-party service in between.

Where the files come from
- The official STAC catalogue (``STAC_BASE``/catalog.json → <collection>/collection.json → items → assets) is read first,
  so a newer version of a layer published by OpenLandMap is picked up automatically (cached for a week).
- If the catalogue cannot be reached, the documented OpenLandMap file-naming convention gives the file directly
  (``ARCO_BASE`` + variable_method_type_resolution_depth_start_end_go_epsg.4326_version.tif).

What it gives the system
- ``profile(field)``: per-field statistics (mean over the field's pixels, or the main class and its share): soil pH, organic
  carbon, sand, bulk density and water content at each standard depth, USDA texture class, land cover over the years
  (GLC_FCS30D, 30 m), elevation (30 m) and long-term rainfall.
- ``point(lat, lon)``: the same values at one place (map click).
- ``tile(layer, …)``: XYZ map tiles drawn from the COG overviews, coloured with the layer's legend.

Values are model predictions (250 m soil, 30 m land cover) — good for planning and comparison, not a replacement for
a soil sample. Licences: CC-BY-SA 4.0 (soil, terrain, climate), CC-BY 4.0 (land cover); attribution is shown in the app.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import xml.etree.ElementTree as ET
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import httpx
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds as transform_from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.windows import from_bounds as window_from_bounds

from app.services import indices
from app.services.live_tiles import EMPTY_PNG, TILE, encode, tile_bounds

STAC_BASE = os.environ.get("OPENLANDMAP_STAC", "https://s3.eu-central-1.wasabisys.com/stac/openlandmap").rstrip("/")
ARCO_BASE = os.environ.get("OPENLANDMAP_ARCO", "https://s3.openlandmap.org/arco").rstrip("/")
ATTRIBUTION = "© OpenLandMap / OpenGeoHub Foundation"
SOIL_DEPTHS = ["b0cm", "b10cm", "b30cm", "b60cm", "b100cm", "b200cm"]
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
LC_YEARS = list(range(1985, 2023))

# GLC_FCS30D legend (Zhang et al.); the official QML style from OpenLandMap overrides labels and colours when reachable
GLC_FCS30D = {
    10: ("Rainfed cropland", "#ffff64"),
    11: ("Herbaceous cover cropland", "#ffff64"),
    12: ("Tree or shrub cover cropland (orchard)", "#ffff00"),
    20: ("Irrigated cropland", "#aaf0f0"),
    51: ("Open evergreen broadleaved forest", "#4c7300"),
    52: ("Closed evergreen broadleaved forest", "#006400"),
    61: ("Open deciduous broadleaved forest", "#a8c800"),
    62: ("Closed deciduous broadleaved forest", "#00a000"),
    71: ("Open evergreen needle-leaved forest", "#005000"),
    72: ("Closed evergreen needle-leaved forest", "#003c00"),
    81: ("Open deciduous needle-leaved forest", "#286400"),
    82: ("Closed deciduous needle-leaved forest", "#285000"),
    91: ("Open mixed-leaf forest", "#a0b432"),
    92: ("Closed mixed-leaf forest", "#788200"),
    120: ("Shrubland", "#966400"),
    121: ("Evergreen shrubland", "#964b00"),
    122: ("Deciduous shrubland", "#966400"),
    130: ("Grassland", "#ffb432"),
    140: ("Lichens and mosses", "#ffdcd2"),
    150: ("Sparse vegetation", "#ffebaf"),
    152: ("Sparse shrubland", "#ffd278"),
    153: ("Sparse herbaceous", "#ffebaf"),
    181: ("Swamp", "#00a884"),
    182: ("Marsh", "#73ffdf"),
    183: ("Flooded flat", "#9ebb3b"),
    184: ("Saline", "#828282"),
    185: ("Mangrove", "#f57ab6"),
    186: ("Salt marsh", "#66cdab"),
    187: ("Tidal flat", "#444f89"),
    190: ("Impervious surfaces", "#c31400"),
    200: ("Bare areas", "#fff5d7"),
    201: ("Consolidated bare areas", "#dcdcdc"),
    202: ("Unconsolidated bare areas", "#fff5d7"),
    210: ("Water body", "#0046c8"),
    220: ("Permanent ice and snow", "#ffffff"),
}
TEXTURE = {
    1: ("Clay", "#d5c36b"),
    2: ("Silty clay", "#b96947"),
    3: ("Sandy clay", "#9d3706"),
    4: ("Clay loam", "#ae868f"),
    5: ("Silty clay loam", "#f86714"),
    6: ("Sandy clay loam", "#46d143"),
    7: ("Loam", "#368f20"),
    8: ("Silt loam", "#3e5a14"),
    9: ("Sandy loam", "#ffd557"),
    10: ("Silt", "#fff72e"),
    11: ("Loamy sand", "#ff5a9d"),
    12: ("Sand", "#ff005b"),
}

# key → definition. tpl placeholders: {dp} depth, {dt} start_end dates, {mon} month
LAYERS: dict[str, dict] = {
    "ph": {
        "title": "Soil pH (H₂O)",
        "title_ar": "حموضة التربة pH",
        "collection": "ph.h2o_usda.4c1a2a",
        "kind": "continuous",
        "tpl": "ph.h2o_usda.4c1a2a_m_250m_{dp}_{dt}_go_epsg.4326_v0.2.tif",
        "dt": "19500101_20171231",
        "depths": SOIL_DEPTHS,
        "unit": "pH",
        "scale": 0.1,
        "range": [4.5, 9.0],
        "ramp": ["#d7191c", "#fdae61", "#ffffbf", "#abd9e9", "#2c7bb6"],
        "res": "250 m",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.1475459",
    },
    "soc": {
        "title": "Soil organic carbon",
        "title_ar": "الكربون العضوي في التربة",
        "collection": "organic.carbon_usda.6a1c",
        "kind": "continuous",
        "tpl": "organic.carbon_usda.6a1c_m_250m_{dp}_{dt}_go_epsg.4326_v0.2.tif",
        "dt": "19500101_20171231",
        "depths": SOIL_DEPTHS,
        "unit": "g/kg",
        "scale": 5.0,
        "range": [0, 40],
        "ramp": ["#fff7ec", "#fdd49e", "#fc8d59", "#b30000", "#4a1486"],
        "res": "250 m",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.1475457",
    },
    "sand": {
        "title": "Sand content",
        "title_ar": "نسبة الرمل",
        "collection": "sand.wfraction_usda.3a1a1a",
        "kind": "continuous",
        "tpl": "sand.wfraction_usda.3a1a1a_m_250m_{dp}_{dt}_go_epsg.4326_v0.2.tif",
        "dt": "19500101_20171231",
        "depths": ["b0cm", "b10cm", "b60cm", "b100cm"],
        "unit": "%",
        "scale": 1.0,
        "range": [0, 100],
        "ramp": ["#5e3c99", "#b2abd2", "#f7f7f7", "#fdb863", "#e66101"],
        "res": "250 m",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.1476851",
    },
    "bulkdens": {
        "title": "Bulk density (fine earth)",
        "title_ar": "الكثافة الظاهرية",
        "collection": "bulkdens.fineearth_usda.4a1h",
        "kind": "continuous",
        "tpl": "bulkdens.fineearth_usda.4a1h_m_250m_{dp}_{dt}_go_epsg.4326_v0.2.tif",
        "dt": "19500101_20171231",
        "depths": SOIL_DEPTHS,
        "unit": "kg/m³",
        "scale": 10.0,
        "range": [900, 1800],
        "ramp": ["#edf8fb", "#b3cde3", "#8c96c6", "#8856a7", "#810f7c"],
        "res": "250 m",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.1475970",
    },
    "water33": {
        "title": "Water content at field capacity (33 kPa)",
        "title_ar": "المحتوى المائي عند السعة الحقلية",
        "collection": "watercontent.33kPa_usda.4b1c",
        "kind": "continuous",
        "tpl": "watercontent.33kPa_usda.4b1c_m_250m_{dp}_{dt}_go_epsg.4326_v0.1.tif",
        "dt": "19500101_20171231",
        "depths": ["b0cm", "b30cm", "b60cm", "b100cm", "b200cm"],
        "unit": "% vol",
        "scale": 1.0,
        "range": [0, 50],
        "ramp": ["#ffffcc", "#a1dab4", "#41b6c4", "#2c7fb8", "#253494"],
        "res": "250 m",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.2784001",
    },
    "texture": {
        "title": "Soil texture class (USDA)",
        "title_ar": "قوام التربة (USDA)",
        "collection": "texture.class_usda.tt",
        "kind": "class",
        "tpl": "texture.class_usda.tt_m_250m_{dp}_{dt}_go_epsg.4326_v0.2.tif",
        "dt": "19500101_20171231",
        "depths": SOIL_DEPTHS,
        "classes": TEXTURE,
        "qml": "texture.class_usda.tt_m.qml",
        "res": "250 m",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.1475451",
    },
    "landcover": {
        "title": "Land cover (GLC_FCS30D)",
        "title_ar": "الغطاء الأرضي (GLC_FCS30D)",
        "collection": "lc_glc.fcs30d",
        "kind": "class",
        "tpl": "lc_glc.fcs30d_c_30m_s_{dt}_go_epsg.4326_v20231026.tif",
        "years": LC_YEARS,
        "classes": GLC_FCS30D,
        "qml": "glc_fcs30d.qml",
        "res": "30 m",
        "license": "CC-BY-4.0",
        "doi": "10.5281/zenodo.8239305",
    },
    "elevation": {
        "title": "Elevation (bare-earth terrain)",
        "title_ar": "الارتفاع (سطح الأرض)",
        "collection": "dtm.bareearth_ensemble",
        "kind": "continuous",
        "tpl": "dtm.bareearth_ensemble_p10_30m_s_{dt}_go_epsg.4326_v20230211.tif",
        "dt": "20180101_20181231",
        "unit": "m",
        "scale": 1.0,
        "range": [0, 1500],
        "ramp": ["#1a9641", "#a6d96a", "#ffffbf", "#fdae61", "#d7191c"],
        "res": "30 m",
        "license": "CC-BY-SA-4.0",
    },
    "rainfall": {
        "title": "Monthly rainfall (long-term, SM2RAIN)",
        "title_ar": "الأمطار الشهرية (متوسط طويل الأمد)",
        "collection": "precipitation_sm2rain.ltm",
        "kind": "continuous",
        "tpl": "precipitation_sm2rain.{mon}_m_1km_s_{dt}_go_epsg.4326_v0.2.tif",
        "dt": "20070101_20181231",
        "months": MONTHS,
        "unit": "mm",
        "scale": 1.0,
        "range": [0, 150],
        "ramp": ["#ffffd9", "#c7e9b4", "#41b6c4", "#225ea8", "#081d58"],
        "res": "1 km",
        "license": "CC-BY-SA-4.0",
        "doi": "10.5281/zenodo.1435912",
    },
}
MAP_LAYERS = ["ph", "soc", "sand", "bulkdens", "water33", "texture", "landcover", "elevation", "rainfall"]


class OLMError(Exception):
    pass


# ------------------------------------------------------------------ the official catalogue (cached)

_CACHE_DIR: Path | None = None
_mem: dict[str, tuple[float, object]] = {}
_lock = threading.Lock()
WEEK = 7 * 86400


def _cache_dir() -> Path:
    global _CACHE_DIR
    if _CACHE_DIR is None:
        from app.core.config import get_settings

        _CACHE_DIR = Path(get_settings().storage_dir).resolve() / "cache" / "openlandmap"
        _CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return _CACHE_DIR


def _get_text(url: str, ttl: float = WEEK) -> str | None:
    """A catalogue / style file, kept on disk for a week; local paths are read directly (tests, offline mirrors)."""
    now = time.time()
    with _lock:
        hit = _mem.get(url)
        if hit and now - hit[0] < ttl:
            return hit[1]  # type: ignore[return-value]
    key = re.sub(r"[^A-Za-z0-9._-]", "_", url)[-180:]
    disk = _cache_dir() / key
    if disk.exists() and now - disk.stat().st_mtime < ttl:
        txt = disk.read_text(encoding="utf-8")
    else:
        try:
            if "://" not in url:
                txt = Path(url).read_text(encoding="utf-8")
            else:
                r = httpx.get(url, timeout=15, follow_redirects=True, headers={"User-Agent": "AgroSyntra (OpenLandMap reader)"})
                if r.status_code >= 400:
                    return disk.read_text(encoding="utf-8") if disk.exists() else None  # stale copy beats nothing
                txt = r.text
            disk.write_text(txt, encoding="utf-8")
        except (httpx.HTTPError, OSError):
            return disk.read_text(encoding="utf-8") if disk.exists() else None
    with _lock:
        _mem[url] = (now, txt)
    return txt


def _json(url: str) -> dict | None:
    t = _get_text(url)
    try:
        return json.loads(t) if t else None
    except ValueError:
        return None


def _join(base: str, href: str) -> str:
    if "://" in href or href.startswith("/"):
        return href
    root = base.rsplit("/", 1)[0]
    while href.startswith("../"):
        href, root = href[3:], root.rsplit("/", 1)[0]
    return f"{root}/{href[2:] if href.startswith('./') else href}"


def stac_tifs(collection: str) -> list[str]:
    """All data files (.tif assets) the catalogue lists for a collection."""
    col_url = f"{STAC_BASE}/{collection}/collection.json"
    col = _json(col_url)
    if not col:
        return []
    out: list[str] = []
    item_links = [ln for ln in col.get("links", []) if ln.get("rel") == "item"]

    def one(ln: dict) -> list[str]:
        url = _join(col_url, ln.get("href", ""))
        it = _json(url) or {}
        return [_join(url, a.get("href", "")) for a in (it.get("assets") or {}).values() if str(a.get("href", "")).lower().endswith(".tif")]

    with ThreadPoolExecutor(max_workers=8) as pool:
        for hrefs in pool.map(one, item_links[:80]):
            out.extend(hrefs)
    for a in (col.get("assets") or {}).values():
        if str(a.get("href", "")).lower().endswith(".tif"):
            out.append(_join(col_url, a["href"]))
    return out


_VER = re.compile(r"_v([0-9.]+)\.tif$", re.I)


def _ver_key(href: str) -> tuple:
    m = _VER.search(href)
    return tuple(int(p) if p.isdigit() else 0 for p in (m.group(1) if m else "0").split("."))


def resolve(layer: str, depth: str | None = None, year: int | None = None, month: str | None = None) -> str:
    """The data file for a layer: the newest version the catalogue lists, else the documented file name."""
    d = LAYERS[layer]
    dt = f"{year}0101_{year}1231" if year else d.get("dt", "")
    name = d["tpl"].format(dp=depth or "", dt=dt, mon=month or "")
    stem = _VER.sub("_v", name)  # everything up to the version
    cands = [h for h in stac_tifs(d["collection"]) if h.rsplit("/", 1)[-1].startswith(stem)]
    if cands:
        return max(cands, key=_ver_key)
    return f"{ARCO_BASE}/{name}"


def legend(layer: str) -> dict:
    """Legend for the app: a ramp with its range, or the classes (labels and colours from the official QML when available)."""
    d = LAYERS[layer]
    if d["kind"] == "continuous":
        return {"kind": "continuous", "unit": d["unit"], "range": d["range"], "ramp": d["ramp"]}
    classes = dict(d["classes"])
    q = _get_text(f"{ARCO_BASE}/{d['qml']}") if d.get("qml") else None
    if q:
        try:
            for item in ET.fromstring(q).iter("item"):
                v, lab, col = item.get("value"), item.get("label"), item.get("color")
                if v is not None and lab and str(v).lstrip("-").isdigit():
                    k = int(v)
                    classes[k] = (lab, col or classes.get(k, ("", "#999999"))[1])
        except ET.ParseError:
            pass
    return {"kind": "class", "classes": [{"value": k, "label": v[0], "color": v[1]} for k, v in sorted(classes.items())]}


# ------------------------------------------------------------------ reading values


def _scale(layer: str, v: float) -> float:
    d = LAYERS[layer]
    s = d.get("scale", 1.0)
    if layer == "ph" and v <= 14:  # already in pH units in some releases
        return v
    return v * s


def _open(href: str):
    return rasterio.open(href)  # GDAL reads http(s) COGs with ranged requests (vsicurl), local paths directly


def zonal(href: str, layer: str, geom4326) -> dict | None:
    """Statistics of a layer over a field: mean / min / max (continuous) or main class and class shares (classes)."""
    d = LAYERS[layer]
    minx, miny, maxx, maxy = geom4326.bounds
    with rasterio.Env(**indices.GDAL_ENV), _open(href) as src:
        win = window_from_bounds(minx, miny, maxx, maxy, transform=src.transform).round_offsets().round_lengths()
        win = win.__class__(win.col_off - 1, win.row_off - 1, max(1, win.width) + 2, max(1, win.height) + 2)
        a = src.read(1, window=win, boundless=True, fill_value=src.nodata if src.nodata is not None else 0)
        t = src.window_transform(win)
        nod = src.nodata
    inside = ~geometry_mask([geom4326.__geo_interface__], out_shape=a.shape, transform=t, all_touched=True)
    valid = inside & (a != nod if nod is not None else True) & np.isfinite(a.astype("float64"))
    if layer == "ph":
        valid &= a > 0
    vals = a[valid]
    if vals.size == 0:
        return None
    if d["kind"] == "class":
        u, c = np.unique(vals.astype(int), return_counts=True)
        order = np.argsort(-c)
        shares = [{"value": int(u[i]), "share": round(float(c[i] / c.sum()), 3)} for i in order[:6]]
        return {"value": shares[0]["value"], "shares": shares, "pixels": int(c.sum())}
    v = vals.astype("float64")
    return {"mean": round(_scale(layer, float(v.mean())), 2), "min": round(_scale(layer, float(v.min())), 2), "max": round(_scale(layer, float(v.max())), 2), "pixels": int(v.size)}


def sample(href: str, layer: str, lon: float, lat: float) -> float | int | None:
    with rasterio.Env(**indices.GDAL_ENV), _open(href) as src:
        v = next(src.sample([(lon, lat)]))[0]
        nod = src.nodata
    if (nod is not None and v == nod) or (layer == "ph" and v <= 0) or not np.isfinite(float(v)):
        return None
    return int(v) if LAYERS[layer]["kind"] == "class" else round(_scale(layer, float(v)), 2)


def _label(layer: str, code: int | None, leg: dict) -> str | None:
    if code is None:
        return None
    return next((c["label"] for c in leg.get("classes", []) if c["value"] == code), str(code))


def profile(geom4326, lc_years: list[int] | None = None) -> dict:
    """Everything OpenLandMap says about one field (one call per file, in parallel)."""
    lc_years = lc_years or [1990, 2000, 2010, 2015, 2020, 2022]
    jobs: list[tuple[str, str, dict]] = []
    for layer in ("ph", "soc", "sand", "bulkdens", "water33", "texture"):
        for dp in LAYERS[layer]["depths"]:
            jobs.append((layer, dp, {"depth": dp}))
    for y in lc_years:
        jobs.append(("landcover", str(y), {"year": y}))
    jobs.append(("elevation", "", {}))
    for m in MONTHS:
        jobs.append(("rainfall", m, {"month": m}))
    centroid = geom4326.representative_point()
    errors: list[str] = []

    def run(job):
        layer, key, kw = job
        href = resolve(layer, kw.get("depth"), kw.get("year"), kw.get("month"))
        try:
            if layer == "rainfall":  # 1 km: the value at the field
                return job, {"value": sample(href, layer, centroid.x, centroid.y)}
            return job, zonal(href, layer, geom4326)
        except (rasterio.errors.RasterioIOError, OSError, ValueError) as e:
            errors.append(f"{layer} {key}: {str(e)[:160]}")
            return job, None

    with ThreadPoolExecutor(max_workers=12) as pool:
        done = list(pool.map(run, jobs))
    out: dict = {
        "soil": {},
        "texture": {},
        "landcover": [],
        "elevation": None,
        "rainfall": {},
        "fetched_at": datetime.now(UTC).isoformat(),
        "source": ATTRIBUTION,
        "resolution": {"soil": "250 m", "landcover": "30 m", "elevation": "30 m", "rainfall": "1 km"},
    }
    tex_leg, lc_leg = legend("texture"), legend("landcover")
    for (layer, key, kw), r in done:
        if r is None:
            continue
        if layer in ("ph", "soc", "sand", "bulkdens", "water33"):
            out["soil"].setdefault(key, {})[layer] = r
        elif layer == "texture":
            out["texture"][key] = {**r, "label": _label("texture", r["value"], tex_leg)}
        elif layer == "landcover":
            out["landcover"].append({"year": kw["year"], **r, "label": _label("landcover", r["value"], lc_leg), "shares": [{**s, "label": _label("landcover", s["value"], lc_leg)} for s in r["shares"]]})
        elif layer == "elevation":
            out["elevation"] = r
        elif layer == "rainfall" and r.get("value") is not None:
            out["rainfall"][key] = r["value"]
    out["landcover"].sort(key=lambda x: x["year"])
    if len(out["rainfall"]) == 12:
        out["rainfall_annual_mm"] = round(sum(out["rainfall"].values()))
    out["errors"] = errors[:20]
    out["ok"] = bool(out["soil"] or out["landcover"] or out["elevation"])
    return out


def point(lat: float, lon: float, layers: list[str] | None = None, depth: str = "b0cm", year: int = 2022) -> dict:
    layers = layers or ["ph", "soc", "sand", "texture", "landcover", "elevation"]
    res: dict = {}

    def run(layer: str):
        d = LAYERS[layer]
        dp = depth if depth in d.get("depths", []) else (d.get("depths") or [None])[0]
        href = resolve(layer, dp, year if layer == "landcover" else None, "jan" if layer == "rainfall" else None)
        try:
            v = sample(href, layer, lon, lat)
        except (rasterio.errors.RasterioIOError, OSError, ValueError):
            return layer, {"error": "unavailable"}
        r: dict = {"value": v, "unit": d.get("unit")}
        if d["kind"] == "class":
            r["label"] = _label(layer, v, legend(layer))
        return layer, r

    with ThreadPoolExecutor(max_workers=8) as pool:
        for layer, r in pool.map(run, [x for x in layers if x in LAYERS]):
            res[layer] = r
    return {"lat": lat, "lon": lon, "depth": depth, "values": res, "source": ATTRIBUTION}


# ------------------------------------------------------------------ map tiles

_TILES: OrderedDict[tuple, bytes] = OrderedDict()
_TMAX = 800


def _hex(c: str) -> tuple[int, int, int]:
    c = c.lstrip("#")
    return int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)


def colorize(layer: str, a: np.ndarray, nod, leg: dict) -> np.ndarray:
    d = LAYERS[layer]
    out = np.zeros(a.shape + (4,), np.uint8)
    valid = np.isfinite(a.astype("float64")) & ((a != nod) if nod is not None else True)
    if layer == "ph":
        valid &= a > 0
    if d["kind"] == "class":
        for c in leg["classes"]:
            m = valid & (a == c["value"])
            if m.any():
                out[m] = (*_hex(c["color"]), 215)
        return out
    v = a.astype("float64")
    v = np.where(v <= 14, v, v * d["scale"]) if layer == "ph" else v * d["scale"]
    lo, hi = d["range"]
    t = np.clip((v - lo) / (hi - lo), 0, 1)
    stops = np.array([_hex(c) for c in d["ramp"]], dtype="float64")
    pos = t * (len(stops) - 1)
    i = np.clip(np.floor(pos).astype(int), 0, len(stops) - 2)
    f = (pos - i)[..., None]
    rgb = stops[i] * (1 - f) + stops[i + 1] * f
    out[..., :3] = rgb.astype(np.uint8)
    out[..., 3] = np.where(valid, 200, 0)
    return out


def tile(layer: str, z: int, x: int, y: int, depth: str | None = None, year: int | None = None, month: str | None = None) -> bytes:
    if layer not in LAYERS:
        return EMPTY_PNG
    key = (layer, depth, year, month, z, x, y)
    with _lock:
        hit = _TILES.get(key)
        if hit is not None:
            _TILES.move_to_end(key)
            return hit
    d = LAYERS[layer]
    href = resolve(layer, depth or (d.get("depths") or [None])[0], year or (d["years"][-1] if d.get("years") else None), month or ("jan" if layer == "rainfall" else None))
    t = transform_from_bounds(*tile_bounds(z, x, y), TILE, TILE)
    rs = Resampling.nearest if d["kind"] == "class" else Resampling.bilinear
    try:
        with rasterio.Env(**indices.GDAL_ENV), _open(href) as src:
            nod = src.nodata
            with WarpedVRT(src, crs="EPSG:3857", transform=t, width=TILE, height=TILE, resampling=rs, src_nodata=nod, nodata=nod if nod is not None else 0) as vrt:
                a = vrt.read(1)
        png = encode(colorize(layer, a, nod if nod is not None else 0, legend(layer)))
    except (rasterio.errors.RasterioIOError, OSError):
        return EMPTY_PNG  # not cached: try again next time
    with _lock:
        _TILES[key] = png
        while len(_TILES) > _TMAX:
            _TILES.popitem(last=False)
    return png


def catalog() -> list[dict]:
    """The layers the app offers, with depths / years / months, units and legends."""
    out = []
    for k in MAP_LAYERS:
        d = LAYERS[k]
        out.append(
            {
                "key": k,
                "title": d["title"],
                "title_ar": d["title_ar"],
                "kind": d["kind"],
                "unit": d.get("unit"),
                "resolution": d["res"],
                "depths": d.get("depths", []),
                "years": d.get("years", []),
                "months": d.get("months", []),
                "license": d["license"],
                "doi": d.get("doi"),
                "collection": d["collection"],
                "legend": legend(k),
            }
        )
    return out


def depth_label(dp: str) -> str:
    m = re.fullmatch(r"b(\d+)cm", dp or "")
    return f"{m.group(1)} cm" if m else dp


def summary(p: dict) -> dict:
    """Short version for the assistant: topsoil values, texture, current land cover, elevation, rainfall."""
    top = (p.get("soil") or {}).get("b0cm") or {}
    lc = (p.get("landcover") or [])[-1:] or [None]
    return {
        "ph": (top.get("ph") or {}).get("mean"),
        "soc_g_kg": (top.get("soc") or {}).get("mean"),
        "sand_pct": (top.get("sand") or {}).get("mean"),
        "bulk_density": (top.get("bulkdens") or {}).get("mean"),
        "field_capacity_pct": (top.get("water33") or {}).get("mean"),
        "texture": ((p.get("texture") or {}).get("b0cm") or {}).get("label"),
        "land_cover": lc[0]["label"] if lc[0] else None,
        "land_cover_year": lc[0]["year"] if lc[0] else None,
        "elevation_m": (p.get("elevation") or {}).get("mean"),
        "rainfall_mm_year": p.get("rainfall_annual_mm"),
        "fetched": (p.get("fetched_at") or "")[:10],
        "source": "OpenLandMap (model, 250 m soil / 30 m land cover)",
    }


__all__ = ["LAYERS", "MAP_LAYERS", "OLMError", "catalog", "legend", "point", "profile", "resolve", "summary", "tile", "zonal"]

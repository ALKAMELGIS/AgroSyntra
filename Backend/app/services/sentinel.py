"""Sentinel-2 L2A scene discovery: Sentinel Hub when configured, Earth Search STAC (AWS Open Data, free) always as the
backup — any Sentinel Hub failure (credentials, quota, outage, timeout) falls back to Earth Search for that request."""

import logging
import re
import threading
import time
from datetime import date
from typing import Any

import httpx
from shapely.geometry import mapping

from app.core.errors import UpstreamError
from app.core.config import get_settings
from app.services import imagery_config

log = logging.getLogger(__name__)

BANDS = ("coastal", "blue", "green", "red", "rededge1", "rededge2", "rededge3", "nir", "nir08", "nir09", "swir16", "swir22", "scl", "visual")


def _scene(item: dict[str, Any]) -> dict[str, Any]:
    props = item.get("properties", {})
    assets = item.get("assets", {})
    out_assets = {}
    for key in BANDS:
        a = assets.get(key)
        if not a:
            continue
        rb = (a.get("raster:bands") or [{}])[0]
        out_assets[key] = {"href": a["href"], "scale": rb.get("scale"), "offset": rb.get("offset")}
    return {
        "id": item["id"],
        "datetime": props.get("datetime"),
        "date": (props.get("datetime") or "")[:10],
        "cloud_cover": props.get("eo:cloud_cover"),
        "mgrs_tile": props.get("grid:code") or props.get("s2:mgrs_tile"),
        "processing_baseline": props.get("s2:processing_baseline"),
        # Earth Search harmonizes baseline >= 04.00 DNs; the STAC raster:bands offset must then not be re-applied.
        "boa_offset_applied": bool(props.get("earthsearch:boa_offset_applied")),
        "thumbnail": (assets.get("thumbnail") or {}).get("href"),
        "assets": out_assets,
    }


# Catalogue answers are cached: opening a field asks for the same date range from several panels at once, and a
# search costs 1-4 s. Identical concurrent searches share one request; results live 10 min (6 h for past ranges,
# which no new acquisition can change) and seed the scene cache, so tiles of those dates need no extra lookup.
_SEARCH: dict[tuple, tuple[float, list]] = {}
_SEARCH_LOCKS: dict[tuple, threading.Lock] = {}
_SCENES: dict[str, dict] = {}
_mx = threading.Lock()


def _remember(scenes: list[dict]) -> None:
    with _mx:
        if len(_SCENES) > 5000:
            _SCENES.clear()
        for sc in scenes:
            if sc.get("id") and sc.get("assets"):
                _SCENES[sc["id"]] = sc


def search_scenes(geom, start: date, end: date, max_cloud: float = 40, limit: int = 50) -> list[dict[str, Any]]:
    key = (geom.wkb if geom is not None else b"", start, end, float(max_cloud), int(limit), imagery_config.sentinel_hub_first())
    with _mx:
        hit = _SEARCH.get(key)
        if hit and hit[0] > time.monotonic():
            return [dict(x) for x in hit[1]]
        lock = _SEARCH_LOCKS.setdefault(key, threading.Lock())
    with lock:
        with _mx:
            hit = _SEARCH.get(key)
            if hit and hit[0] > time.monotonic():
                return [dict(x) for x in hit[1]]
        out = _search_scenes(geom, start, end, max_cloud, limit)
        ttl = 6 * 3600 if (date.today() - end).days > 2 else 600
        with _mx:
            if len(_SEARCH) > 500:
                _SEARCH.clear()
                _SEARCH_LOCKS.clear()
            _SEARCH[key] = (time.monotonic() + ttl, out)
        _remember(out)
        return [dict(x) for x in out]


def clear_cache() -> None:
    with _mx:
        _SEARCH.clear()
        _SCENES.clear()


def _search_scenes(geom, start: date, end: date, max_cloud: float = 40, limit: int = 50) -> list[dict[str, Any]]:
    tried_hub = False
    if imagery_config.sentinel_hub_first():
        tried_hub = True
        from app.services import sentinel_hub

        try:
            return sentinel_hub.search_scenes(geom, start, end, max_cloud=max_cloud, limit=limit)
        except Exception as e:  # noqa: BLE001 - whatever went wrong there, the free catalogue still answers
            log.warning("Sentinel Hub search failed (%s): falling back to Earth Search", e)
            imagery_config.note("fallback", f"Search via Earth Search: {e}")
    try:
        return earth_search_scenes(geom, start, end, max_cloud=max_cloud, limit=limit)
    except UpstreamError:
        # the free catalogue is out of reach (network, firewall, outage): Sentinel Hub answers when its keys are in .env
        if tried_hub or not get_settings().sentinel_hub_enabled:
            raise
        from app.services import sentinel_hub

        log.warning("Earth Search unreachable: searching Sentinel Hub instead")
        return sentinel_hub.search_scenes(geom, start, end, max_cloud=max_cloud, limit=limit)


def earth_search_scenes(geom, start: date, end: date, max_cloud: float = 40, limit: int = 50, extra_query: dict | None = None) -> list[dict[str, Any]]:
    cfg = imagery_config.current()
    body: dict[str, Any] = {
        "collections": [cfg["stac_collection"]],
        "datetime": f"{start.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lte": max_cloud}, **(extra_query or {})},
        "sortby": [{"field": "properties.datetime", "direction": "desc"}],
        "limit": min(limit, 100),
    }
    if geom is not None:
        body["intersects"] = mapping(geom)
    try:
        r = httpx.post(f"{cfg['stac_url']}/search", json=body, timeout=30, headers={"Accept": "application/geo+json"})
        r.raise_for_status()
    except httpx.HTTPError as e:
        why = f"HTTP {e.response.status_code}" if isinstance(e, httpx.HTTPStatusError) else type(e).__name__
        host = httpx.URL(cfg["stac_url"]).host
        raise UpstreamError(
            f"Sentinel-2 catalog unavailable ({host}: {why}). Check the internet connection, or put "
            "SENTINEL_HUB_CLIENT_ID and SENTINEL_HUB_CLIENT_SECRET in .env to search Sentinel Hub instead."
        ) from e
    items = r.json().get("features", [])
    return _dedupe_scenes([_scene(i) for i in items], limit)


_SH_ID = re.compile(r"^(S2[ABC])_MSIL2A_(\d{8})T\d{6}_N\d{4}_R\d{3}_T(\d{2}[A-Z]{3})_")


def earth_search_twin(scene_id: str) -> dict[str, Any]:
    """The Earth Search item for a Sentinel Hub product name (same satellite, tile and day)."""
    m = _SH_ID.match(scene_id)
    if not m:
        raise UpstreamError(f"No Earth Search equivalent for scene {scene_id}")
    sat, day, tile = m.groups()
    cfg = imagery_config.current()
    for n in (0, 1):
        try:
            r = httpx.get(f"{cfg['stac_url']}/collections/{cfg['stac_collection']}/items/{sat}_{tile}_{day}_{n}_L2A", timeout=30)
            if r.status_code == 200:
                return _scene(r.json())
        except httpx.HTTPError:
            continue
    d = date(int(day[:4]), int(day[4:6]), int(day[6:]))
    hits = earth_search_scenes(None, d, d, max_cloud=100, limit=5, extra_query={"grid:code": {"eq": f"MGRS-{tile}"}})
    if not hits:
        raise UpstreamError(f"No Earth Search equivalent for scene {scene_id}")
    return hits[0]


def _dedupe_scenes(scenes: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """Same day may span several MGRS tiles — keep the clearest tile per date, then extras by tile id."""
    best: dict[tuple[str, str], dict] = {}
    for sc in scenes:
        key = (sc["date"], sc.get("mgrs_tile") or sc["id"])
        cur = best.get(key)
        if cur is None or (sc["cloud_cover"] or 100) < (cur["cloud_cover"] or 100):
            best[key] = sc
    out = sorted(best.values(), key=lambda x: ((x["cloud_cover"] or 100), x["date"]), reverse=False)
    out.sort(key=lambda x: x["date"], reverse=True)
    return out[:limit]


def get_scene(scene_id: str) -> dict[str, Any]:
    with _mx:
        hit = _SCENES.get(scene_id)
    if hit is not None:
        return hit
    sc = _get_scene(scene_id)
    _remember([sc])
    return sc


def _get_scene(scene_id: str) -> dict[str, Any]:
    # Sentinel Hub catalog ids are ESA product names ("S2B_MSIL2A_..."); Earth Search ids look like "S2A_40RCN_20260802_0_L2A".
    if scene_id.startswith("S2") and "_MSIL2A_" in scene_id:
        if imagery_config.sentinel_hub_first():
            from app.services import sentinel_hub

            try:
                return sentinel_hub.get_scene(scene_id)
            except Exception as e:  # noqa: BLE001
                log.warning("Sentinel Hub scene %s failed (%s): using Earth Search", scene_id, e)
                imagery_config.note("fallback", f"Scene {scene_id} via Earth Search: {e}")
        return earth_search_twin(scene_id)
    cfg = imagery_config.current()
    try:
        r = httpx.get(f"{cfg['stac_url']}/collections/{cfg['stac_collection']}/items/{scene_id}", timeout=30)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Scene {scene_id} unavailable: {e}") from e
    return _scene(r.json())

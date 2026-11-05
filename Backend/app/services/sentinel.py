"""Sentinel-2 L2A scene discovery: Sentinel Hub when configured, Earth Search STAC (AWS Open Data, free) always as the
backup — any Sentinel Hub failure (credentials, quota, outage, timeout) falls back to Earth Search for that request."""
import logging
import re
from datetime import date
from typing import Any

import httpx
from shapely.geometry import mapping

from app.core.config import get_settings
from app.core.errors import UpstreamError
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


def search_scenes(geom, start: date, end: date, max_cloud: float = 40, limit: int = 50) -> list[dict[str, Any]]:
    if imagery_config.sentinel_hub_first():
        from app.services import sentinel_hub

        try:
            return sentinel_hub.search_scenes(geom, start, end, max_cloud=max_cloud, limit=limit)
        except Exception as e:  # noqa: BLE001 - whatever went wrong there, the free catalogue still answers
            log.warning("Sentinel Hub search failed (%s): falling back to Earth Search", e)
            imagery_config.note("fallback", f"Search via Earth Search: {e}")
    return earth_search_scenes(geom, start, end, max_cloud=max_cloud, limit=limit)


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
        raise UpstreamError(f"Sentinel-2 catalog unavailable: {e}") from e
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

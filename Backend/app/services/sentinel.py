"""Sentinel-2 L2A scene discovery via the Earth Search STAC API (AWS Open Data)."""
import logging
from datetime import date
from typing import Any

import httpx
from shapely.geometry import mapping

from app.core.config import get_settings
from app.core.errors import UpstreamError

log = logging.getLogger(__name__)

BANDS = ("blue", "green", "red", "rededge1", "rededge2", "rededge3", "nir", "nir08", "swir16", "swir22", "scl", "visual")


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
    s = get_settings()
    if s.sentinel_hub_enabled:
        from app.services import sentinel_hub

        try:
            return sentinel_hub.search_scenes(geom, start, end, max_cloud=max_cloud, limit=limit)
        except sentinel_hub.AuthError as e:  # wrong credentials must not take satellite analysis down
            log.warning("%s — falling back to Earth Search (AWS Open Data)", e)
    body = {
        "collections": [s.stac_collection],
        "intersects": mapping(geom),
        "datetime": f"{start.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lte": max_cloud}},
        "sortby": [{"field": "properties.datetime", "direction": "desc"}],
        "limit": min(limit, 100),
    }
    try:
        r = httpx.post(f"{s.stac_url}/search", json=body, timeout=30, headers={"Accept": "application/geo+json"})
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Sentinel-2 catalog unavailable: {e}") from e
    items = r.json().get("features", [])
    return _dedupe_scenes([_scene(i) for i in items], limit)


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
    s = get_settings()
    # Sentinel Hub catalog ids look like Earth Search ones but are served by a different API; Earth Search ids
    # ("S2A_40RCN_20260802_0_L2A") contain the tile/date segments, SH ids are the ESA product names.
    if s.sentinel_hub_enabled and scene_id.startswith("S2") and "_MSIL2A_" in scene_id:
        from app.services import sentinel_hub

        return sentinel_hub.get_scene(scene_id)
    try:
        r = httpx.get(f"{s.stac_url}/collections/{s.stac_collection}/items/{scene_id}", timeout=30)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Scene {scene_id} unavailable: {e}") from e
    return _scene(r.json())

"""Sentinel Hub Catalog API (STAC-compatible) when OAuth credentials are configured."""
from __future__ import annotations

import time
from datetime import date
from typing import Any

import httpx
from shapely.geometry import mapping

from app.core.config import get_settings
from app.core.errors import UpstreamError
from app.services.sentinel import _dedupe_scenes, _scene

_token: str | None = None
_token_expires: float = 0.0


def _headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {_access_token()}", "Accept": "application/geo+json"}


def _access_token() -> str:
    global _token, _token_expires
    if _token and time.monotonic() < _token_expires - 30:
        return _token
    s = get_settings()
    url = f"{s.sentinel_hub_base_url.rstrip('/')}/oauth/token"
    try:
        r = httpx.post(
            url,
            data={"grant_type": "client_credentials", "client_id": s.sentinel_hub_client_id, "client_secret": s.sentinel_hub_client_secret},
            timeout=30,
        )
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Sentinel Hub authentication failed: {e}") from e
    data = r.json()
    _token = data["access_token"]
    _token_expires = time.monotonic() + float(data.get("expires_in", 3600))
    return _token


def search_scenes(geom, start: date, end: date, max_cloud: float = 40, limit: int = 50) -> list[dict[str, Any]]:
    s = get_settings()
    body = {
        "collections": [s.stac_collection],
        "intersects": mapping(geom),
        "datetime": f"{start.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lte": max_cloud}},
        "sortby": [{"field": "properties.datetime", "direction": "desc"}],
        "limit": min(limit, 100),
    }
    url = f"{s.sentinel_hub_base_url.rstrip('/')}/api/v1/catalog/1.0.0/search"
    try:
        r = httpx.post(url, json=body, headers=_headers(), timeout=60)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Sentinel Hub catalog unavailable: {e}") from e
    items = r.json().get("features", [])
    return _dedupe_scenes([_scene(i) for i in items], limit)


def get_scene(scene_id: str) -> dict[str, Any]:
    s = get_settings()
    url = f"{s.sentinel_hub_base_url.rstrip('/')}/api/v1/catalog/1.0.0/collections/{s.stac_collection}/items/{scene_id}"
    try:
        r = httpx.get(url, headers=_headers(), timeout=60)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Scene {scene_id} unavailable from Sentinel Hub: {e}") from e
    return _scene(r.json())

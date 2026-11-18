"""Which satellite imagery provider serves scenes, as set by the platform owner (Admin → Satellite imagery).

provider:
  auto          Sentinel Hub when its credentials are set, else Earth Search; any Sentinel Hub failure falls back
                to Earth Search (AWS Open Data, free, no key) for that request.
  sentinel_hub  the same order, stated explicitly.
  earth_search  only Earth Search (the free public STAC API + Cloud-Optimized GeoTIFFs on AWS).
stac_url / stac_collection override the defaults from the environment (STAC_URL, STAC_COLLECTION).
"""

from __future__ import annotations

import threading
import time
from typing import Any

from app.core.config import get_settings

_TTL = 30.0
_cache: dict[str, Any] = {"at": 0.0, "value": None}
_lock = threading.Lock()
# what actually happened recently, for the admin page (process-local, newest first)
_events: list[dict[str, Any]] = []


def current() -> dict[str, Any]:
    with _lock:
        if _cache["value"] is not None and time.monotonic() - _cache["at"] < _TTL:
            return _cache["value"]
    value = {"provider": "auto", "stac_url": "", "stac_collection": ""}
    try:
        from app.db.session import SessionLocal
        from app.services.settings_store import get_setting

        with SessionLocal() as db:
            value |= get_setting(db, "imagery") or {}
    except Exception:  # noqa: BLE001 - no database (scripts, early start-up): environment defaults
        pass
    s = get_settings()
    value["stac_url"] = (value.get("stac_url") or s.stac_url).rstrip("/")
    value["stac_collection"] = value.get("stac_collection") or s.stac_collection
    with _lock:
        _cache.update(at=time.monotonic(), value=value)
    return value


def invalidate() -> None:
    with _lock:
        _cache.update(at=0.0, value=None)


def sentinel_hub_first() -> bool:
    return current()["provider"] != "earth_search" and get_settings().sentinel_hub_enabled


def note(kind: str, detail: str) -> None:
    """Remember a fallback (or a failure) so the admin can see that the backup provider is doing the work."""
    with _lock:
        _events.insert(0, {"at": time.time(), "kind": kind, "detail": detail[:300]})
        del _events[20:]


def recent_events() -> list[dict[str, Any]]:
    with _lock:
        return list(_events)

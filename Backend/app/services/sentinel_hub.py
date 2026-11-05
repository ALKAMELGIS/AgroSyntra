"""Sentinel Hub (sentinel-hub.com or Copernicus Data Space) — scene catalog + pixel reads through the Process API.

Used when OAuth client credentials are configured. The *Instance ID* (configuration id used for WMS/OGC layers) is
NOT an OAuth client id; config.sentinel_hub_enabled refuses that combination so analyses fall back to the free AWS
Earth Search archive instead of failing on authentication.
"""
from __future__ import annotations

import io
import logging
import threading
import time
from datetime import date, datetime, timedelta
from typing import Any

import httpx
import numpy as np
import rasterio
from affine import Affine
from rasterio.features import geometry_mask
from shapely.geometry import mapping

from app.core.config import get_settings
from app.core.errors import BadRequest, UpstreamError

log = logging.getLogger(__name__)

_token: str | None = None
_token_expires: float = 0.0
_token_lock = threading.Lock()

# AgroSyntra band name -> Sentinel-2 L2A band (Sentinel Hub returns L2A reflectance, harmonized across baselines)
SH_BANDS = {"coastal": "B01", "blue": "B02", "green": "B03", "red": "B04", "rededge1": "B05", "rededge2": "B06", "rededge3": "B07", "nir": "B08",
            "nir08": "B8A", "nir09": "B09", "swir16": "B11", "swir22": "B12"}


class AuthError(UpstreamError):
    pass


def _base() -> str:
    return get_settings().sentinel_hub_base_url.rstrip("/")


def token_url() -> str:
    """Copernicus Data Space uses its own identity server; sentinel-hub.com serves OAuth on the API host."""
    b = _base()
    if "dataspace.copernicus.eu" in b:
        return "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token"
    return f"{b}/oauth/token"


def _access_token() -> str:
    global _token, _token_expires
    with _token_lock:
        if _token and time.monotonic() < _token_expires - 30:
            return _token
        s = get_settings()
        try:
            r = httpx.post(token_url(), data={"grant_type": "client_credentials", "client_id": s.sentinel_hub_client_id,
                                              "client_secret": s.sentinel_hub_client_secret}, timeout=30)
        except httpx.HTTPError as e:
            raise UpstreamError(f"Sentinel Hub unreachable: {e}") from e
        if r.status_code in (400, 401, 403):
            raise AuthError("Sentinel Hub rejected the OAuth client id/secret (SENTINEL_HUB_CLIENT_ID must be an OAuth "
                            "client id, not the configuration Instance ID)")
        try:
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise UpstreamError(f"Sentinel Hub authentication failed: {e}") from e
        data = r.json()
        _token = data["access_token"]
        _token_expires = time.monotonic() + float(data.get("expires_in", 3600))
        return _token


def _headers(accept: str = "application/geo+json") -> dict[str, str]:
    return {"Authorization": f"Bearer {_access_token()}", "Accept": accept}


def _sh_scene(item: dict[str, Any]) -> dict[str, Any]:
    from app.services.sentinel import _scene

    sc = _scene(item)
    sc["provider"] = "sentinel-hub"
    sc["boa_offset_applied"] = True  # Process API returns harmonized reflectance
    return sc


def search_scenes(geom, start: date, end: date, max_cloud: float = 40, limit: int = 50) -> list[dict[str, Any]]:
    from app.services.sentinel import _dedupe_scenes

    body = {
        "collections": ["sentinel-2-l2a"],
        "intersects": mapping(geom),
        "datetime": f"{start.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z",
        "filter": f"eo:cloud_cover <= {float(max_cloud)}",
        "filter-lang": "cql2-text",
        "limit": min(limit, 100),
    }
    try:
        r = httpx.post(f"{_base()}/api/v1/catalog/1.0.0/search", json=body, headers=_headers(), timeout=60)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Sentinel Hub catalog unavailable: {e}") from e
    return _dedupe_scenes([_sh_scene(i) for i in r.json().get("features", [])], limit)


def get_scene(scene_id: str) -> dict[str, Any]:
    try:
        r = httpx.get(f"{_base()}/api/v1/catalog/1.0.0/collections/sentinel-2-l2a/items/{scene_id}", headers=_headers(), timeout=60)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Scene {scene_id} unavailable from Sentinel Hub: {e}") from e
    return _sh_scene(r.json())


def _evalscript(sh: list[str]) -> str:
    inputs = ", ".join(f'"{b}"' for b in [*sh, "SCL", "dataMask"])
    outs = ", ".join(f"s.{b}" for b in [*sh, "SCL", "dataMask"])
    return (f"//VERSION=3\nfunction setup() {{ return {{ input: [{{ bands: [{inputs}] }}], "
            f"output: {{ bands: {len(sh) + 2}, sampleType: \"FLOAT32\" }} }}; }}\n"
            f"function evaluatePixel(s) {{ return [{outs}]; }}")


def read_bands(scene: dict, geom4326, names: list[str]):
    """Field-clipped reflectance for one acquisition via the Process API (10 m, field UTM zone)."""
    from app.services.geo import to_utm
    from app.services.indices import SCL_INVALID, BandStack

    want = [n for n in dict.fromkeys(names) if n != "scl"]
    unknown = [n for n in want if n not in SH_BANDS]
    if unknown:
        raise BadRequest(f"Bands not available from Sentinel Hub: {unknown}")
    if "red" not in want:
        want.append("red")
    gp, crs = to_utm(geom4326)
    minx, miny, maxx, maxy = gp.buffer(20).bounds
    minx, miny = np.floor(minx / 10) * 10, np.floor(miny / 10) * 10
    maxx, maxy = np.ceil(maxx / 10) * 10, np.ceil(maxy / 10) * 10
    w, h = int((maxx - minx) / 10), int((maxy - miny) / 10)
    if w * h > 2500 * 2500:
        raise BadRequest("Field too large for interactive analysis")
    when = datetime.fromisoformat((scene.get("datetime") or f"{scene['date']}T12:00:00Z").replace("Z", "+00:00"))
    body = {
        "input": {
            "bounds": {"bbox": [minx, miny, maxx, maxy], "properties": {"crs": f"http://www.opengis.net/def/crs/EPSG/0/{crs.to_epsg()}"}},
            "data": [{"type": "sentinel-2-l2a", "dataFilter": {
                "timeRange": {"from": (when - timedelta(hours=2)).isoformat(), "to": (when + timedelta(hours=2)).isoformat()},
                "mosaickingOrder": "leastCC"}}],
        },
        "output": {"width": w, "height": h, "responses": [{"identifier": "default", "format": {"type": "image/tiff"}}]},
        "evalscript": _evalscript([SH_BANDS[n] for n in want]),
    }
    try:
        r = httpx.post(f"{_base()}/api/v1/process", json=body, headers=_headers("image/tiff"), timeout=120)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise UpstreamError(f"Sentinel Hub could not render scene {scene['id']}: {e}") from e
    with rasterio.MemoryFile(io.BytesIO(r.content)) as mf, mf.open() as src:
        arr = src.read().astype(np.float32)
    bands = {n: arr[i] for i, n in enumerate(want)}
    scl = arr[len(want)].astype(np.uint8)
    data = arr[len(want) + 1] > 0
    bands["scl"] = scl
    transform = Affine(10, 0, minx, 0, -10, maxy)
    inside = geometry_mask([gp], out_shape=(h, w), transform=transform, invert=True)
    valid = inside & data & ~np.isin(scl, SCL_INVALID)
    return BandStack(bands, inside, valid, transform, crs, gp)

"""FieldClimate API v2 (Pessl Instruments, METOS stations): HMAC-signed requests, station list, station data.

Authentication: every request carries
    Date: <RFC 1123 time, GMT>
    Authorization: hmac <public key>:<HMAC-SHA256(private key, METHOD + PATH + DATE + PUBLIC KEY) as hex>
The user creates the key pair in FieldClimate (user menu → API services). Keys are stored encrypted per organisation.
"""

from __future__ import annotations

import hashlib
import hmac
import math
import time
from collections.abc import Callable
from datetime import UTC, datetime
from email.utils import formatdate

import httpx

BASE = "https://api.fieldclimate.com/v2"
# tests replace this with a function (method, path, headers) -> (status, json)
_TRANSPORT: dict[str, Callable] = {}


class FieldClimateError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def sign(method: str, path: str, public_key: str, private_key: str, date: str | None = None) -> dict[str, str]:
    date = date or formatdate(timeval=None, localtime=False, usegmt=True)
    msg = f"{method.upper()}{path}{date}{public_key}".encode()
    sig = hmac.new(private_key.encode(), msg, hashlib.sha256).hexdigest()
    return {"Accept": "application/json", "Date": date, "Authorization": f"hmac {public_key}:{sig}"}


def request(method: str, path: str, keys: dict, *, retries: int = 2):
    """One signed call; retries on 429 / 5xx; raises FieldClimateError with a readable message."""
    for attempt in range(retries + 1):
        headers = sign(method, path, keys["public_key"], keys["private_key"])
        fake = _TRANSPORT.get("fieldclimate")
        if fake:
            status, body = fake(method, path, headers)
        else:
            try:
                r = httpx.request(method, BASE + path, headers=headers, timeout=30)
            except httpx.HTTPError as e:
                raise FieldClimateError(f"FieldClimate could not be reached: {e.__class__.__name__}") from e
            status = r.status_code
            try:
                body = r.json() if r.content else None
            except ValueError:
                body = None
        if status in (429, 500, 502, 503, 504) and attempt < retries:
            time.sleep(1.5 * (attempt + 1))
            continue
        if status == 401 or status == 403:
            raise FieldClimateError("FieldClimate refused the API keys: check the public and private key (FieldClimate → API services)", status)
        if status == 204:
            return None
        if status >= 400:
            msg = body.get("message") if isinstance(body, dict) else None
            raise FieldClimateError(f"FieldClimate error {status}{f': {msg}' if msg else ''}", status)
        return body
    raise FieldClimateError("FieldClimate is busy, try again shortly", 429)


def _num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) else x


def _last(v):
    """meta values are numbers or {vals: [...], sum: x}."""
    if isinstance(v, dict):
        return _num(v.get("sum")) if "sum" in v else _num((v.get("vals") or [None])[-1])
    return _num(v)


def parse_station(s: dict) -> dict:
    name = s.get("name") or {}
    pos = s.get("position") or {}
    coords = ((pos.get("geo") or {}).get("coordinates")) or [None, None]
    meta = s.get("meta") or {}
    last = (s.get("dates") or {}).get("last_communication")
    when = None
    if last:
        try:
            when = datetime.fromisoformat(str(last).replace(" ", "T")).replace(tzinfo=UTC)
        except ValueError:
            when = None
    latest = {
        "air_temp_c": _last(meta.get("airTemp")),
        "rh_pct": _last(meta.get("rh")),
        "rain_last_mm": _last(meta.get("rain_last")),
        "rain_24h_mm": _last(meta.get("rain24h")),
        "rain_7d_mm": _last(meta.get("rain7d")),
        "wind_ms": _last(meta.get("windSpeed")),
        "solar_wm2": _last(meta.get("solarRadiation")),
        "leaf_wetness": _last(meta.get("leafWetness")),
        "battery_mv": _last(meta.get("battery")),
        "solar_panel_mv": _last(meta.get("solarPanel")),
    }
    return {
        "external_id": str(name.get("original") or s.get("station_id") or ""),
        "name": str(name.get("custom") or name.get("original") or "")[:200],
        "device": str((s.get("info") or {}).get("device_name") or "")[:80],
        "lon": _num(coords[0]) if len(coords) > 0 else None,
        "lat": _num(coords[1]) if len(coords) > 1 else None,
        "altitude_m": _num(pos.get("altitude")),
        "last_communication": when,
        "latest": {k: v for k, v in latest.items() if v is not None},
    }


def stations(keys: dict) -> list[dict]:
    body = request("GET", "/user/stations", keys) or []
    return [p for p in (parse_station(s) for s in body if isinstance(s, dict)) if p["external_id"]]


def account(keys: dict) -> str:
    u = request("GET", "/user", keys) or {}
    info = u.get("info") or {}
    return str(u.get("username") or info.get("email") or u.get("email") or "FieldClimate account")[:200]


# ------------------------------------------------------------------ station data
KINDS = [  # (key, words in the sensor name, preferred aggregate)
    ("air_temp", ("air temperature", "hc air temperature"), "avg"),
    ("rh", ("relative humidity",), "avg"),
    ("rain", ("precipitation", "rain"), "sum"),
    ("wind", ("wind speed",), "avg"),
    ("solar", ("solar radiation",), "avg"),
    ("leaf_wetness", ("leaf wetness",), "time"),
    ("soil_moisture", ("soil moisture", "volumetric", "water content", "vwc"), "avg"),
    ("soil_temp", ("soil temperature",), "avg"),
    ("dew_point", ("dew point",), "avg"),
    ("et0", ("et0", "evapotranspiration"), "result"),
    ("battery", ("battery",), "last"),
]


def _kind(name: str) -> str | None:
    n = name.lower()
    for key, words, _ in KINDS:
        if any(w in n for w in words):
            return key
    return None


def parse_data(body: dict) -> dict:
    """Both response shapes: data as a list of sensors with `values`, or a dict of sensors with `aggr`."""
    dates = [str(d) for d in (body or {}).get("dates") or []]
    raw = (body or {}).get("data") or []
    items = raw.values() if isinstance(raw, dict) else raw
    series = []
    for s in items:
        if not isinstance(s, dict):
            continue
        vals = s.get("values") or s.get("aggr") or {}
        if not isinstance(vals, dict) or not vals:
            continue
        name = str(s.get("name") or s.get("name_original") or "Sensor")
        kind = _kind(name)
        pref = next((p for k, _, p in KINDS if k == kind), "avg")
        agg = pref if pref in vals else ("avg" if "avg" in vals else ("sum" if "sum" in vals else next(iter(vals))))
        depth = s.get("depth") or (s.get("ch") if kind in ("soil_moisture", "soil_temp") else None)
        series.append(
            {
                "key": f"{kind or 'other'}:{s.get('ch', '')}:{s.get('code', '')}",
                "kind": kind,
                "name": name,
                "unit": str(s.get("unit") or ""),
                "agg": agg,
                "channel": s.get("ch"),
                "depth": depth,
                "values": [_num(v) for v in vals[agg]],
            }
        )
    order = {k: i for i, (k, _, _) in enumerate(KINDS)}
    series.sort(key=lambda x: (order.get(x["kind"] or "", 99), str(x["channel"])))
    return {"dates": dates, "series": series}


PERIODS = {"24h": ("hourly", "24h"), "7d": ("hourly", "7d"), "30d": ("daily", "30d"), "90d": ("daily", "90d")}


def data(keys: dict, station_id: str, period: str = "7d") -> dict:
    group, last = PERIODS.get(period, PERIODS["7d"])
    body = request("GET", f"/data/{station_id}/{group}/last/{last}", keys)
    return parse_data(body or {}) | {"group": group, "period": period}

"""Unified connector contract. Every source — John Deere, Trimble, a Traccar server with any GPS tracker, phones, a
custom gateway — is turned into the same `Position` / `DeviceInfo` records; nothing downstream knows the vendor."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, ClassVar


@dataclass
class DeviceInfo:
    external_id: str
    name: str
    kind: str = "tractor"
    make: str = ""
    model: str = ""


@dataclass
class Position:
    external_id: str
    ts: datetime
    lon: float
    lat: float
    speed_kmh: float | None = None
    heading: float | None = None
    altitude_m: float | None = None
    fuel_pct: float | None = None
    engine_hours: float | None = None
    engine_on: bool | None = None
    working: bool | None = None
    name: str | None = None  # device name when the source sends it (push)
    extra: dict[str, Any] = field(default_factory=dict)

    def valid(self) -> bool:
        return -90 <= self.lat <= 90 and -180 <= self.lon <= 180 and not (abs(self.lat) < 1e-6 and abs(self.lon) < 1e-6) and math.isfinite(self.lat) and math.isfinite(self.lon)


class ConnectorError(Exception):
    """Problem talking to a provider (shown on the connection card)."""


class AuthRequired(ConnectorError):
    """The provider needs the user to (re)authorise."""


class Connector:
    """Pull connectors implement `list_devices` and `fetch_positions`; push sources only parse what they receive."""

    provider: ClassVar[str]
    label: ClassVar[str]
    kind: ClassVar[str]  # "pull" | "push" | "oauth"
    description: ClassVar[str] = ""
    # form fields shown when adding the connection: (key, label, secret?, required?, placeholder)
    fields: ClassVar[list[tuple[str, str, bool, bool, str]]] = []

    can_send_files = False  # prescriptions can be delivered to this platform (machine displays)
    can_import_field_ops = False  # harvest / application data can be imported (yield maps, operations)

    def send_file(self, name: str, data: bytes) -> str:
        raise ConnectorError(f"{self.label} can't receive files")

    def __init__(self, config: dict, secrets: dict):
        self.config = config or {}
        self.secrets = secrets or {}

    def list_devices(self) -> list[DeviceInfo]:
        return []

    def fetch_positions(self, external_id: str, since: datetime, until: datetime) -> list[Position]:
        return []

    def test(self) -> str:
        devices = self.list_devices()
        return f"Connected — {len(devices)} device{'s' if len(devices) != 1 else ''} found"


# ------------------------------------------------------------------ value parsing shared by all connectors
def parse_ts(v: Any) -> datetime | None:
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=UTC)
    if isinstance(v, (int, float)) or (isinstance(v, str) and v.replace(".", "", 1).isdigit()):
        x = float(v)
        if x > 1e12:  # milliseconds
            x /= 1000
        return datetime.fromtimestamp(x, UTC)
    s = str(v).strip().replace("Z", "+00:00")
    try:
        d = datetime.fromisoformat(s)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def fnum(v: Any) -> float | None:
    if v is None or v == "" or isinstance(v, bool):
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def fbool(v: Any) -> bool | None:
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        return v
    s = str(v).strip().lower()
    if s in ("1", "true", "on", "yes", "y"):
        return True
    if s in ("0", "false", "off", "no", "n"):
        return False
    return None


SPEED = {"kmh": 1.0, "km/h": 1.0, "kn": 1.852, "knots": 1.852, "mps": 3.6, "m/s": 3.6, "mph": 1.609344}


def first(d: dict, *keys: str) -> Any:
    for k in keys:
        if k in d and d[k] not in (None, ""):
            return d[k]
    return None


def from_mapping(d: dict, default_id: str | None = None, speed_unit: str = "kmh") -> Position | None:
    """Flexible JSON → Position (keys used by most trackers, gateways and fleet APIs)."""
    attrs = d.get("attributes") if isinstance(d.get("attributes"), dict) else {}
    ext = first(d, "device_id", "deviceId", "imei", "uniqueId", "id", "serial", "machine_id") or default_id
    lat = fnum(first(d, "lat", "latitude", "y"))
    lon = fnum(first(d, "lon", "lng", "long", "longitude", "x"))
    if ext is None or lat is None or lon is None:
        pt = d.get("point") or d.get("location") or d.get("position")
        if isinstance(pt, dict):
            lat = lat if lat is not None else fnum(first(pt, "lat", "latitude"))
            lon = lon if lon is not None else fnum(first(pt, "lon", "lng", "longitude"))
        if ext is None or lat is None or lon is None:
            return None
    ts = parse_ts(first(d, "ts", "timestamp", "time", "fixTime", "deviceTime", "eventTimestamp", "recorded_at", "datetime")) or datetime.now(UTC)
    if "speed_kmh" in d:
        sp = fnum(d["speed_kmh"])
    else:
        raw = fnum(first(d, "speed", "spd"))
        sp = raw * SPEED.get(str(d.get("speed_unit") or speed_unit).lower(), 1.0) if raw is not None else None
    hours = fnum(first(d, "engine_hours", "engineHours")) or (fnum(attrs.get("hours")) / 3_600_000 if fnum(attrs.get("hours")) else None)
    return Position(
        external_id=str(ext),
        ts=ts,
        lat=lat,
        lon=lon,
        speed_kmh=round(sp, 2) if sp is not None else None,
        heading=fnum(first(d, "heading", "course", "bearing", "direction")),
        altitude_m=fnum(first(d, "altitude", "alt", "altitude_m")),
        fuel_pct=fnum(first(d, "fuel_pct", "fuel", "fuelLevel")) if first(d, "fuel_pct", "fuel", "fuelLevel") is not None else fnum(attrs.get("fuel")),
        engine_hours=hours,
        engine_on=fbool(first(d, "engine_on", "ignition", "engine")) if first(d, "engine_on", "ignition", "engine") is not None else fbool(attrs.get("ignition")),
        working=fbool(first(d, "working", "implement", "pto", "work_state")),
        name=first(d, "name", "device_name"),
        extra={k: v for k, v in attrs.items() if k in ("batteryLevel", "motion", "sat", "hdop", "power", "odometer")},
    )

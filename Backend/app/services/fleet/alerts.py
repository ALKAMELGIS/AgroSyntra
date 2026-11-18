"""Fleet alerts in the same bell as the field alerts.

Checked every fleet cycle (about a minute) from each machine's latest position:
  * left the farm   – field machinery (or any machine with the geofence switched on) goes from inside the farm area
                      (all fields + a margin) to outside it;
  * long idle       – engine on, not moving, for N minutes (fuel burnt for nothing);
  * low fuel        – below N % (once per tank: re-armed after a refill);
  * stopped reporting while it was working or driving (tracker unplugged, no coverage, theft);
  * used outside working hours – a machine (not a worker's phone) moves at night, in the organisation's time zone.
Alerts de-duplicate per episode (key = machine + the moment the episode started).
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from pyproj import Transformer
from shapely import contains_xy, prepare
from shapely.geometry import Point
from shapely.ops import transform, unary_union
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.compat import positions_sql
from app.models import FleetAsset, Organization
from app.services import geo, locks
from app.services.fleet.service import MOVING_KMH, field_index, geofence_on, status

log = logging.getLogger("agrosyntra.fleet")
_zone_cache: dict[tuple, tuple[float, object]] = {}


def farm_zone(db: Session, org_id: uuid.UUID, margin_m: float):
    """(zone in lon/lat, prepared; utm geometry of the fields; lon/lat→utm transformer) or None when there are no fields."""
    key = (org_id, round(margin_m))
    hit = _zone_cache.get(key)
    if hit and time.monotonic() - hit[0] < 300:
        return hit[1]
    fields = [g for _, _, g in field_index(db, org_id)]
    out = None
    if fields:
        merged = unary_union(fields)
        utm = geo.utm_crs_for(merged)
        fwd = Transformer.from_crs("EPSG:4326", utm, always_xy=True).transform
        back = Transformer.from_crs(utm, "EPSG:4326", always_xy=True).transform
        fields_utm = transform(fwd, merged)
        zone = transform(back, fields_utm.buffer(margin_m, resolution=8))
        prepare(zone)
        out = (zone, fields_utm, fwd)
    _zone_cache[key] = (time.monotonic(), out)
    return out


COUNTRY_TZ = {
    "AE": "Asia/Dubai",
    "SA": "Asia/Riyadh",
    "OM": "Asia/Muscat",
    "QA": "Asia/Qatar",
    "KW": "Asia/Kuwait",
    "BH": "Asia/Bahrain",
    "EG": "Africa/Cairo",
    "JO": "Asia/Amman",
    "IQ": "Asia/Baghdad",
    "LB": "Asia/Beirut",
    "SY": "Asia/Damascus",
    "YE": "Asia/Aden",
    "MA": "Africa/Casablanca",
    "DZ": "Africa/Algiers",
    "TN": "Africa/Tunis",
    "LY": "Africa/Tripoli",
    "SD": "Africa/Khartoum",
    "TR": "Europe/Istanbul",
    "UA": "Europe/Kyiv",
    "PK": "Asia/Karachi",
    "IN": "Asia/Kolkata",
    "GB": "Europe/London",
    "DE": "Europe/Berlin",
    "FR": "Europe/Paris",
    "ES": "Europe/Madrid",
    "IT": "Europe/Rome",
    "NL": "Europe/Amsterdam",
}


def org_timezone(db: Session, org_id: uuid.UUID) -> ZoneInfo:
    """The organisation's time zone; without one set: its country's, else the solar offset of its fields."""
    org = db.get(Organization, org_id)
    for name in (org.timezone if org else None, COUNTRY_TZ.get((org.country or "").upper()) if org else None):
        if name:
            try:
                return ZoneInfo(name)
            except Exception:  # noqa: BLE001 - unknown name: fall through
                pass
    fields = field_index(db, org_id)
    if fields:
        lon = sum(g.centroid.x for _, _, g in fields) / len(fields)
        off = max(-12, min(14, round(lon / 15)))
        return ZoneInfo("Etc/UTC" if off == 0 else f"Etc/GMT{-off:+d}")  # Etc/GMT-4 is UTC+4
    return ZoneInfo("Etc/UTC")


def outside_hours(local: datetime, start_h: float, end_h: float) -> bool:
    h = local.hour + local.minute / 60
    return not (start_h <= h < end_h) if start_h < end_h else (end_h <= h < start_h)


def _idle_since(db: Session, a: FleetAsset) -> datetime | None:
    """Start of the current stop with the engine running: just after the last moving / engine-off position."""
    last_active = db.execute(positions_sql("SELECT max(ts) AS t FROM fleet_positions WHERE asset_id = :a AND (speed_kmh >= :v OR engine_on IS FALSE)"), {"a": a.id, "v": MOVING_KMH}).scalar()
    q = "SELECT min(ts) AS t FROM fleet_positions WHERE asset_id = :a" + (" AND ts > :ts" if last_active else "")
    return db.execute(positions_sql(q), {"a": a.id, "ts": last_active}).scalar()


def _hhmm(h: float) -> str:
    return f"{int(h) % 24:02d}:{int(round((h % 1) * 60)):02d}"


def _fmt_min(m: float) -> str:
    m = int(round(m))
    return f"{m} min" if m < 60 else f"{m // 60} h {m % 60} min"


def check_org(db: Session, org_id: uuid.UUID, now: datetime | None = None) -> int:
    from app.services.monitoring import _add, org_thresholds

    now = now or datetime.now(UTC)
    th = org_thresholds(db, org_id)
    zone = None
    tz = org_timezone(db, org_id)
    org = db.get(Organization, org_id)
    start_h, end_h = (org.work_start_h, org.work_end_h) if org else (5.0, 20.0)
    n = 0
    for a in db.scalars(select(FleetAsset).where(FleetAsset.org_id == org_id, FleetAsset.active.is_(True), FleetAsset.last_at.is_not(None))):
        st = dict(a.alert_state or {})
        cur = status(a, now)
        last = a.last or {}
        lon, lat = last.get("lon"), last.get("lat")
        fid = uuid.UUID(last["field_id"]) if last.get("field_id") else None
        data = {"asset_id": str(a.id), "asset": a.name, "lon": lon, "lat": lat, "field_name": last.get("field_name")}
        seen = a.last_at.isoformat()

        # left the farm
        if lon is not None and lat is not None and geofence_on(a) and cur != "offline":
            zone = zone if zone is not None else (farm_zone(db, org_id, float(th["fleet_geofence_m"])) or False)
            if zone:
                inside = bool(contains_xy(zone[0], lon, lat))
                if st.get("zone") == "in" and not inside and th["fleet_geofence"]:
                    d_km = zone[1].distance(Point(*zone[2](lon, lat))) / 1000
                    sp = last.get("speed_kmh")
                    if _add(
                        db,
                        org_id,
                        f"fleet_geofence:{a.id}:{seen}",
                        kind="fleet_geofence",
                        severity="critical",
                        title=f"{a.name} left the farm",
                        body=f"{d_km:.1f} km from the nearest field" + (f", moving at {sp:.0f} km/h" if sp else "") + ". Open it to follow it live.",
                        data=data,
                    ):
                        n += 1
                st["zone"] = "in" if inside else "out"

        # long idle with the engine running
        if cur != "idle":
            st.pop("idle_alerted", None)
        elif th["fleet_idle"] and not st.get("idle_alerted"):  # one alert per stop, even if older positions arrive late
            since = _idle_since(db, a)
            mins = (now - since).total_seconds() / 60 if since else 0
            if since and mins >= float(th["fleet_idle_min"]):
                st["idle_alerted"] = True
                if _add(
                    db,
                    org_id,
                    f"fleet_idle:{a.id}:{since.isoformat()}",
                    field_id=fid,
                    kind="fleet_idle",
                    severity="warning",
                    title=f"{a.name} idle for {_fmt_min(mins)} with the engine on",
                    body=(f"Stopped in {last['field_name']}" if last.get("field_name") else "Stopped outside your fields") + " — check whether the engine can be switched off.",
                    data=data,
                ):
                    n += 1

        # low fuel (once per tank)
        fuel = last.get("fuel_pct")
        if fuel is not None:
            lim = float(th["fleet_fuel_pct"])
            if fuel < lim and st.get("fuel_armed", True):
                if th["fleet_fuel"] and _add(
                    db,
                    org_id,
                    f"fleet_fuel:{a.id}:{seen}",
                    field_id=fid,
                    kind="fleet_fuel",
                    severity="critical" if fuel < 5 else "warning",
                    title=f"{a.name} fuel low: {fuel:.0f}%",
                    body="Plan refuelling before it stops in the field.",
                    data=data,
                ):
                    n += 1
                st["fuel_armed"] = False
            elif fuel >= lim + 10:
                st["fuel_armed"] = True

        # stopped reporting while working / driving
        if cur == "offline" and st.get("status") in ("working", "moving") and th["fleet_offline"]:
            was = "working" if st["status"] == "working" else "driving"
            if _add(
                db,
                org_id,
                f"fleet_offline:{a.id}:{seen}",
                field_id=fid,
                kind="fleet_offline",
                severity="warning",
                title=f"{a.name} stopped reporting while {was}",
                body=(f"Last position in {last['field_name']}" if last.get("field_name") else "Last position outside your fields")
                + " — tracker unplugged, no mobile coverage or the machine was switched off abruptly.",
                data=data,
            ):
                n += 1
        # used outside working hours (one alert per machine per night)
        if cur in ("working", "moving") and a.kind != "worker" and th["fleet_after_hours"]:
            local = a.last_at.astimezone(tz)
            if outside_hours(local, start_h, end_h):
                night = (local - timedelta(hours=start_h)).date().isoformat()
                sp = last.get("speed_kmh")
                if _add(
                    db,
                    org_id,
                    f"fleet_after_hours:{a.id}:{night}",
                    field_id=fid,
                    kind="fleet_after_hours",
                    severity="critical",
                    title=f"{a.name} moving outside working hours ({local:%H:%M})",
                    body=(f"In {last['field_name']}" if last.get("field_name") else "Outside your fields") + (f" at {sp:.0f} km/h" if sp else "") + f". Working hours are {_hhmm(start_h)}–{_hhmm(end_h)}.",
                    data=data,
                ):
                    n += 1
        st["status"] = cur
        if st != (a.alert_state or {}):
            a.alert_state = st
    db.commit()
    if n:
        try:
            from app.services.monitoring import send_emails

            send_emails(db, org_id)
        except Exception:  # noqa: BLE001 - mail problems never break tracking
            log.exception("fleet alert e-mail failed")
    return n


def check_all(db: Session) -> dict:
    lock = locks.acquire(db, 727303)
    if lock is None:
        return {"skipped": True}
    try:
        orgs = list(db.scalars(select(FleetAsset.org_id).where(FleetAsset.active.is_(True)).distinct()))
        n = 0
        for oid in orgs:
            try:
                n += check_org(db, oid)
            except Exception:  # noqa: BLE001 - one tenant never stops the others
                db.rollback()
                log.exception("fleet alerts failed for org %s", oid)
        return {"orgs": len(orgs), "alerts": n}
    finally:
        db.commit()
        locks.release(lock)

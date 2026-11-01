"""Fleet alerts in the same bell as the field alerts.

Checked every fleet cycle (about a minute) from each machine's latest position:
  * left the farm   – field machinery (or any machine with the geofence switched on) goes from inside the farm area
                      (all fields + a margin) to outside it;
  * long idle       – engine on, not moving, for N minutes (fuel burnt for nothing);
  * low fuel        – below N % (once per tank: re-armed after a refill);
  * stopped reporting while it was working or driving (tracker unplugged, no coverage, theft).
Alerts de-duplicate per episode (key = machine + the moment the episode started).
"""
from __future__ import annotations

import logging
import time
import uuid
from datetime import UTC, datetime

from pyproj import Transformer
from shapely import contains_xy, prepare
from shapely.geometry import Point
from shapely.ops import transform, unary_union
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import FleetAsset
from app.services import geo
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


def _idle_since(db: Session, a: FleetAsset) -> datetime | None:
    """Start of the current stop with the engine running: just after the last moving / engine-off position."""
    last_active = db.execute(text("SELECT max(ts) FROM fleet_positions WHERE asset_id = :a AND (speed_kmh >= :v OR engine_on IS FALSE)"),
                             {"a": a.id, "v": MOVING_KMH}).scalar()
    q = "SELECT min(ts) FROM fleet_positions WHERE asset_id = :a" + (" AND ts > :t" if last_active else "")
    return db.execute(text(q), {"a": a.id, "t": last_active}).scalar()


def _fmt_min(m: float) -> str:
    m = int(round(m))
    return f"{m} min" if m < 60 else f"{m // 60} h {m % 60} min"


def check_org(db: Session, org_id: uuid.UUID, now: datetime | None = None) -> int:
    from app.services.monitoring import _add, org_thresholds

    now = now or datetime.now(UTC)
    th = org_thresholds(db, org_id)
    zone = None
    n = 0
    for a in db.scalars(select(FleetAsset).where(FleetAsset.org_id == org_id, FleetAsset.active.is_(True), FleetAsset.last_at.is_not(None))):
        st = dict(a.alert_state or {})
        cur = status(a, now)
        last = a.last or {}
        lon, lat = last.get("lon"), last.get("lat")
        fid = uuid.UUID(last["field_id"]) if last.get("field_id") else None
        data = {"asset_id": str(a.id), "lon": lon, "lat": lat}
        seen = a.last_at.isoformat()

        # left the farm
        if lon is not None and lat is not None and geofence_on(a) and cur != "offline":
            zone = zone if zone is not None else (farm_zone(db, org_id, float(th["fleet_geofence_m"])) or False)
            if zone:
                inside = bool(contains_xy(zone[0], lon, lat))
                if st.get("zone") == "in" and not inside and th["fleet_geofence"]:
                    d_km = zone[1].distance(Point(*zone[2](lon, lat))) / 1000
                    sp = last.get("speed_kmh")
                    if _add(db, org_id, f"fleet_geofence:{a.id}:{seen}", kind="fleet_geofence", severity="critical",
                            title=f"{a.name} left the farm",
                            body=f"{d_km:.1f} km from the nearest field" + (f", moving at {sp:.0f} km/h" if sp else "") + ". Open it to follow it live.",
                            data=data):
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
                if _add(db, org_id, f"fleet_idle:{a.id}:{since.isoformat()}", field_id=fid, kind="fleet_idle", severity="warning",
                        title=f"{a.name} idle for {_fmt_min(mins)} with the engine on",
                        body=(f"Stopped in {last['field_name']}" if last.get("field_name") else "Stopped outside your fields")
                        + " — check whether the engine can be switched off.", data=data):
                    n += 1

        # low fuel (once per tank)
        fuel = last.get("fuel_pct")
        if fuel is not None:
            lim = float(th["fleet_fuel_pct"])
            if fuel < lim and st.get("fuel_armed", True):
                if th["fleet_fuel"] and _add(db, org_id, f"fleet_fuel:{a.id}:{seen}", field_id=fid, kind="fleet_fuel",
                                             severity="critical" if fuel < 5 else "warning", title=f"{a.name} fuel low: {fuel:.0f}%",
                                             body="Plan refuelling before it stops in the field.", data=data):
                    n += 1
                st["fuel_armed"] = False
            elif fuel >= lim + 10:
                st["fuel_armed"] = True

        # stopped reporting while working / driving
        if cur == "offline" and st.get("status") in ("working", "moving") and th["fleet_offline"]:
            was = "working" if st["status"] == "working" else "driving"
            if _add(db, org_id, f"fleet_offline:{a.id}:{seen}", field_id=fid, kind="fleet_offline", severity="warning",
                    title=f"{a.name} stopped reporting while {was}",
                    body=(f"Last position in {last['field_name']}" if last.get("field_name") else "Last position outside your fields")
                    + " — tracker unplugged, no mobile coverage or the machine was switched off abruptly.", data=data):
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
    if not db.execute(text("SELECT pg_try_advisory_lock(727303)")).scalar():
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
        db.execute(text("SELECT pg_advisory_unlock(727303)"))
        db.commit()

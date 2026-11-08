"""Keep an organisation's sensor stations in step with the connected FieldClimate account, and link each station to
the field it stands in (or the nearest field within 3 km) unless the user chose the field."""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from shapely.geometry import Point
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Field, SensorConnection, SensorStation
from app.services import geo
from app.services.fleet.secrets import unseal
from app.services.sensors import fieldclimate as fc

NEAR_M = 3000
SYNC_EVERY = timedelta(minutes=30)


def keys_of(conn: SensorConnection) -> dict:
    return unseal(conn.secret_enc)


def nearest_field(fields: list[tuple[Field, object]], lat: float, lon: float):
    p = Point(lon, lat)
    best, best_d = None, None
    k = 111_320 * math.cos(math.radians(lat))
    for f, g in fields:
        if g.contains(p):
            return f
        d = g.distance(p)  # degrees: convert roughly
        dm = d * (k + 111_320) / 2
        if dm <= NEAR_M and (best_d is None or dm < best_d):
            best, best_d = f, dm
    return best


def sync(db: Session, conn: SensorConnection) -> dict:
    now = datetime.now(timezone.utc)
    try:
        found = fc.stations(keys_of(conn))
    except fc.FieldClimateError as e:
        conn.status, conn.last_error, conn.last_sync_at = "error", str(e), now
        db.commit()
        return {"ok": False, "error": str(e)}
    fields = [(f, geo.from_db(f.geom)) for f in db.scalars(select(Field).where(Field.org_id == conn.org_id, Field.status != "archived"))]
    have = {s.external_id: s for s in db.scalars(select(SensorStation).where(SensorStation.connection_id == conn.id))}
    seen = set()
    for st in found:
        seen.add(st["external_id"])
        row = have.get(st["external_id"])
        if row is None:
            row = SensorStation(org_id=conn.org_id, connection_id=conn.id, provider=conn.provider, external_id=st["external_id"])
            db.add(row)
        row.name, row.device, row.lat, row.lon, row.altitude_m = st["name"], st["device"], st["lat"], st["lon"], st["altitude_m"]
        row.last_communication, row.latest = st["last_communication"], st["latest"]
        if row.field_link != "manual" and row.lat is not None and row.lon is not None:
            f = nearest_field(fields, row.lat, row.lon)
            row.field_id = f.id if f else None
    gone = [s for k, s in have.items() if k not in seen]
    for s in gone:  # no longer shared with this account
        db.delete(s)
    conn.status, conn.last_error, conn.last_sync_at = "ok", None, now
    db.commit()
    return {"ok": True, "stations": len(found), "removed": len(gone)}


def sync_due(db: Session) -> dict:
    cutoff = datetime.now(timezone.utc) - SYNC_EVERY
    due = db.scalars(select(SensorConnection).where((SensorConnection.last_sync_at.is_(None)) | (SensorConnection.last_sync_at < cutoff))).all()
    n = 0
    for c in due:
        sync(db, c)
        n += 1
    return {"synced": n}

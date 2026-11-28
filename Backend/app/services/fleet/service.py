"""Fleet ingest, live state, tracks with work statistics, and connector synchronisation."""

from __future__ import annotations

import logging
import math
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta

from pyproj import Transformer
from shapely import contains_xy, prepare
from shapely.geometry import LineString, mapping
from shapely.ops import unary_union
from sqlalchemy import select

from app.db.compat import positions_sql
from app.db.types import IS_SQLITE

if IS_SQLITE:
    from sqlalchemy.dialects.sqlite import insert
else:
    from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Field, FleetAsset, FleetConnection, FleetPosition
from app.services import geo, locks
from app.services.fleet.base import AuthRequired, ConnectorError, Position
from app.services.fleet.providers import REGISTRY
from app.services.fleet.secrets import seal, unseal

log = logging.getLogger("agrosyntra.fleet")
OFFLINE_AFTER = timedelta(minutes=15)
MOVING_KMH = 2.0
FIRST_SYNC = timedelta(hours=24)

_fields_cache: dict[uuid.UUID, tuple[float, list[tuple[uuid.UUID, str, object]]]] = {}
_cache_lock = threading.Lock()


def field_index(db: Session, org_id: uuid.UUID) -> list[tuple[uuid.UUID, str, object]]:
    with _cache_lock:
        hit = _fields_cache.get(org_id)
        if hit and time.monotonic() - hit[0] < 60:
            return hit[1]
    rows = []
    for fid, name, g in db.execute(select(Field.id, Field.name, Field.geom).where(Field.org_id == org_id, Field.status != "archived")):
        shp = geo.from_db(g)
        prepare(shp)
        rows.append((fid, name, shp))
    with _cache_lock:
        _fields_cache[org_id] = (time.monotonic(), rows)
    return rows


def field_at(index, lon: float, lat: float) -> tuple[uuid.UUID | None, str | None]:
    for fid, name, g in index:
        b = g.bounds
        if b[0] <= lon <= b[2] and b[1] <= lat <= b[3] and contains_xy(g, lon, lat):
            return fid, name
    return None, None


def connector_for(conn: FleetConnection):
    if conn.provider == "john_deere" and (conn.config or {}).get("managed"):
        from app.services.deere.bridge import managed_connector

        return managed_connector(conn)  # the account connected in Integrations: platform application, rotated tokens saved at once
    cls = REGISTRY.get(conn.provider)
    if cls is None:
        raise ConnectorError(f"Unknown provider {conn.provider}")
    return cls(conn.config or {}, unseal(conn.secret_enc))


def asset_for(db: Session, org_id, conn: FleetConnection | None, external_id: str, name: str | None = None, create: bool = True, **kw) -> FleetAsset | None:
    q = select(FleetAsset).where(FleetAsset.org_id == org_id, FleetAsset.external_id == external_id)
    q = q.where(FleetAsset.connection_id == conn.id) if conn else q.where(FleetAsset.connection_id.is_(None))
    a = db.scalar(q)
    if a is None and create:
        a = FleetAsset(org_id=org_id, connection_id=conn.id if conn else None, external_id=external_id[:120], name=(name or external_id)[:200], **kw)
        db.add(a)
        db.flush()
    return a


def ingest(db: Session, org_id: uuid.UUID, conn: FleetConnection | None, positions: list[Position], *, asset: FleetAsset | None = None, auto_create: bool = True) -> dict:
    """Store positions (duplicates ignored), resolve the field under each point, refresh each asset's live state."""
    idx = field_index(db, org_id)
    by_dev: dict[str, list[Position]] = {}
    for p in positions:
        if p.valid():
            by_dev.setdefault(p.external_id, []).append(p)
    stored, skipped_devices = 0, 0
    for ext, pts in by_dev.items():
        a = asset or asset_for(db, org_id, conn, ext, name=next((p.name for p in pts if p.name), None), create=auto_create)
        if a is None or not a.active:
            skipped_devices += 1
            continue
        rows = []
        for p in pts:
            fid, _ = field_at(idx, p.lon, p.lat)
            rows.append(
                {
                    "id": uuid.uuid4(),
                    "org_id": org_id,
                    "asset_id": a.id,
                    "ts": p.ts,
                    "geom": f"SRID=4326;POINT({p.lon} {p.lat})",
                    "speed_kmh": p.speed_kmh,
                    "heading": p.heading,
                    "altitude_m": p.altitude_m,
                    "fuel_pct": p.fuel_pct,
                    "engine_hours": p.engine_hours,
                    "engine_on": p.engine_on,
                    "working": p.working,
                    "field_id": fid,
                    "extra": p.extra or {},
                }
            )
        chunk = 1000 if IS_SQLITE else 2000  # SQLite caps the number of bound values per statement
        for i in range(0, len(rows), chunk):
            res = db.execute(insert(FleetPosition).values(rows[i : i + chunk]).on_conflict_do_nothing(index_elements=["asset_id", "ts"]).returning(FleetPosition.id))
            stored += len(res.all())
        newest = max(pts, key=lambda x: x.ts)
        if a.last_at is None or newest.ts >= a.last_at:
            fid, fname = field_at(idx, newest.lon, newest.lat)
            a.last = {
                "lon": newest.lon,
                "lat": newest.lat,
                "ts": newest.ts.isoformat(),
                "speed_kmh": newest.speed_kmh,
                "heading": newest.heading,
                "fuel_pct": newest.fuel_pct,
                "engine_hours": newest.engine_hours,
                "engine_on": newest.engine_on,
                "working": newest.working,
                "field_id": str(fid) if fid else None,
                "field_name": fname,
                **({"battery": newest.extra["batteryLevel"]} if "batteryLevel" in newest.extra else {}),
            }
            a.last_at = newest.ts
    db.commit()
    return {"received": len(positions), "stored": stored, "devices": len(by_dev), "skipped_devices": skipped_devices}


def status(a: FleetAsset, now: datetime | None = None) -> str:
    now = now or datetime.now(UTC)
    if not a.last_at:
        return "no_data"
    if now - a.last_at > OFFLINE_AFTER:
        return "offline"
    sp = a.last.get("speed_kmh")
    if sp is not None and sp >= MOVING_KMH:
        return "working" if a.last.get("working") or (a.last.get("working") is None and a.last.get("field_id")) else "moving"
    return "off" if a.last.get("engine_on") is False else "idle"


FIELD_MACHINERY = {"tractor", "sprayer", "combine", "implement", "drone"}


def geofence_on(a: FleetAsset) -> bool:
    return a.geofence if a.geofence is not None else a.kind in FIELD_MACHINERY


def asset_out(a: FleetAsset, conn_names: dict | None = None, field_names: dict | None = None) -> dict:
    return {
        "id": str(a.id),
        "name": a.name,
        "kind": a.kind,
        "make": a.make,
        "model": a.model,
        "color": a.color,
        "external_id": a.external_id,
        "connection_id": str(a.connection_id) if a.connection_id else None,
        "connection": (conn_names or {}).get(a.connection_id, "Manual"),
        "implement_width_m": a.implement_width_m,
        "field_id": str(a.field_id) if a.field_id else None,
        "field_name": (field_names or {}).get(a.field_id) if a.field_id else None,
        "active": a.active,
        "geofence": geofence_on(a),
        "last": a.last,
        "last_at": a.last_at.isoformat() if a.last_at else None,
        "status": status(a),
    }


# ------------------------------------------------------------------ tracks & work statistics
def _hav_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371008.8
    la1, la2 = math.radians(a[1]), math.radians(b[1])
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(math.radians(b[0] - a[0]) / 2) ** 2
    return 2 * r * math.asin(min(1, math.sqrt(h)))


def _swath(segs: list[tuple], crs, width: float):
    """Worked strip: consecutive segments chained into polylines, projected in one call, buffered once per chain
    (thousands of tiny buffers + a big union were the slow part)."""
    chains: list[list] = []
    for a, b in segs:
        if chains and chains[-1][-1] == a:
            chains[-1].append(b)
        else:
            chains.append([a, b])
    tr = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    polys = []
    for ch in chains:
        xs, ys = tr.transform([c[0] for c in ch], [c[1] for c in ch])
        ln = LineString(list(zip(xs, ys, strict=True)))
        if ln.length > 0:
            polys.append(ln.buffer(width / 2, cap_style="flat", join_style="round"))
    return unary_union(polys)


def segments(pts: list[dict]):
    """Consecutive position pairs that are real driving or standing: (p0, p1, seconds, metres, km/h).
    Gaps over 10 min are not driving; GPS jumps and out-of-order fixes (impossible movement) are dropped."""
    for i in range(1, len(pts)):
        p0, p1 = pts[i - 1], pts[i]
        dt = (p1["ts"] - p0["ts"]).total_seconds()
        if dt <= 0 or dt > 600:
            continue
        d = _hav_m((p0["lon"], p0["lat"]), (p1["lon"], p1["lat"]))
        implied = d / dt * 3.6
        v = p1["speed"] if p1["speed"] is not None else implied
        if v > 160 or (implied > 60 and implied > 2.5 * v + 20):
            continue
        yield p0, p1, dt, d, v


def track(db: Session, a: FleetAsset, start: datetime, end: datetime, max_points: int = 6000) -> dict:
    rows = db.execute(
        positions_sql("SELECT ts, ST_X(geom), ST_Y(geom), speed_kmh, heading, engine_on, working, field_id, fuel_pct FROM fleet_positions WHERE asset_id = :a AND ts >= :s AND ts <= :e ORDER BY ts"),
        {"a": a.id, "s": start, "e": end},
    ).all()
    pts = [{"ts": r[0], "lon": r[1], "lat": r[2], "speed": r[3], "heading": r[4], "engine_on": r[5], "working": r[6], "field_id": r[7], "fuel": r[8]} for r in rows]
    names = {fid: n for fid, n, _ in field_index(db, a.org_id)}
    geoms = {fid: g for fid, _, g in field_index(db, a.org_id)}
    dist = moving_s = idle_s = 0.0
    vmax = 0.0
    per_field: dict = {}
    for p0, p1, dt, d, v in segments(pts):
        vmax = max(vmax, v)
        moving = v >= MOVING_KMH
        dist += d if moving else 0
        moving_s += dt if moving else 0
        idle_s += 0 if moving else dt
        if p0["field_id"] and p0["field_id"] == p1["field_id"]:
            f = per_field.setdefault(p0["field_id"], {"seconds": 0.0, "distance_m": 0.0, "segments": []})
            f["seconds"] += dt
            if moving:
                f["distance_m"] += d
                working = p1["working"] if p1["working"] is not None else True
                if working:
                    f["segments"].append(((p0["lon"], p0["lat"]), (p1["lon"], p1["lat"])))
    fields_out = []
    coverage_feats = []
    width = a.implement_width_m
    for fid, f in per_field.items():
        cov_ha = field_ha = None
        if width and f["segments"] and fid in geoms:
            fg, crs = geo.to_utm(geoms[fid])
            sw = _swath(f["segments"], crs, width).intersection(fg)
            cov_ha = round(sw.area / 10_000, 2)
            coverage_feats.append({"type": "Feature", "properties": {"field_id": str(fid), "covered_ha": cov_ha}, "geometry": mapping(geo.project(sw.simplify(0.5), crs, "EPSG:4326"))})
            field_ha = fg.area / 10_000
        fields_out.append(
            {
                "field_id": str(fid),
                "name": names.get(fid, ""),
                "minutes": round(f["seconds"] / 60),
                "distance_km": round(f["distance_m"] / 1000, 2),
                "covered_ha": cov_ha,
                "covered_pct": round(100 * cov_ha / field_ha, 1) if cov_ha is not None and field_ha else None,
            }
        )
    step = max(1, math.ceil(len(pts) / max_points))
    keep = pts[::step] + ([pts[-1]] if pts and (len(pts) - 1) % step else [])
    fuel = [p["fuel"] for p in pts if p["fuel"] is not None]
    return {
        "asset": asset_out(a),
        "from": start.isoformat(),
        "to": end.isoformat(),
        "points": [
            {"t": p["ts"].isoformat(), "lon": round(p["lon"], 7), "lat": round(p["lat"], 7), "v": round(p["speed"], 1) if p["speed"] is not None else None, "h": p["heading"], "w": p["working"]} for p in keep
        ],
        "stats": {
            "points": len(pts),
            "distance_km": round(dist / 1000, 2),
            "moving_min": round(moving_s / 60),
            "idle_min": round(idle_s / 60),
            "max_kmh": round(vmax, 1),
            "avg_moving_kmh": round(dist / moving_s * 3.6, 1) if moving_s else None,
            "fuel_used_pct": round(fuel[0] - fuel[-1], 1) if len(fuel) > 1 and fuel[0] >= fuel[-1] else None,
        },
        "fields": sorted(fields_out, key=lambda x: -x["minutes"]),
        "coverage": {"type": "FeatureCollection", "features": coverage_feats},
    }


# ------------------------------------------------------------------ sync
def sync_connection(db: Session, conn: FleetConnection, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    c = connector_for(conn)
    out = {"devices": 0, "stored": 0}
    try:
        devices = c.list_devices()
        out["devices"] = len(devices)
        for d in devices:
            a = asset_for(db, conn.org_id, conn, d.external_id, name=d.name, kind=d.kind, make=d.make[:80], model=d.model[:120])
            if a.make == "" and d.make:
                a.make = d.make[:80]
        db.flush()
        cursor = dict(conn.cursor or {})
        assets = db.scalars(select(FleetAsset).where(FleetAsset.connection_id == conn.id, FleetAsset.active.is_(True))).all()
        for a in assets:
            since = datetime.fromisoformat(cursor[a.external_id]) if a.external_id in cursor else now - FIRST_SYNC
            pts = c.fetch_positions(a.external_id, since, now)
            r = ingest(db, conn.org_id, conn, pts, asset=a)
            out["stored"] += r["stored"]
            if pts:
                cursor[a.external_id] = (max(p.ts for p in pts) + timedelta(seconds=1)).isoformat()
        conn.cursor = cursor
        conn.status, conn.last_error = "active", None
    except AuthRequired as e:
        conn.status, conn.last_error = "needs_auth", str(e)
    except ConnectorError as e:
        conn.status, conn.last_error = "error", str(e)
    conn.last_sync_at = now
    if c.secrets != unseal(conn.secret_enc):  # refreshed OAuth tokens
        conn.secret_enc = seal(c.secrets)
    db.commit()
    return {**out, "status": conn.status, "error": conn.last_error}


def sync_all(db: Session, interval_s: float = 60) -> dict:
    lock = locks.acquire(db, 727302)
    if lock is None:
        return {"skipped": True}
    try:
        cutoff = datetime.now(UTC) - timedelta(seconds=interval_s * 0.9)
        conns = db.scalars(select(FleetConnection).where(FleetConnection.provider.in_(["traccar", "john_deere", "trimble", "rest"]), FleetConnection.status.in_(["active", "error"]))).all()
        n = 0
        for conn in conns:
            if conn.last_sync_at and conn.last_sync_at > cutoff:
                continue
            try:
                sync_connection(db, conn)
                n += 1
            except Exception:  # noqa: BLE001 - one connection never stops the others
                db.rollback()
                log.exception("fleet sync failed for %s", conn.id)
        return {"synced": n}
    finally:
        db.commit()
        locks.release(lock)

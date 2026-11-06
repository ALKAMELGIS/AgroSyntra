"""Work sessions: a machine working continuously inside one field, detected from its track.

A session is the run of "working" segments (moving, implement not reported up) inside the same field; it continues
across stops shorter than SESSION_GAP and ends when the machine works elsewhere or stays away/stopped longer.
Sessions of at least MIN_WORK are kept. While the machine is still at it the session is "open"; once it ends
it becomes "suggested" (with a bell notification) and can be recorded as an operation in one click — or dismissed.
Recorded/dismissed sessions are never suggested again, even if late positions extend them.
"""
from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta

from shapely.geometry import mapping
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.db.compat import positions_sql
from app.models import FleetAsset, FleetWorkSession
from app.services import geo, locks
from app.services.fleet.service import MOVING_KMH, _swath, field_index, segments

log = logging.getLogger("agrosyntra.fleet")
SESSION_GAP = timedelta(minutes=30)
MIN_WORK = timedelta(minutes=10)
LOOKBACK = timedelta(hours=36)
KIND_OPERATION = {"sprayer": "spraying", "combine": "harvest", "tractor": "tillage", "drone": "spraying"}


def _runs(pts: list[dict]) -> list[dict]:
    """Group working segments into per-field runs."""
    runs: list[dict] = []
    cur: dict | None = None
    for p0, p1, dt, d, v in segments(pts):
        fid = p0["field_id"] if p0["field_id"] and p0["field_id"] == p1["field_id"] else None
        working = fid is not None and v >= MOVING_KMH and p1["working"] is not False
        if not working:
            continue
        if cur and cur["field_id"] == fid and p0["ts"] - cur["end"] <= SESSION_GAP:
            cur["end"] = p1["ts"]
        else:
            cur = {"field_id": fid, "start": p0["ts"], "end": p1["ts"], "work_s": 0.0, "dist": 0.0, "segs": []}
            runs.append(cur)
        cur["work_s"] += dt
        cur["dist"] += d
        cur["segs"].append(((p0["lon"], p0["lat"]), (p1["lon"], p1["lat"])))
    return [r for r in runs if r["work_s"] >= MIN_WORK.total_seconds()]


def detect_asset(db: Session, a: FleetAsset, now: datetime | None = None) -> list[FleetWorkSession]:
    """Update this machine's sessions from its recent track. Returns sessions that just ended (became suggestions)."""
    now = now or datetime.now(UTC)
    rows = db.execute(positions_sql("SELECT ts, ST_X(geom), ST_Y(geom), speed_kmh, working, field_id FROM fleet_positions "
                           "WHERE asset_id = :a AND ts >= :s AND ts <= :e ORDER BY ts"), {"a": a.id, "s": now - LOOKBACK, "e": now}).all()
    pts = [{"ts": r[0], "lon": r[1], "lat": r[2], "speed": r[3], "working": r[4], "field_id": r[5]} for r in rows]
    geoms = {fid: g for fid, _, g in field_index(db, a.org_id)}
    ended: list[FleetWorkSession] = []
    runs = _runs(pts)
    last_field = pts[-1]["field_id"] if pts else None
    for i, r in enumerate(runs):
        later_elsewhere = any(o["field_id"] != r["field_id"] and o["start"] > r["end"] for o in runs[i + 1:])
        closed = now - r["end"] > SESSION_GAP or later_elsewhere or (last_field != r["field_id"] and a.last_at and a.last_at - r["end"] > timedelta(minutes=5))
        s = db.scalar(select(FleetWorkSession).where(
            FleetWorkSession.asset_id == a.id, FleetWorkSession.field_id == r["field_id"],
            FleetWorkSession.started_at <= r["end"] + SESSION_GAP, FleetWorkSession.ended_at >= r["start"] - SESSION_GAP)
            .order_by(FleetWorkSession.started_at))
        if s is not None and s.status in ("recorded", "dismissed"):
            continue
        cov = pct = cov_geo = None
        if a.implement_width_m and r["field_id"] in geoms:
            fg, crs = geo.to_utm(geoms[r["field_id"]])
            sw = _swath(r["segs"], crs, a.implement_width_m).intersection(fg)
            cov, pct = round(sw.area / 10_000, 2), round(100 * sw.area / fg.area, 1) if fg.area else None
            cov_geo = mapping(geo.project(sw.simplify(1.0), crs, "EPSG:4326"))
        if s is None:
            s = FleetWorkSession(org_id=a.org_id, asset_id=a.id, field_id=r["field_id"], status="open",
                                 operation_kind=a.default_operation or KIND_OPERATION.get(a.kind, "other"))
            db.add(s)
        s.started_at, s.ended_at = min(r["start"], s.started_at or r["start"]), max(r["end"], s.ended_at or r["end"])
        s.work_min, s.distance_km = round(r["work_s"] / 60, 1), round(r["dist"] / 1000, 2)
        s.covered_ha, s.covered_pct, s.coverage = cov, pct, cov_geo
        if closed and s.status == "open":
            s.status = "suggested"
            ended.append(s)
    db.flush()
    return ended


def _fmt(m: float) -> str:
    m = int(round(m))
    return f"{m} min" if m < 60 else f"{m // 60} h {m % 60} min"


def detect_org(db: Session, org_id: uuid.UUID, now: datetime | None = None) -> int:
    from app.services.monitoring import _add

    now = now or datetime.now(UTC)
    names = {fid: n for fid, n, _ in field_index(db, org_id)}
    n = 0
    for a in db.scalars(select(FleetAsset).where(FleetAsset.org_id == org_id, FleetAsset.active.is_(True),
                                                 FleetAsset.last_at >= now - LOOKBACK, FleetAsset.kind != "worker")):
        for s in detect_asset(db, a, now):
            area = f" · {s.covered_ha:.1f} ha ({s.covered_pct:.0f}%)" if s.covered_ha is not None and s.covered_pct is not None else ""
            if _add(db, org_id, f"fleet_work:{s.id}", field_id=s.field_id, kind="fleet_work", severity="info",
                    title=f"{a.name} finished work on {names.get(s.field_id, 'a field')}",
                    body=f"{_fmt(s.work_min)}{area} — record it as an operation?",
                    data={"asset_id": str(a.id), "session_id": str(s.id)}):
                n += 1
    db.commit()
    return n


def detect_all(db: Session) -> dict:
    lock = locks.acquire(db, 727304)
    if lock is None:
        return {"skipped": True}
    try:
        orgs = list(db.scalars(select(FleetAsset.org_id).where(FleetAsset.active.is_(True),
                                                               FleetAsset.last_at >= datetime.now(UTC) - LOOKBACK).distinct()))
        n = 0
        for oid in orgs:
            try:
                n += detect_org(db, oid)
            except Exception:  # noqa: BLE001 - one tenant never stops the others
                db.rollback()
                log.exception("work sessions failed for org %s", oid)
        return {"orgs": len(orgs), "suggested": n}
    finally:
        db.commit()
        locks.release(lock)

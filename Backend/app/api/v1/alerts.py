"""In-app alerts (bell) + per-user alert preferences + manual "check now"."""
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_org_context, require
from app.core.errors import NotFound
from app.core.permissions import Perm
from app.db.session import SessionLocal
from app.models import Alert, AlertPreference, Field, MonitoringState
from app.services import monitoring

router = APIRouter(tags=["alerts"])

PREF_KEYS = set(monitoring.DEFAULT_PREFS)


def _out(a: Alert, uid: uuid.UUID, names: dict) -> dict:
    return {"id": str(a.id), "field_id": str(a.field_id) if a.field_id else None, "field_name": names.get(a.field_id, ""),
            "kind": a.kind, "severity": a.severity, "title": a.title, "body": a.body, "data": a.data,
            "created_at": a.created_at.isoformat(), "read": str(uid) in (a.read_by or [])}


def _prefs(ctx: OrgContext) -> dict:
    p = ctx.db.scalar(select(AlertPreference.prefs).where(AlertPreference.org_id == ctx.org.id, AlertPreference.user_id == ctx.user.id))
    return {**monitoring.DEFAULT_PREFS, **(p or {})}


@router.get("/alerts")
def list_alerts(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None,
                unread: bool = False, limit: int = Query(default=50, le=200)):
    prefs = _prefs(ctx)
    muted = [k for k in monitoring.KIND_FOR_PREF if not prefs.get(k, True)]
    q = select(Alert).where(Alert.org_id == ctx.org.id)
    if muted:
        q = q.where(Alert.kind.not_in(muted))
    if field_id:
        q = q.where(Alert.field_id == field_id)
    rows = list(ctx.db.scalars(q.order_by(Alert.created_at.desc()).limit(500 if unread else limit)))
    uid = str(ctx.user.id)
    if unread:
        rows = [a for a in rows if uid not in (a.read_by or [])][:limit]
    fids = {a.field_id for a in rows if a.field_id}
    names = {i: n for i, n in ctx.db.execute(select(Field.id, Field.name).where(Field.id.in_(fids))).all()} if fids else {}
    unread_n = ctx.db.scalar(select(func.count()).select_from(Alert).where(
        Alert.org_id == ctx.org.id, ~Alert.read_by.contains([uid]), *( [Alert.kind.not_in(muted)] if muted else [] )))
    st = ctx.db.scalar(select(MonitoringState).where(MonitoringState.org_id == ctx.org.id))
    return {"items": [_out(a, ctx.user.id, names) for a in rows], "unread": unread_n or 0,
            "last_scan": st.last_run_at.isoformat() if st and st.last_run_at else None, "last_result": st.last_result if st else None}


@router.post("/alerts/{alert_id}/read")
def mark_read(alert_id: uuid.UUID, ctx: OrgContext = Depends(get_org_context)):
    a = ctx.db.scalar(select(Alert).where(Alert.id == alert_id, Alert.org_id == ctx.org.id))
    if a is None:
        raise NotFound("Alert")
    uid = str(ctx.user.id)
    if uid not in (a.read_by or []):
        a.read_by = [*(a.read_by or []), uid]
        ctx.db.commit()
    return {"ok": True}


@router.post("/alerts/read-all")
def mark_all_read(ctx: OrgContext = Depends(get_org_context)):
    uid = str(ctx.user.id)
    rows = ctx.db.scalars(select(Alert).where(Alert.org_id == ctx.org.id, ~Alert.read_by.contains([uid])))
    n = 0
    for a in rows:
        a.read_by = [*(a.read_by or []), uid]
        n += 1
    ctx.db.commit()
    return {"marked": n}


@router.get("/alerts/settings")
def get_settings_(ctx: OrgContext = Depends(get_org_context)):
    return _prefs(ctx)


@router.put("/alerts/settings")
def put_settings(body: dict, ctx: OrgContext = Depends(get_org_context)):
    cur = _prefs(ctx)
    for k, v in body.items():
        if k not in PREF_KEYS:
            continue
        d = monitoring.DEFAULT_PREFS[k]
        if isinstance(d, bool):
            cur[k] = bool(v)
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            lo, hi = {"drop_ndvi": (0.03, 0.4), "drop_area_pct": (1, 100), "heat_c": (25, 60), "frost_c": (-10, 10), "wind_kmh": (10, 120), "rain_mm": (1, 200),
                      "fleet_geofence_m": (0, 5000), "fleet_idle_min": (5, 240), "fleet_fuel_pct": (5, 50)}[k]
            cur[k] = min(max(float(v), lo), hi)
    row = ctx.db.scalar(select(AlertPreference).where(AlertPreference.org_id == ctx.org.id, AlertPreference.user_id == ctx.user.id))
    if row is None:
        row = AlertPreference(org_id=ctx.org.id, user_id=ctx.user.id, prefs=cur)
        ctx.db.add(row)
    else:
        row.prefs = cur
    ctx.db.commit()
    return cur


def _scan(org_id: uuid.UUID) -> None:
    db = SessionLocal()
    try:
        monitoring.scan_org(db, org_id)
    finally:
        db.close()


@router.post("/alerts/scan", status_code=202)
def scan_now(bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """Check for new satellite images and weather risks now (otherwise automatic every few hours)."""
    st = ctx.db.scalar(select(MonitoringState).where(MonitoringState.org_id == ctx.org.id))
    if st and st.last_run_at and (datetime.now(UTC) - st.last_run_at).total_seconds() < 120:
        return {"started": False, "reason": "Checked less than 2 minutes ago"}
    bg.add_task(_scan, ctx.org.id)
    return {"started": True}

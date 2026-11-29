"""In-app alerts (bell) + per-user alert preferences + manual "check now"."""

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_org_context, require
from app.core.errors import BadRequest, NotFound
from app.core.permissions import Perm
from app.db.compat import json_list_has
from app.db.session import SessionLocal
from app.models import Alert, AlertPreference, Field, MonitoringState
from app.services import geo, monitoring

router = APIRouter(tags=["alerts"])

PREF_KEYS = set(monitoring.DEFAULT_PREFS)
CHOICES = {"whatsapp_min": ("warning", "critical"), "lang": ("ar", "en")}


def _out(a: Alert, uid: uuid.UUID, names: dict, locs: dict | None = None) -> dict:
    loc = (locs or {}).get(a.field_id) or {}
    return {
        "id": str(a.id),
        "field_id": str(a.field_id) if a.field_id else None,
        "field_name": names.get(a.field_id, ""),
        "location_id": loc.get("location_id"),
        "bbox": loc.get("bbox"),
        "kind": a.kind,
        "severity": a.severity,
        "title": a.title,
        "body": a.body,
        "data": a.data,
        "created_at": a.created_at.isoformat(),
        "read": str(uid) in (a.read_by or []),
    }


def _prefs(ctx: OrgContext) -> dict:
    p = ctx.db.scalar(select(AlertPreference.prefs).where(AlertPreference.org_id == ctx.org.id, AlertPreference.user_id == ctx.user.id))
    return {k: v for k, v in {**monitoring.DEFAULT_PREFS, **(p or {})}.items() if not k.startswith("_")}  # "_…" = private (verification code)


def _row(ctx: OrgContext) -> AlertPreference:
    row = ctx.db.scalar(select(AlertPreference).where(AlertPreference.org_id == ctx.org.id, AlertPreference.user_id == ctx.user.id))
    if row is None:
        row = AlertPreference(org_id=ctx.org.id, user_id=ctx.user.id, prefs={})
        ctx.db.add(row)
    return row


@router.get("/alerts")
def list_alerts(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None, unread: bool = False, limit: int = Query(default=50, le=200)):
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
    fl = ctx.db.scalars(select(Field).where(Field.id.in_(fids))).all() if fids else []
    names = {f.id: f.name for f in fl}
    # each alert's location: its Location ID and the box the map zooms to
    locs = {f.id: {"location_id": f.location_id, "bbox": [round(v, 6) for v in geo.from_db(f.geom).bounds]} for f in fl}
    unread_n = ctx.db.scalar(select(func.count()).select_from(Alert).where(Alert.org_id == ctx.org.id, ~json_list_has(Alert.read_by, uid), *([Alert.kind.not_in(muted)] if muted else [])))
    st = ctx.db.scalar(select(MonitoringState).where(MonitoringState.org_id == ctx.org.id))
    return {
        "items": [_out(a, ctx.user.id, names, locs) for a in rows],
        "unread": unread_n or 0,
        "last_scan": st.last_run_at.isoformat() if st and st.last_run_at else None,
        "last_result": st.last_result if st else None,
    }


@router.get("/alerts/{alert_id}/scouting")
def scouting_sheet(alert_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), lang: str = Query(default="en", pattern="^(en|ar)$")):
    """The page to take into the field after a drop alert: the change map, numbered places with coordinates, a checklist
    for the shape of the drop and room for notes. Free: it belongs to the alert."""
    from fastapi import Response

    from app.models import Organization
    from app.services import scouting_sheet, storage

    a = ctx.db.scalar(select(Alert).where(Alert.id == alert_id, Alert.org_id == ctx.org.id))
    if a is None or a.kind not in ("vegetation_drop", "moisture_drop"):
        raise NotFound("Alert")
    f = ctx.db.get(Field, a.field_id) if a.field_id else None
    png = None
    if a.data.get("scout_key"):
        try:
            png = storage.get(a.data["scout_key"])
        except Exception:  # noqa: BLE001 - the sheet still lists the places
            png = None
    org = ctx.db.get(Organization, ctx.org.id)
    maps = None
    if f is not None:
        from app.services import report_maps

        try:
            maps = report_maps.collect(ctx.db, f)
        except Exception:  # noqa: BLE001 - page 1 is enough to scout
            maps = None
    body = scouting_sheet.render(
        {"maps": maps, "field": f.name if f else "", "org": org.name if org else "", "kind": a.kind, "severity": a.severity, "created": a.created_at.date().isoformat(), "data": a.data or {}, "png": png}, lang
    )
    name = f"AgroSyntra-scouting-{(f.name if f else 'field')}-{a.data.get('date', '')}".replace(" ", "-")
    return Response(body, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}.pdf"'})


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
    rows = ctx.db.scalars(select(Alert).where(Alert.org_id == ctx.org.id, ~json_list_has(Alert.read_by, uid)))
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
        elif k in CHOICES:
            if v in CHOICES[k]:
                cur[k] = v
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            lo, hi = {
                "weather_brief_hour": (0, 23),
                "drop_ndvi": (0.03, 0.4),
                "drop_area_pct": (1, 100),
                "heat_c": (25, 60),
                "frost_c": (-10, 10),
                "wind_kmh": (10, 120),
                "rain_mm": (1, 200),
                "fleet_geofence_m": (0, 5000),
                "fleet_idle_min": (5, 240),
                "fleet_fuel_pct": (5, 50),
            }[k]
            cur[k] = min(max(float(v), lo), hi)
    if cur.get("whatsapp") and not cur.get("whatsapp_phone"):
        cur["whatsapp"] = False  # WhatsApp needs a verified number first
    row = _row(ctx)
    row.prefs = {**(row.prefs or {}), **cur}
    ctx.db.commit()
    return _prefs(ctx)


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


# ------------------------------------------------------------------ WhatsApp number (verified by a code) and the daily weather brief
class PhoneIn(BaseModel):
    phone: str = PField(min_length=6, max_length=30)
    lang: str = PField(default="ar", pattern="^(en|ar)$")


class CodeIn(BaseModel):
    code: str = PField(min_length=6, max_length=6, pattern="^[0-9]{6}$")


def _hash(code: str, uid) -> str:
    return hashlib.sha256(f"{uid}:{code}".encode()).hexdigest()


@router.get("/alerts/channels")
def channels(ctx: OrgContext = Depends(get_org_context)):
    from app.services import mailer, whatsapp

    return {"email_configured": mailer.configured(ctx.db), "whatsapp_configured": whatsapp.configured(ctx.db)}


@router.post("/alerts/whatsapp/verify")
def whatsapp_verify(body: PhoneIn, ctx: OrgContext = Depends(get_org_context)):
    """Send a 6-digit code to the number; it is linked only after the code is entered."""
    from app.services import notify, whatsapp

    try:
        to = whatsapp.phone(body.phone)
    except whatsapp.WhatsAppError as e:
        raise BadRequest(str(e)) from e
    row = _row(ctx)
    pend = (row.prefs or {}).get("_wa_code") or {}
    now = datetime.now(UTC)
    if pend.get("sent_at") and (now - datetime.fromisoformat(pend["sent_at"])).total_seconds() < 60:
        raise BadRequest("Wait a minute before asking for another code")
    code = f"{secrets.randbelow(1_000_000):06d}"
    try:
        whatsapp.send(ctx.db, to, notify.t("code_h", body.lang), notify.t("code_d", body.lang, code=code), body.lang)
    except whatsapp.WhatsAppError as e:
        raise BadRequest(str(e)) from e
    row.prefs = {**(row.prefs or {}), "_wa_code": {"h": _hash(code, ctx.user.id), "phone": to, "exp": (now + timedelta(minutes=10)).isoformat(), "sent_at": now.isoformat(), "tries": 0}, "lang": body.lang}
    ctx.db.commit()
    return {"sent_to": to}


@router.post("/alerts/whatsapp/confirm")
def whatsapp_confirm(body: CodeIn, ctx: OrgContext = Depends(get_org_context)):
    row = _row(ctx)
    p = dict(row.prefs or {})
    pend = p.get("_wa_code") or {}
    if not pend or datetime.fromisoformat(pend["exp"]) < datetime.now(UTC) or pend.get("tries", 0) >= 5:
        p.pop("_wa_code", None)
        row.prefs = p
        ctx.db.commit()
        raise BadRequest("The code has expired — ask for a new one")
    if not hmac.compare_digest(pend["h"], _hash(body.code, ctx.user.id)):
        p["_wa_code"] = {**pend, "tries": pend.get("tries", 0) + 1}
        row.prefs = p
        ctx.db.commit()
        raise BadRequest("Wrong code")
    p.pop("_wa_code", None)
    row.prefs = {**p, "whatsapp_phone": pend["phone"], "whatsapp": True, "whatsapp_error": None}
    ctx.db.commit()
    return _prefs(ctx)


@router.delete("/alerts/whatsapp")
def whatsapp_unlink(ctx: OrgContext = Depends(get_org_context)):
    row = _row(ctx)
    p = {k: v for k, v in (row.prefs or {}).items() if k not in ("whatsapp_phone", "_wa_code", "whatsapp_error")}
    row.prefs = {**p, "whatsapp": False}
    ctx.db.commit()
    return _prefs(ctx)


@router.post("/alerts/whatsapp/test")
def whatsapp_test(ctx: OrgContext = Depends(get_org_context)):
    from app.services import whatsapp

    p = _prefs(ctx)
    if not p.get("whatsapp_phone"):
        raise BadRequest("Link a WhatsApp number first")
    lang = "ar" if p.get("lang") == "ar" else "en"
    try:
        whatsapp.send(ctx.db, p["whatsapp_phone"], "AgroSyntra", "تم ربط واتساب: ستصلك التنبيهات المهمة هنا." if lang == "ar" else "WhatsApp is linked: important alerts will reach you here.", lang)
    except whatsapp.WhatsAppError as e:
        raise BadRequest(str(e)) from e
    return {"ok": True}


@router.get("/alerts/weather-brief")
def weather_brief_preview(ctx: OrgContext = Depends(require(Perm.fields_read)), lang: str = Query(default="ar", pattern="^(en|ar)$")):
    from app.services import notify

    b = notify.build_brief(ctx.db, ctx.org.id, lang)
    return {"heading": b["heading"], "text": b["text"], "farms": b["farms"]}


@router.post("/alerts/weather-brief/send")
def weather_brief_send(ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Send today's brief to me now, on the channels I chose."""
    from app.services import notify

    p = _prefs(ctx)
    if not (p.get("weather_brief_whatsapp") and p.get("whatsapp_phone")) and not p.get("weather_brief_email"):
        raise BadRequest("Choose WhatsApp (with a linked number) or e-mail for the weather brief first")
    _row(ctx)
    ctx.db.commit()
    r = notify.send_briefs(ctx.db, only_user=ctx.user.id, force=True)
    err = _prefs(ctx).get("weather_brief_error")
    if err:
        raise BadRequest(err)
    return r

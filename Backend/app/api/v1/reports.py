"""Season report for owners and farmers — the same content as PDF (print / share), Word (edit and add comments) or Excel (all the numbers)."""

import re
import uuid
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from fastapi import Path as PathParam
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, EmailStr, field_validator
from pydantic import Field as PField
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import OrgContext, get_db, get_owned, require
from app.core.errors import BadRequest, NotFound
from app.core.permissions import Perm
from app.models import Field, ReportSchedule, ReportShare, Season

router = APIRouter(tags=["reports"])
MEDIA = {"pdf": "application/pdf", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


def _prices(s: str) -> dict[str, float]:
    out = {}
    for part in s.split(","):
        k, _, v = part.partition(":")
        try:
            if k.strip() and float(v) > 0:
                out[k.strip().lower()] = float(v)
        except ValueError:
            continue
    return out


@router.get("/reports/season")
def season_report(
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    season_id: uuid.UUID | None = None,
    format: str = Query(default="pdf", pattern="^(pdf|docx|xlsx)$"),
    lang: str = Query(default="en", pattern="^(en|ar)$"),  # noqa: A002
    prices: str = Query(default="", max_length=2000),
):
    from app.services.season_report import data, docx, pdf, xlsx

    d = data.collect(ctx, season_id, _prices(prices))
    body = {"pdf": pdf.render, "docx": docx.render, "xlsx": xlsx.render}[format](d, lang)
    season = d["season"]["name"] if d["season"] else "all-seasons"
    name = re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-season-report-{d['org']}-{season}").strip("-")[:90]
    return Response(body, media_type=MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


@router.get("/reports/farm-month")
def farm_month(
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    format: str = Query(default="pdf", pattern="^(json|pdf|xlsx)$"),
    lang: str = Query(default="en", pattern="^(en|ar)$"),  # noqa: A002
):
    """Farm month: every field ranked by how much it needs the owner (water, drop alerts, vegetation change), the
    month in four figures and its weather against the 5-year normal. Free, like the season report."""
    from app.services.farm_month import data, pdf, xlsx
    from app.services.farm_month.view import build

    d = data.collect(ctx, month)
    if format == "json":
        v = build(d, lang)
        for x in v["rows"]:
            e = x.get("ndvi_end") or {}
            png = e.pop("png", None)
            x["map_url"] = f"/api/v1/observations/{e['map_id']}/image.png" if png and e.get("map_id") else None
        return v
    body = {"pdf": pdf.render, "xlsx": xlsx.render}[format](d, lang)
    name = re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-farm-month-{d['org']}-{d['month']['first'][:7]}").strip("-")[:90]
    return Response(body, media_type=MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


@router.get("/reports/manager-week")
def manager_week(
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    format: str = Query(default="pdf", pattern="^(pdf|xlsx|json)$"),  # noqa: A002
    lang: str = Query(default="en", pattern="^(en|ar)$"),
):
    """The manager's week: done vs planned, overdue, water vs need, alerts and the first things to decide."""
    from app.services import manager_week as mw

    d = mw.collect(ctx.db, ctx.org.id, lang)
    if format == "json":
        return d
    body = (mw.pdf if format == "pdf" else mw.xlsx)(d, lang)
    return Response(body, media_type=MEDIA[format], headers={"Content-Disposition": f'attachment; filename="AgroSyntra-manager-week-{d["end"]}.{format}"'})


# ------------------------------------------------------------------ delivery: e-mail schedules and share links
class ScheduleIn(BaseModel):
    name: str = PField(min_length=1, max_length=120)
    kind: str = PField(pattern="^(season|field|brief|month|manager)$")
    field_ids: list[uuid.UUID] = PField(default_factory=list, max_length=500)
    season_id: uuid.UUID | None = None
    format: str = PField(default="pdf", pattern="^(pdf|docx|xlsx)$")
    lang: str = PField(default="ar", pattern="^(en|ar)$")
    frequency: str = PField(default="weekly", pattern="^(weekly|monthly)$")
    weekday: int = PField(default=6, ge=0, le=6)
    day_of_month: int = PField(default=1, ge=1, le=28)
    hour: int = PField(default=7, ge=0, le=23)
    recipients: list[EmailStr] = PField(min_length=1, max_length=20)
    prices: dict[str, float] = PField(default_factory=dict)
    enabled: bool = True

    @field_validator("prices")
    @classmethod
    def _prices_ok(cls, v: dict[str, float]) -> dict[str, float]:
        return {k.strip().lower(): float(x) for k, x in v.items() if k.strip() and x and x > 0}


def _schedule_out(s: ReportSchedule) -> dict:
    return {
        "id": str(s.id),
        "name": s.name,
        "kind": s.kind,
        "field_ids": [str(x) for x in s.field_ids or []],
        "season_id": str(s.season_id) if s.season_id else None,
        "format": s.format,
        "lang": s.lang,
        "frequency": s.frequency,
        "weekday": s.weekday,
        "day_of_month": s.day_of_month,
        "hour": s.hour,
        "recipients": s.recipients,
        "prices": s.prices,
        "enabled": s.enabled,
        "next_run_at": s.next_run_at.isoformat() if s.next_run_at else None,
        "last_sent_at": s.last_sent_at.isoformat() if s.last_sent_at else None,
        "last_status": s.last_status,
        "last_error": s.last_error,
    }


def _apply(ctx: OrgContext, s: ReportSchedule, body: ScheduleIn) -> None:
    from app.services.report_delivery import reschedule

    if body.field_ids:
        n = ctx.db.scalar(select(func.count(Field.id)).where(Field.org_id == ctx.org.id, Field.id.in_(body.field_ids)))
        if n != len(set(body.field_ids)):
            raise NotFound("Field")
    if body.season_id:
        get_owned(ctx.db, Season, body.season_id, ctx.org.id, "Season")
    for k, v in body.model_dump().items():
        setattr(s, k, [str(x) for x in v] if k == "field_ids" else [str(x) for x in v] if k == "recipients" else v)
    reschedule(ctx.db, s)


@router.get("/reports/delivery")
def delivery_overview(ctx: OrgContext = Depends(require(Perm.fields_read))):
    from app.services import mailer
    from app.services.fleet.alerts import org_timezone
    from app.services.report_delivery import share_url

    now = datetime.now(UTC)
    shares = ctx.db.scalars(select(ReportShare).where(ReportShare.org_id == ctx.org.id, ReportShare.revoked_at.is_(None), ReportShare.expires_at > now).order_by(ReportShare.created_at.desc()).limit(50))
    return {
        "email_configured": mailer.configured(ctx.db),
        "timezone": str(org_timezone(ctx.db, ctx.org.id)),
        "schedules": [_schedule_out(s) for s in ctx.db.scalars(select(ReportSchedule).where(ReportSchedule.org_id == ctx.org.id).order_by(ReportSchedule.created_at))],
        "shares": [
            {
                "id": str(s.id),
                "title": s.title,
                "kind": s.kind,
                "url": share_url(s.token),
                "format": s.params.get("format"),
                "lang": s.params.get("lang"),
                "expires_at": s.expires_at.isoformat(),
                "opens": s.opens,
                "last_opened_at": s.last_opened_at.isoformat() if s.last_opened_at else None,
                "created_at": s.created_at.isoformat(),
            }
            for s in shares
        ],
    }


@router.post("/reports/schedules", status_code=201)
def create_schedule(body: ScheduleIn, ctx: OrgContext = Depends(require(Perm.reports_create))):
    s = ReportSchedule(org_id=ctx.org.id, created_by=ctx.user.id, name=body.name, kind=body.kind)
    _apply(ctx, s, body)
    ctx.db.add(s)
    ctx.db.commit()
    return _schedule_out(s)


@router.put("/reports/schedules/{schedule_id}")
def update_schedule(schedule_id: uuid.UUID, body: ScheduleIn, ctx: OrgContext = Depends(require(Perm.reports_create))):
    s = get_owned(ctx.db, ReportSchedule, schedule_id, ctx.org.id, "Schedule")
    _apply(ctx, s, body)
    ctx.db.commit()
    return _schedule_out(s)


@router.delete("/reports/schedules/{schedule_id}", status_code=204)
def delete_schedule(schedule_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.reports_create))):
    ctx.db.delete(get_owned(ctx.db, ReportSchedule, schedule_id, ctx.org.id, "Schedule"))
    ctx.db.commit()
    return Response(status_code=204)


@router.post("/reports/schedules/{schedule_id}/send")
def send_schedule_now(schedule_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.reports_create))):
    from app.services.report_delivery import send_schedule

    s = get_owned(ctx.db, ReportSchedule, schedule_id, ctx.org.id, "Schedule")
    r = send_schedule(ctx.db, s, user_id=ctx.user.id)
    return {**r, "schedule": _schedule_out(ctx.db.get(ReportSchedule, schedule_id))}


class ShareIn(BaseModel):
    kind: str = PField(pattern="^(season|field|weather|brief|month)$")
    field_id: uuid.UUID | None = None
    # weather reports: the period and the elements
    start: date | None = None
    end: date | None = None
    elements: list[str] = PField(default_factory=list, max_length=30)
    season_id: uuid.UUID | None = None
    format: str = PField(default="pdf", pattern="^(pdf|docx|xlsx)$")
    lang: str = PField(default="ar", pattern="^(en|ar)$")
    prices: dict[str, float] = PField(default_factory=dict)
    days: int = PField(default=14, ge=1, le=90)


@router.post("/reports/shares", status_code=201)
def create_share(body: ShareIn, ctx: OrgContext = Depends(require(Perm.reports_create))):
    """A link that opens a fresh report without signing in (for WhatsApp, e-mail…). Field links are charged once, when created."""
    from app.services import credits
    from app.services.report_delivery import new_token, share_url

    title = {"season": "Season report", "field": "Field report", "weather": "Weather report", "brief": "Weekly field brief", "month": "Farm month"}[body.kind]
    if body.kind == "weather":
        from app.services.weather_report import catalog

        if not (body.field_id and body.start and body.end):
            raise BadRequest("Choose a field and a period")
        if body.end < body.start:
            raise BadRequest("The period ends before it starts")
        if not catalog.pick(body.elements or None):
            raise BadRequest("Pick at least one weather element")
    if body.kind in ("field", "weather", "brief"):
        if not body.field_id:
            raise BadRequest("Choose a field")
        f = get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
        title = f"{title} · {f.name}"
        credits.charge(ctx.db, ctx.org.id, "report_pdf", user_id=ctx.user.id, reference=f"share:{f.id}", platform=ctx.platform)
    if body.season_id:
        title += f" · {get_owned(ctx.db, Season, body.season_id, ctx.org.id, 'Season').name}"
    params = {
        "format": body.format,
        "lang": body.lang,
        "season_id": str(body.season_id) if body.season_id else None,
        "field_id": str(body.field_id) if body.field_id else None,
        "prices": {k.strip().lower(): v for k, v in body.prices.items() if v and v > 0},
    }
    if body.kind == "weather":
        params |= {"start": body.start.isoformat(), "end": body.end.isoformat(), "elements": catalog.pick(body.elements or None)}
    sh = ReportShare(org_id=ctx.org.id, created_by=ctx.user.id, token=new_token(), kind=body.kind, params=params, title=title, expires_at=datetime.now(UTC) + timedelta(days=body.days))
    ctx.db.add(sh)
    ctx.db.commit()
    return {"id": str(sh.id), "url": share_url(sh.token), "title": title, "expires_at": sh.expires_at.isoformat()}


@router.delete("/reports/shares/{share_id}", status_code=204)
def revoke_share(share_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.reports_create))):
    sh = get_owned(ctx.db, ReportShare, share_id, ctx.org.id, "Share link")
    sh.revoked_at = datetime.now(UTC)
    ctx.db.commit()
    return Response(status_code=204)


@router.get("/public/reports/{token}", include_in_schema=False)
def open_shared_report(token: str = PathParam(min_length=16, max_length=64), db: Session = Depends(get_db)):
    """Opened from WhatsApp / e-mail without an account. PDFs open in the browser; Word and Excel download."""
    from app.services.report_delivery import open_share

    r = open_share(db, token)
    if r is None:
        return HTMLResponse(_EXPIRED, status_code=404, headers={"X-Robots-Tag": "noindex", "Cache-Control": "no-store"})
    sh, f = r
    disp = "inline" if f["mime"] == "application/pdf" else "attachment"
    return Response(f["data"], media_type=f["mime"], headers={"Content-Disposition": f'{disp}; filename="{f["name"]}"', "Cache-Control": "no-store", "X-Robots-Tag": "noindex"})


_EXPIRED = """<!doctype html><html lang="ar"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>AgroSyntra</title><body style="font-family:system-ui,Tahoma,sans-serif;background:#F2F4F7;margin:0;display:grid;place-items:center;min-height:100vh">
<div style="background:#fff;padding:28px 32px;border-radius:14px;max-width:420px;text-align:center;border-top:6px solid #1B4329">
<h2 style="margin:0 0 8px;color:#1B4329">AgroSyntra</h2>
<p dir="rtl" style="margin:0 0 6px">انتهت صلاحية رابط التقرير أو أُلغي. اطلب رابطاً جديداً من مرسله.</p>
<p style="margin:0;color:#667085">This report link has expired or was revoked. Ask the sender for a new one.</p></div></body></html>"""

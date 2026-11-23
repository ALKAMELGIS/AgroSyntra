"""Report delivery: e-mail the season / field reports on a schedule, and open them from share links without signing in.

Every send and every link open builds the report fresh, so the owner always reads today's numbers.
"""

from __future__ import annotations

import html
import logging
import secrets
import types
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Field, Organization, ReportSchedule, ReportShare
from app.services import credits, locks, mailer
from app.services.season_report import texts as stx

log = logging.getLogger("agrosyntra.reports")
MEDIA = {"pdf": "application/pdf", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
STATUS_COLORS = {"good": (stx.GREEN, stx.GREEN_BG), "watch": (stx.AMBER, stx.AMBER_BG), "alert": (stx.RED, stx.RED_BG), "nodata": (stx.MUTED, stx.GREY_BG)}

T = {
    "season_subject": {"en": "Season report — {org}", "ar": "تقرير الموسم — {org}"},
    "field_subject": {"en": "Field report — {names}", "ar": "تقرير الحقول — {names}"},
    "brief_subject": {"en": "This week on your fields — {names}", "ar": "هذا الأسبوع في حقولك — {names}"},
    "what_brief": {"en": "weekly field brief", "ar": "الموجز الأسبوعي للحقول"},
    "what_month": {"en": "farm month", "ar": "تقرير شهر المزرعة"},
    "what_manager": {"en": "manager's week", "ar": "أسبوع المدير"},
    "manager_subject": {"en": "The manager's week — {org}", "ar": "أسبوع المدير — {org}"},
    "month_subject": {"en": "Your farm this month — {org}", "ar": "مزرعتك هذا الشهر — {org}"},
    "hello": {"en": "Here is your {what}, made from today's data.", "ar": "إليك {what}، مُعدّاً من بيانات اليوم."},
    "what_season": {"en": "season report", "ar": "تقرير الموسم"},
    "what_field": {"en": "field report", "ar": "تقرير الحقول"},
    "attached": {"en": "The full report is attached ({fmt}).", "ar": "التقرير الكامل مرفق ({fmt})."},
    "open": {"en": "Open AgroSyntra", "ar": "افتح AgroSyntra"},
    "why": {
        "en": "You receive this from the “{name}” schedule of {org}. It can be changed in Settings → Report delivery.",
        "ar": "تصلك هذه الرسالة من جدول «{name}» لدى {org}. يمكن تعديله من الإعدادات ← تسليم التقارير.",
    },
    "todo": {"en": "Next season: what to do", "ar": "الموسم القادم: ماذا نفعل"},
    "fields": {"en": "Fields", "ar": "الحقول"},
}


def tr(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def _ctx(db: Session, org: Organization):
    return types.SimpleNamespace(db=db, org=org, user=None, platform="delivery")


# ------------------------------------------------------------------ building reports
def build(db: Session, org: Organization, kind: str, params: dict, *, charge: bool, user_id=None, platform: str = "delivery") -> list[dict]:
    """→ [{name, data, mime, summary}] — one file for the season report, one per field for field reports."""
    fmt, lang = params.get("format") or "pdf", params.get("lang") or "en"
    season_id = uuid.UUID(params["season_id"]) if params.get("season_id") else None
    ctx = _ctx(db, org)
    out = []
    if kind == "season":
        from app.services.season_report import data, docx, pdf, xlsx
        from app.services.season_report.view import build as view

        d = data.collect(ctx, season_id, {k: float(v) for k, v in (params.get("prices") or {}).items()})
        body = {"pdf": pdf.render, "docx": docx.render, "xlsx": xlsx.render}[fmt](d, lang)
        v = view(d, lang)
        out.append({"name": f"season-report.{fmt}", "data": body, "mime": MEDIA[fmt], "summary": {"kpis": v["kpis"], "actions": v["actions"][:3], "results": v["results"], "title": v["title"]}})
        return out
    if kind == "weather":
        from datetime import date as _date

        from app.services.weather_report import data as wdata
        from app.services.weather_report import docx as wdocx
        from app.services.weather_report import pdf as wpdf
        from app.services.weather_report import xlsx as wxlsx
        from app.services.weather_report.view import build as wview

        f = db.get(Field, uuid.UUID(params["field_id"]))
        if f is None or f.org_id != org.id:
            return out
        d = wdata.collect(ctx, f.id, _date.fromisoformat(params["start"]), _date.fromisoformat(params["end"]), params.get("elements") or [])
        body = {"pdf": wpdf.render, "docx": wdocx.render, "xlsx": wxlsx.render}[fmt](d, lang)
        v = wview(d, lang)
        safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in f.name).strip("-") or "field"
        out.append({"name": f"weather-report-{safe}.{fmt}", "data": body, "mime": MEDIA[fmt], "summary": {"field": f.name, "lead": v["lead"], "title": v["title"]}})
        return out
    if kind == "month":
        from app.services.farm_month import data as mdata
        from app.services.farm_month import pdf as mpdf
        from app.services.farm_month import xlsx as mxlsx
        from app.services.farm_month.view import build as mview

        mfmt = fmt if fmt in ("pdf", "xlsx") else "pdf"
        d = mdata.collect(ctx, params.get("month"))
        v = mview(d, lang)
        body = {"pdf": mpdf.render, "xlsx": mxlsx.render}[mfmt](d, lang)
        out.append({"name": f"farm-month-{d['month']['first'][:7]}.{mfmt}", "data": body, "mime": MEDIA[mfmt],
                    "summary": {"title": v["title"], "lead": v["lead"], "kpis": v["kpis"], "rows": [{"field": x["name"], "status": x["status"], "why": x["why"]} for x in v["rows"][:5]]}})
        return out
    if kind == "manager":
        from app.services import manager_week as mw

        mfmt = fmt if fmt in ("pdf", "xlsx") else "pdf"
        d = mw.collect(db, org.id, lang)
        body = (mw.pdf if mfmt == "pdf" else mw.xlsx)(d, lang)
        lead = (d["first"][0] if d["first"] else "")
        out.append({"name": f"manager-week-{d['end']}.{mfmt}", "data": body, "mime": MEDIA[mfmt], "summary": {"title": mw.t("title", lang), "lead": lead, "kpis": [], "rows": []}})
        return out
    if kind == "brief":
        from app.services.weekly_brief import data as bdata
        from app.services.weekly_brief import pdf as bpdf
        from app.services.weekly_brief import xlsx as bxlsx
        from app.services.weekly_brief.view import build as bview

        bfmt = fmt if fmt in ("pdf", "xlsx") else "pdf"
        ids = params.get("field_ids") or ([params["field_id"]] if params.get("field_id") else [])
        q = select(Field).where(Field.org_id == org.id, Field.status == "active")
        if ids:
            q = q.where(Field.id.in_([uuid.UUID(str(i)) for i in ids]))
        for f in db.scalars(q.order_by(Field.name)):

            def make_b(f=f):
                d = bdata.collect(ctx, f.id)
                return d, {"pdf": bpdf.render, "xlsx": bxlsx.render}[bfmt](d, lang)

            if charge:
                with credits.metered(db, org.id, "report_pdf", user_id=user_id, reference=f"brief:{f.id}", platform=platform):
                    d, body = make_b()
            else:
                d, body = make_b()
            v = bview(d, lang)
            safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in f.name).strip("-") or "field"
            out.append({"name": f"weekly-brief-{safe}.{bfmt}", "data": body, "mime": MEDIA[bfmt],
                        "summary": {"field": f.name, "status": v["status"], "status_label": v["headline"], "lead": "; ".join(x["text"] for x in v["tasks"][:3]), "title": v["title"]}})
        return out
    from app.services.field_report import data as fdata
    from app.services.field_report import docx as fdocx
    from app.services.field_report import pdf as fpdf
    from app.services.field_report import xlsx as fxlsx
    from app.services.field_report.view import build as fview

    ids = params.get("field_ids") or ([params["field_id"]] if params.get("field_id") else [])
    q = select(Field).where(Field.org_id == org.id, Field.status == "active")
    if ids:
        q = q.where(Field.id.in_([uuid.UUID(str(i)) for i in ids]))
    for f in db.scalars(q.order_by(Field.name)):

        def make(f=f):
            d = fdata.collect(ctx, f.id, season_id)
            return d, {"pdf": fpdf.render, "docx": fdocx.render, "xlsx": fxlsx.render}[fmt](d, lang)

        if charge:
            with credits.metered(db, org.id, "report_pdf", user_id=user_id, reference=f"field:{f.id}", platform=platform):
                d, body = make()
        else:
            d, body = make()
        v = fview(d, lang)
        safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in f.name).strip("-") or "field"
        out.append(
            {
                "name": f"field-report-{safe}.{fmt}",
                "data": body,
                "mime": MEDIA[fmt],
                "summary": {"field": f.name, "status": v["status"], "status_label": v["status_label"], "lead": v["lead"], "title": v["title"]},
            }
        )
    return out


# ------------------------------------------------------------------ e-mail
def email_html(kind: str, files: list[dict], lang: str, org: str, schedule_name: str, fmt: str) -> tuple[str, str, str]:
    """→ (subject, html, plain text). Table-based layout with inline styles so it reads the same in Gmail, Outlook and phones."""
    rtl = lang == "ar"
    al = "right" if rtl else "left"
    e = html.escape
    web = get_settings().public_web_url.rstrip("/")
    rows, plain = [], []
    if kind == "manager":
        s = files[0]["summary"]
        subject = tr("manager_subject", lang, org=org)
        if s.get("lead"):
            rows.append(f'<p style="margin:0 0 10px;font-size:15px;font-weight:700">{e(s["lead"])}</p>')
            plain.append(s["lead"])
    elif kind == "month":
        s = files[0]["summary"]
        subject = tr("month_subject", lang, org=org)
        trs = []
        for x in s["rows"]:
            col, _bg = STATUS_COLORS.get(x["status"], STATUS_COLORS["nodata"])
            trs.append(
                f'<tr><td style="padding:9px 8px;border-bottom:1px solid {stx.LINE};width:10px"><span style="display:inline-block;width:9px;height:9px;border-radius:5px;background:{col}"></span></td>'
                f'<td style="padding:9px 8px;border-bottom:1px solid {stx.LINE};font-weight:700;white-space:nowrap">{e(x["field"])}</td>'
                f'<td style="padding:9px 8px;border-bottom:1px solid {stx.LINE};font-size:14px">{e(x["why"])}</td></tr>'
            )
            plain.append(f"{x['field']}: {x['why']}")
        rows.append(f'<p style="margin:0 0 10px;font-size:15px;font-weight:700">{e(s["lead"])}</p>'
                    f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="text-align:{al}">{"".join(trs)}</table>')
        plain.insert(0, s["lead"])
    elif kind == "season":
        s = files[0]["summary"]
        subject = tr("season_subject", lang, org=org)
        cells = "".join(
            f'<td style="padding:10px 12px;background:{"#ECFDF3" if k.get("tone") == "good" else "#F6F7F5"};border:4px solid #fff;vertical-align:top;width:25%">'
            f'<div style="font-size:12px;color:{stx.MUTED}">{e(k["label"])}</div>'
            f'<div style="font-size:20px;font-weight:700;color:{stx.GREEN if k.get("tone") == "good" else stx.INK};direction:ltr;unicode-bidi:isolate;text-align:{al}">{e(k["value"])}</div>'
            f'<div style="font-size:11px;color:{stx.MUTED}">{e(k["sub"] or "")}</div></td>'
            for k in s["kpis"]
        )
        rows.append(f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>{cells}</tr></table>')
        plain += [f"{k['label']}: {k['value']}" for k in s["kpis"]]
        if s["actions"]:
            items = "".join(
                f'<tr><td style="width:26px;vertical-align:top;padding:6px 0"><span style="display:inline-block;width:20px;height:20px;border-radius:10px;'
                f'background:{stx.GREEN};color:#fff;font-size:12px;font-weight:700;text-align:center;line-height:20px">{i}</span></td>'
                f'<td style="padding:6px 8px;font-size:14px;color:{stx.INK}">{e(a)}</td></tr>'
                for i, a in enumerate(s["actions"], 1)
            )
            rows.append(
                f'<div style="margin-top:14px;padding:12px 14px;background:{stx.GREEN_BG};border-{"right" if rtl else "left"}:4px solid {stx.GREEN}">'
                f'<div style="font-size:15px;font-weight:700;margin-bottom:4px">{e(tr("todo", lang))}</div>'
                f'<table role="presentation" cellspacing="0" cellpadding="0">{items}</table></div>'
            )
            plain += ["", tr("todo", lang)] + [f"{i}. {a}" for i, a in enumerate(s["actions"], 1)]
    else:
        names = ("، " if rtl else ", ").join(f["summary"]["field"] for f in files[:3]) + (" …" if len(files) > 3 else "")
        subject = tr("brief_subject" if kind == "brief" else "field_subject", lang, names=names)
        trs = []
        for f in files:
            s = f["summary"]
            col, bg = STATUS_COLORS.get(s["status"], STATUS_COLORS["nodata"])
            trs.append(
                f'<tr><td style="padding:10px 8px;border-bottom:1px solid {stx.LINE};font-weight:700;white-space:nowrap;vertical-align:top">{e(s["field"])}</td>'
                f'<td style="padding:10px 8px;border-bottom:1px solid {stx.LINE};vertical-align:top"><span style="display:inline-block;padding:2px 10px;'
                f'border-radius:10px;background:{bg};color:{col};font-size:12px;font-weight:700;white-space:nowrap">{e(s["status_label"])}</span></td>'
                f'<td style="padding:10px 8px;border-bottom:1px solid {stx.LINE};font-size:14px;color:{stx.INK}">{e(s["lead"])}</td></tr>'
            )
            plain.append(f"{s['field']} — {s['status_label']}: {s['lead']}")
        rows.append(f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="text-align:{al}">{"".join(trs)}</table>')
    what = tr({"season": "what_season", "brief": "what_brief", "month": "what_month", "manager": "what_manager"}.get(kind, "what_field"), lang)
    body = f"""<!doctype html><html lang="{lang}" dir="{"rtl" if rtl else "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#F2F4F7;font-family:'IBM Plex Sans Arabic',Segoe UI,Tahoma,Arial,sans-serif;color:{stx.INK}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background:#fff;text-align:{al}">
<tr><td style="background:{stx.BRAND};padding:20px 24px;color:#fff"><div style="font-size:13px;opacity:.8">AgroSyntra · {e(org)}</div>
<div style="font-size:22px;font-weight:700;margin-top:2px">{e(files[0]["summary"]["title"])}</div></td></tr>
<tr><td style="padding:20px 24px"><p style="margin:0 0 14px;font-size:15px">{e(tr("hello", lang, what=what))}</p>{"".join(rows)}
<p style="margin:16px 0 0;font-size:13px;color:{stx.MUTED}">{e(tr("attached", lang, fmt=fmt.upper()))}</p>
<p style="margin:16px 0 0"><a href="{e(web)}" style="display:inline-block;background:{stx.GREEN};color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px">
{e(tr("open", lang))}</a></p>
</td></tr><tr><td style="padding:14px 24px;border-top:1px solid {stx.LINE};font-size:11px;color:{stx.MUTED}">{e(tr("why", lang, name=schedule_name, org=org))}</td></tr>
</table></td></tr></table></body></html>"""
    txt = "\n".join([tr("hello", lang, what=what), "", *plain, "", tr("attached", lang, fmt=fmt.upper()), web, "", tr("why", lang, name=schedule_name, org=org)])
    return subject, body, txt


def params_of(s: ReportSchedule) -> dict:
    return {"format": s.format, "lang": s.lang, "season_id": str(s.season_id) if s.season_id else None, "field_ids": [str(x) for x in s.field_ids or []], "prices": s.prices or {}}


def send_schedule(db: Session, s: ReportSchedule, *, user_id=None) -> dict:
    """Build and e-mail one schedule now; records the outcome on the schedule."""
    org = db.get(Organization, s.org_id)
    try:
        if not s.recipients:
            raise ValueError("No recipients")
        if not mailer.configured(db):
            raise mailer.MailNotConfigured("No e-mail server is set up — an administrator can add one in Admin → E-mail.")
        files = build(db, org, s.kind, params_of(s), charge=s.kind in ("field", "brief"), user_id=user_id)
        if not files:
            raise ValueError("No fields to report on")
        subject, body, txt = email_html(s.kind, files, s.lang, org.name, s.name, s.format)
        mailer.send(db, list(s.recipients), subject, txt, body, [(f["name"], f["data"], f["mime"]) for f in files])
        s.last_status, s.last_error, s.last_sent_at = "sent", None, datetime.now(UTC)
    except Exception as e:  # noqa: BLE001 - the outcome is stored on the schedule and shown in Settings
        db.rollback()
        s = db.get(ReportSchedule, s.id)
        s.last_status, s.last_error = "failed", str(e)[:500] or e.__class__.__name__
        log.warning("report schedule %s failed: %s", s.id, e)
    db.commit()
    return {"status": s.last_status, "error": s.last_error, "sent_at": s.last_sent_at.isoformat() if s.last_sent_at else None}


# ------------------------------------------------------------------ scheduling
def next_run(s: ReportSchedule, tz, after: datetime | None = None) -> datetime:
    """Next send time (UTC) after `after`, at `hour` local time on the chosen weekday / day of the month."""
    now = (after or datetime.now(UTC)).astimezone(tz)
    cand = now.replace(hour=s.hour, minute=0, second=0, microsecond=0)
    if s.frequency == "monthly":
        day = max(1, min(28, s.day_of_month))
        cand = cand.replace(day=day)
        if cand <= now:
            y, m = (cand.year + 1, 1) if cand.month == 12 else (cand.year, cand.month + 1)
            cand = cand.replace(year=y, month=m)
    else:
        cand += timedelta(days=(s.weekday - cand.weekday()) % 7)
        if cand <= now:
            cand += timedelta(days=7)
    return cand.astimezone(UTC)


def reschedule(db: Session, s: ReportSchedule) -> None:
    from app.services.fleet.alerts import org_timezone

    s.next_run_at = next_run(s, org_timezone(db, s.org_id)) if s.enabled else None


def run_due(db: Session) -> dict:
    """Send every enabled schedule whose time has come (one server at a time)."""
    lock = locks.acquire(db, 727305)
    if lock is None:
        return {"skipped": "locked"}
    sent = failed = 0
    try:
        now = datetime.now(UTC)
        for s in list(db.scalars(select(ReportSchedule).where(ReportSchedule.enabled.is_(True), ReportSchedule.next_run_at <= now))):
            r = send_schedule(db, s)
            s = db.get(ReportSchedule, s.id)
            reschedule(db, s)
            db.commit()
            sent += r["status"] == "sent"
            failed += r["status"] == "failed"
    finally:
        db.commit()
        locks.release(lock)
    return {"sent": sent, "failed": failed}


# ------------------------------------------------------------------ share links
def new_token() -> str:
    return secrets.token_urlsafe(24)


def share_url(token: str) -> str:
    return f"{get_settings().public_web_url.rstrip('/')}/api/v1/public/reports/{token}"


def open_share(db: Session, token: str) -> tuple[ReportShare, dict] | None:
    sh = db.scalar(select(ReportShare).where(ReportShare.token == token))
    now = datetime.now(UTC)
    if sh is None or sh.revoked_at is not None or sh.expires_at <= now:
        return None
    org = db.get(Organization, sh.org_id)
    files = build(db, org, sh.kind, sh.params, charge=False)
    if not files:
        return None
    sh.opens += 1
    sh.last_opened_at = now
    db.commit()
    return sh, files[0]

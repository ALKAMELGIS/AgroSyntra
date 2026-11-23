"""The manager's week, one page: what was done against what was planned, what is late, water given against the crops'
need, the week's alerts and the first things to decide; Excel with the same tables."""

from __future__ import annotations

import io
import re
from datetime import date, timedelta

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from reportlab.lib.units import mm
from reportlab.platypus import Spacer
from sqlalchemy import select

from app.models import Alert, Field, Operation, Organization
from app.services import agent_tables
from app.services.season_report import texts as stx

T = {
    "title": {"en": "The manager's week", "ar": "أسبوع المدير"},
    "sub": {"en": "{a} – {b} · {n} fields", "ar": "{a} – {b} · {n} حقول"},
    "run": {"en": "The manager's week · {org}", "ar": "أسبوع المدير · {org}"},
    "footer": {"en": "AgroSyntra · {org} · prepared {d}", "ar": "AgroSyntra · {org} · أُعدّ في {d}"},
    "k_done": {"en": "Jobs done", "ar": "أعمال تمّت"},
    "k_done_sub": {"en": "of {p} planned this week", "ar": "من {p} مخططة هذا الأسبوع"},
    "k_late": {"en": "Overdue", "ar": "متأخرة"},
    "k_late_sub": {"en": "jobs past their date", "ar": "أعمال تجاوزت موعدها"},
    "k_water": {"en": "Water vs need", "ar": "الماء مقابل الحاجة"},
    "k_water_sub": {"en": "last 30 days, irrigated fields", "ar": "آخر 30 يوماً، الحقول المروية"},
    "k_alerts": {"en": "Alerts", "ar": "تنبيهات"},
    "k_alerts_sub": {"en": "this week", "ar": "هذا الأسبوع"},
    "v_good": {"en": "On track: {d} of {p} planned jobs done, nothing overdue", "ar": "على المسار: تمّ {d} من {p} أعمال مخططة، ولا شيء متأخر"},
    "v_late": {"en": "{n} jobs overdue — {first}", "ar": "{n} أعمال متأخرة — {first}"},
    "v_none": {"en": "No jobs planned or done this week", "ar": "لا أعمال مخططة أو منفّذة هذا الأسبوع"},
    "why": {"en": "Planned work and records come from Operations; water from the FAO-56 water balance.", "ar": "الأعمال المخططة والسجلات من صفحة العمليات؛ والماء من ميزان المياه FAO-56."},
    "h_first": {"en": "First to decide", "ar": "أول ما يُقرَّر"},
    "h_late": {"en": "Overdue jobs", "ar": "الأعمال المتأخرة"},
    "h_work": {"en": "Work by field", "ar": "الأعمال حسب الحقل"},
    "h_water": {"en": "Water by field, last 30 days", "ar": "الماء حسب الحقل، آخر 30 يوماً"},
    "h_alerts": {"en": "The week's alerts", "ar": "تنبيهات الأسبوع"},
    "c_field": {"en": "Field", "ar": "الحقل"},
    "c_job": {"en": "Job", "ar": "العمل"},
    "c_date": {"en": "Was due", "ar": "كان موعده"},
    "c_late": {"en": "Days late", "ar": "أيام التأخير"},
    "c_alert": {"en": "Alert", "ar": "التنبيه"},
    "c_when": {"en": "Date", "ar": "التاريخ"},
    "none": {"en": "Nothing to decide today.", "ar": "لا شيء يحتاج قراراً اليوم."},
}


def t(k: str, lang: str, **kw) -> str:
    s = T[k].get(lang) or T[k]["en"]
    return s.format(**kw) if kw else s


def collect(db, org_id, lang: str) -> dict:
    from app.services.agent_actions import priorities_text
    from app.services.agent_commands import KIND_AR

    today = date.today()
    start = today - timedelta(days=6)
    names = {f.id: f.name for f in db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active"))}
    planned = db.scalars(select(Operation).where(Operation.org_id == org_id, Operation.planned_date.between(start, today), Operation.status != "cancelled")).all()
    done = [o for o in planned if o.status == "done"]
    done_any = db.scalars(select(Operation).where(Operation.org_id == org_id, Operation.status == "done", Operation.completed_date.between(start, today))).all()
    late = db.scalars(select(Operation).where(Operation.org_id == org_id, Operation.status == "planned", Operation.planned_date < today).order_by(Operation.planned_date)).all()
    alerts = db.scalars(select(Alert).where(Alert.org_id == org_id, Alert.created_at >= today - timedelta(days=7)).order_by(Alert.created_at.desc())).all()
    work = agent_tables.table(db, org_id, "work", lang)
    water = agent_tables.table(db, org_id, "water", lang)
    need = sum(r["need"] or 0 for r in water["rows"])
    given = sum(r["given"] or 0 for r in water["rows"])
    org = db.get(Organization, org_id)
    kind = (lambda k: KIND_AR.get(k, k)) if lang == "ar" else (lambda k: k)
    return {
        "org": org.name if org else "",
        "start": start.isoformat(),
        "end": today.isoformat(),
        "fields": len(names),
        "planned": len(planned),
        "done": len(done),
        "done_any": len(done_any),
        "late": [{"field": names.get(o.field_id, "—"), "job": kind(o.kind), "date": o.planned_date.isoformat(), "days": (today - o.planned_date).days} for o in late if o.field_id in names],
        "alerts": [{"field": names.get(a.field_id, ""), "title": a.title, "date": a.created_at.date().isoformat(), "severity": a.severity} for a in alerts[:10]],
        "water_ratio": round(100 * given / need, 0) if need > 1 else None,
        "work": work,
        "water": water,
        "first": priorities_text(db, org_id, lang, n=3),
    }


def pdf(d: dict, lang: str = "en") -> bytes:
    from app.services.records.pdf import _verdict
    from app.services.season_report.pdf import CW, R, _register, _row_of_tiles, _section, _styles, _table, branded_doc

    _register()
    r = R(lang)
    st = _styles(r.rtl)
    dt = stx.date
    buf = io.BytesIO()
    doc = branded_doc(buf, r, t("title", lang), t("sub", lang, a=dt(d["start"], lang), b=dt(d["end"], lang), n=d["fields"]), t("run", lang, org=d["org"]), t("footer", lang, org=d["org"], d=dt(d["end"], lang)))
    if d["late"]:
        x = d["late"][0]
        status, head = "watch", t("v_late", lang, n=len(d["late"]), first=f"{x['job']} · {x['field']}")
    elif d["planned"] or d["done_any"]:
        status, head = "good", t("v_good", lang, d=d["done"], p=d["planned"])
    else:
        status, head = "nodata", t("v_none", lang)
    story = [r.P(d["org"], st["title"], CW), Spacer(1, 3 * mm), _verdict(r, st, head, t("why", lang), status), Spacer(1, 5 * mm)]
    tiles = [
        {"label": t("k_done", lang), "value": str(d["done_any"]), "sub": t("k_done_sub", lang, p=d["planned"]), "tone": None},
        {"label": t("k_late", lang), "value": str(len(d["late"])), "sub": t("k_late_sub", lang), "tone": "watch" if d["late"] else "good"},
        {"label": t("k_water", lang), "value": f"{stx.n(d['water_ratio'], 0)} %" if d["water_ratio"] is not None else "—", "sub": t("k_water_sub", lang), "tone": None},
        {"label": t("k_alerts", lang), "value": str(len(d["alerts"])), "sub": t("k_alerts_sub", lang), "tone": None},
    ]
    story.append(_row_of_tiles(r, st, tiles, CW, size=15))
    story += _section(r, st, t("h_first", lang))
    story += [r.P(f"{i}. {x}", st["body"], CW) for i, x in enumerate(d["first"], 1)] or [r.P(t("none", lang), st["small"], CW)]
    if d["late"]:
        story += _section(r, st, t("h_late", lang))
        rows = [[x["field"], x["job"], dt(x["date"], lang), str(x["days"])] for x in d["late"][:8]]
        story.append(_table(r, st, [t("c_field", lang), t("c_job", lang), t("c_date", lang), t("c_late", lang)], rows, [50 * mm, 50 * mm, 40 * mm, CW - 140 * mm], num={3}, bold=None))
    for key, tb in (("h_work", d["work"]), ("h_water", d["water"])):
        if tb["rows"]:
            story += _section(r, st, t(key, lang))
            cols = tb["columns"]
            w0 = 44 * mm
            rows = [[str(row[c["key"]]) if row[c["key"]] is not None else "—" for c in cols] for row in tb["rows"][:10]]
            story.append(_table(r, st, [c["label"] for c in cols], rows, [w0] + [(CW - w0) / (len(cols) - 1)] * (len(cols) - 1), num={i for i, c in enumerate(cols) if c["num"]}, bold=None))
    if d["alerts"]:
        story += _section(r, st, t("h_alerts", lang))
        rows = [[x["field"] or "—", x["title"][:70], dt(x["date"], lang)] for x in d["alerts"][:6]]
        story.append(_table(r, st, [t("c_field", lang), t("c_alert", lang), t("c_when", lang)], rows, [40 * mm, CW - 75 * mm, 35 * mm], num=set(), bold=None))
    doc.build(story)
    return buf.getvalue()


def xlsx(d: dict, lang: str = "en") -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for tb in (d["work"], d["water"]):
        ws = wb.create_sheet(re.sub(r"[\[\]:*?/\\]", " ", tb["title"])[:31])
        ws.sheet_view.rightToLeft = lang == "ar"
        ws.append([c["label"] for c in tb["columns"]])
        for c in ws[1]:
            c.font, c.fill = Font(bold=True, color="667085"), PatternFill("solid", fgColor="F2F4F7")
        for row in tb["rows"]:
            ws.append([row[c["key"]] for c in tb["columns"]])
        for i in range(len(tb["columns"])):
            ws.column_dimensions[chr(65 + i)].width = 18
    ws = wb.create_sheet(t("h_late", lang)[:31])
    ws.sheet_view.rightToLeft = lang == "ar"
    ws.append([t("c_field", lang), t("c_job", lang), t("c_date", lang), t("c_late", lang)])
    for x in d["late"]:
        ws.append([x["field"], x["job"], x["date"], x["days"]])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

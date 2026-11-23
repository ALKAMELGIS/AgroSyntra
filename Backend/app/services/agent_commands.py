"""What the Advisor can do besides answering: make a report (ready to download at once) and prepare a record or a planned
job for the user to confirm. Nothing is written without the user's tap on Confirm: a command is returned as the exact
API call the app makes when they confirm, under their own permissions.

Used by the AI agent (tools ``make_report`` and ``propose_command``) and by the built-in advisor, which recognises a
report request in plain words ("weekly report for Pivot 1", "تقرير الري لبيفوت 2")."""

from __future__ import annotations

import re
import uuid
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Field

# report → (needs a field, path, formats, English title, Arabic title, words that ask for it)
REPORTS: dict[str, dict] = {
    "brief": {
        "field": True,
        "path": "/fields/{id}/brief",
        "formats": ("pdf", "xlsx"),
        "en": "Weekly field brief",
        "ar": "الموجز الأسبوعي للحقل",
        "words": ("weekly", "brief", "this week", "أسبوع", "اسبوع", "موجز"),
    },
    "water": {
        "field": True,
        "path": "/fields/{id}/records/water",
        "formats": ("pdf", "xlsx"),
        "en": "Water use",
        "ar": "تقرير استهلاك الماء",
        "words": ("water", "irrigation report", "الري", "الماء", "مياه"),
    },
    "spray": {
        "field": True,
        "path": "/fields/{id}/records/spray",
        "formats": ("pdf", "xlsx"),
        "en": "Spray record",
        "ar": "سجل الرش",
        "words": ("spray", "pesticide", "رش", "مبيد"),
    },
    "cuts": {
        "field": True,
        "path": "/fields/{id}/records/cuts",
        "formats": ("pdf", "xlsx"),
        "en": "Cut planner",
        "ar": "مخطط الحشّ",
        "words": ("cut", "hay", "forage", "حش", "حشّ", "حشة", "دريس", "علف"),
    },
    "season_close": {
        "field": True,
        "path": "/fields/{id}/records/season",
        "formats": ("pdf", "xlsx"),
        "en": "Season close",
        "ar": "إغلاق الموسم",
        "words": ("season close", "close the season", "end of season", "how did", "إغلاق الموسم", "اغلاق الموسم", "نهاية الموسم"),
    },
    "field": {
        "field": True,
        "path": "/fields/{id}/report",
        "formats": ("pdf", "docx", "xlsx"),
        "en": "Field report",
        "ar": "تقرير الحقل",
        "words": ("field report", "تقرير الحقل", "تقرير حقل"),
    },
    "farm_month": {
        "field": False,
        "path": "/reports/farm-month",
        "formats": ("pdf", "xlsx"),
        "en": "Farm month",
        "ar": "تقرير المزرعة الشهري",
        "words": ("month", "monthly", "farm report", "شهر", "شهري", "المزرعة"),
    },
    "manager_week": {
        "field": False,
        "path": "/reports/manager-week",
        "formats": ("pdf", "xlsx"),
        "en": "The manager's week",
        "ar": "أسبوع المدير",
        "words": ("manager", "management", "summary for the week", "week summary", "المدير", "الادارة", "الإدارة", "ملخص الاسبوع", "ملخص الأسبوع"),
    },
    "season": {
        "field": False,
        "path": "/reports/season",
        "formats": ("pdf", "xlsx", "docx"),
        "en": "Season report",
        "ar": "تقرير الموسم",
        "words": ("season report", "تقرير الموسم"),
    },
}
FORMAT_LABEL = {"pdf": "PDF", "xlsx": "Excel", "docx": "Word"}

LOG_KINDS = {"irrigation": "irrigation", "spraying": "spraying", "fertilizing": "fertilizing", "cut": "cut", "harvest": "harvest"}
PLAN_KINDS = ("tillage", "planting", "fertilizing", "spraying", "irrigation", "harvest", "scouting", "other")
UNITS = {
    "irrigation": ("mm", "m3", "h"),
    "spraying": ("l/ha", "kg/ha", "ml/ha", "g/ha"),
    "fertilizing": ("kg/ha", "l/ha", "t/ha"),
    "cut": ("bales", "t", "t DM"),
    "harvest": ("t", "t/ha", "bales"),
}
KIND_AR = {
    "irrigation": "ري",
    "spraying": "رش",
    "fertilizing": "تسميد",
    "cut": "حشّة",
    "harvest": "حصاد",
    "tillage": "حراثة",
    "planting": "زراعة",
    "scouting": "كشف ميداني",
    "other": "عمل",
}
UNIT_AR = {"mm": "مم", "m3": "م³", "h": "ساعة", "bales": "بالة", "t": "طن", "t DM": "طن مادة جافة", "t/ha": "طن/هكتار", "kg/ha": "كغ/هكتار", "l/ha": "لتر/هكتار"}


def fields(db: Session, org_id: uuid.UUID) -> list[Field]:
    return list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active").order_by(Field.name)))


def _norm(s: str) -> str:
    s = s.lower()
    s = re.sub("[إأآا]", "ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    return re.sub(r"[\s_\-]+", " ", s).strip()


def find_field(db: Session, org_id: uuid.UUID, ref: str | None, focus_id: uuid.UUID | None = None) -> Field | None:
    """A field by its name (exact, then contained, Arabic letters folded; "بيفوت 2" finds "Pivot 2"), else the open one."""
    fs = fields(db, org_id)
    if ref:
        r = _norm(str(ref)).replace("بيفوت", "pivot").replace("بفوت", "pivot").replace("محور", "pivot")
        for f in fs:
            if _norm(f.name) == r:
                return f
        hits = [f for f in fs if _norm(f.name) in r or r in _norm(f.name)]
        if len(hits) == 1:
            return hits[0]
        if hits:
            return max(hits, key=lambda f: len(f.name))
    if focus_id:
        return next((f for f in fs if f.id == focus_id), None)
    return None


def report(db: Session, org_id: uuid.UUID, kind: str, field_ref: str | None, focus_id: uuid.UUID | None, lang: str, formats: list[str] | None = None) -> dict:
    """The report's download links (the app fetches them with the user's session). Errors are returned as data."""
    spec = REPORTS.get(kind)
    if spec is None:
        return {"error": f"Unknown report {kind}", "reports": list(REPORTS)}
    ar = lang == "ar"
    f = None
    if spec["field"]:
        f = find_field(db, org_id, field_ref, focus_id)
        if f is None:
            return {"error": "Which field?", "fields": [x.name for x in fields(db, org_id)]}
    path = spec["path"].format(id=f.id if f else "")
    fmts = [x for x in (formats or spec["formats"][:2]) if x in spec["formats"]] or list(spec["formats"][:2])
    files = []
    for fmt in fmts:
        q = f"format={fmt}&lang={lang}"
        if kind == "farm_month":
            q += f"&month={date.today().strftime('%Y-%m')}"
        name = re.sub(r"[^\w\-]+", "-", f"{spec['en']}-{f.name if f else 'farm'}").strip("-")
        files.append({"format": fmt, "label": FORMAT_LABEL[fmt], "url": f"/api/v1{path}?{q}", "name": f"{name}.{fmt}"})
    return {"report": kind, "title": spec["ar" if ar else "en"], "field": f.name if f else None, "field_id": str(f.id) if f else None, "files": files, "ready": True}


def command(db: Session, org_id: uuid.UUID, a: dict, focus_id: uuid.UUID | None, lang: str) -> dict:
    """A record (``log``: done work, with today's weather kept for a spray), a planned job (``plan``), a crop for a
    season (``set_crop``, with the rotation's verdict), a field note (``note``) or a report to e-mail (``send_report``),
    returned for the user to confirm. Nothing is saved here."""
    ar = lang == "ar"
    action = a.get("action")
    if action == "send_report":
        return send_report(db, org_id, a, focus_id, lang)
    f = find_field(db, org_id, a.get("field"), focus_id)
    if f is None:
        return {"error": "Which field?", "fields": [x.name for x in fields(db, org_id)]}
    try:
        day = date.fromisoformat(str(a.get("date"))[:10]) if a.get("date") else date.today()
    except ValueError:
        return {"error": "Date must be YYYY-MM-DD"}
    note = str(a.get("note") or "")[:500]
    if action == "log":
        kind = LOG_KINDS.get(str(a.get("kind")))
        if kind is None:
            return {"error": f"A record is one of {', '.join(LOG_KINDS)}"}
        if day > date.today():
            return {"error": "A record is work already done: use action 'plan' for a future date"}
        unit = a.get("unit") or UNITS[kind][0]
        if unit not in UNITS[kind]:
            return {"error": f"Unit for {kind}: {', '.join(UNITS[kind])}"}
        amount = a.get("amount")
        try:
            amount = None if amount in (None, "") else float(amount)
        except (TypeError, ValueError):
            return {"error": "Amount must be a number"}
        body = {"kind": kind, "date": day.isoformat(), "amount": amount, "unit": unit, "notes": note}
        if a.get("product"):
            body["product"] = str(a["product"])[:120]
        req = {"method": "POST", "path": f"/fields/{f.id}/log", "body": body}
        what = KIND_AR[kind] if ar else ("cut" if kind == "cut" else kind)
        amt = "" if amount is None else f" {amount:g} {UNIT_AR.get(unit, unit) if ar else unit}"
        prod = f" · {body['product']}" if body.get("product") else ""
        summary = f"تسجيل {what}{amt}{prod} — {f.name} · {day.isoformat()}" if ar else f"Record {what}{amt}{prod} — {f.name} · {day.isoformat()}"
    elif action == "plan":
        kind = str(a.get("kind"))
        if kind == "cut":
            kind = "harvest"
        if kind not in PLAN_KINDS:
            return {"error": f"A planned job is one of {', '.join(PLAN_KINDS)}"}
        if day < date.today() - timedelta(days=1):
            return {"error": "A planned job needs a date from today on; use action 'log' for work already done"}
        inputs = []
        if a.get("product") or a.get("amount") not in (None, ""):
            try:
                rate = None if a.get("amount") in (None, "") else float(a["amount"])
            except (TypeError, ValueError):
                return {"error": "Amount must be a number"}
            inputs = [{"product": str(a.get("product") or "")[:120], "rate": rate, "unit": str(a.get("unit") or "")[:12]}]
        body = {"field_id": str(f.id), "kind": kind, "status": "planned", "planned_date": day.isoformat(), "area_ha": round(f.area_ha, 2), "inputs": inputs, "notes": note}
        req = {"method": "POST", "path": "/operations", "body": body}
        what = KIND_AR.get(kind, kind) if ar else kind
        summary = f"جدولة {what} — {f.name} · {day.isoformat()}" if ar else f"Plan {what} — {f.name} · {day.isoformat()}"
    elif action == "set_crop":
        return _set_crop(db, org_id, f, a, ar)
    elif action == "note":
        text = str(a.get("note") or a.get("text") or "").strip()[:2000]
        if not text:
            return {"error": "A note needs its text"}
        cat = a.get("kind") if a.get("kind") in NOTE_CATEGORIES else "scouting"
        summary = (f"ملاحظة على {f.name}: {text[:120]}" if ar else f"Note on {f.name}: {text[:120]}")
        out = {"id": uuid.uuid4().hex[:12], "action": "note", "kind": cat, "field": f.name, "field_id": str(f.id), "date": day.isoformat(), "summary": summary}
        return {**out, "payload": {"text": text, "category": cat}, "needs_confirm": True}
    else:
        return {"error": "action is 'log' (work done), 'plan' (a job to do), 'set_crop', 'note' or 'send_report'"}
    return {"id": uuid.uuid4().hex[:12], "action": action, "kind": kind, "field": f.name, "field_id": str(f.id), "date": day.isoformat(), "summary": summary, "request": req, "needs_confirm": True}


NOTE_CATEGORIES = ("scouting", "pest", "disease", "weed", "irrigation", "nutrient", "other")


def _season_for(db: Session, org_id: uuid.UUID, ref: str | None):
    """The season named, else the one running today, else the next one."""
    from app.models import Season

    seasons = list(db.scalars(select(Season).where(Season.org_id == org_id).order_by(Season.start_date)))
    if ref:
        r = _norm(str(ref))
        hit = next((s for s in seasons if _norm(s.name) == r or r in _norm(s.name)), None)
        if hit:
            return hit
    today = date.today()
    return next((s for s in seasons if s.start_date <= today <= s.end_date), None) or next((s for s in seasons if s.start_date > today), None)


def _set_crop(db: Session, org_id: uuid.UUID, f: Field, a: dict, ar: bool) -> dict:
    """A crop for a field in a season, with the rotation's verdict on it (from the field's own crop history)."""
    from app.models import FieldSeason, Season
    from app.services import rotation as R

    crop = str(a.get("crop") or a.get("kind") or "").strip()[:80]
    if not crop:
        return {"error": "Which crop?"}
    s = _season_for(db, org_id, a.get("season"))
    if s is None:
        return {"error": "No season to put the crop in: create the season on the Crop rotation page first"}
    hist = []
    for fs, ss in db.execute(select(FieldSeason, Season).join(Season, Season.id == FieldSeason.season_id).where(FieldSeason.field_id == f.id, Season.start_date < s.start_date)):
        hist.append(R.Planting(str(ss.id), fs.sowing_date or ss.start_date, fs.crop))
    hist.sort(key=lambda p: p.start)
    hist.append(R.Planting(str(s.id), s.start_date, crop))
    notes = [n.as_dict() for n in R.check(hist, len(hist) - 1)]
    worst = next((lv for lv in ("risk", "caution", "good") if any(n["level"] == lv for n in notes)), None)
    verdict = "; ".join(n["message"] for n in notes)[:200]
    summary = (f"{crop} في {f.name} لموسم {s.name}" if ar else f"{crop} on {f.name} for season {s.name}") + (f" — {verdict}" if verdict else "")
    payload = {"season_id": str(s.id), "crop": crop}
    return {"id": uuid.uuid4().hex[:12], "action": "set_crop", "kind": crop, "field": f.name, "field_id": str(f.id), "date": s.start_date.isoformat(), "summary": summary[:290],
            "payload": payload, "rotation": worst, "notes": notes, "needs_confirm": True}


def send_report(db: Session, org_id: uuid.UUID, a: dict, focus_id: uuid.UUID | None, lang: str) -> dict:
    """E-mail a report to people of the organisation (by name or e-mail) or to an address given: prepared for the
    owner or an admin to confirm."""
    from app.models import Membership, User

    kind = str(a.get("report") or "")
    if kind not in SENDABLE:
        return {"error": f"Reports that can be sent: {', '.join(SENDABLE)}"}
    ar = lang == "ar"
    f = None
    if REPORTS[kind]["field"]:
        f = find_field(db, org_id, a.get("field"), focus_id)
        if f is None:
            return {"error": "Which field?", "fields": [x.name for x in fields(db, org_id)]}
    people = list(db.execute(select(User.email, User.full_name).join(Membership, Membership.user_id == User.id).where(Membership.org_id == org_id)))
    to, unknown = [], []
    for raw in a.get("to") or []:
        r = str(raw).strip()
        if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", r):
            to.append(r.lower())
            continue
        hit = [e for e, n in people if n and (_norm(r) in _norm(n) or _norm(n) in _norm(r))]
        (to.append(hit[0]) if len(hit) == 1 else unknown.append(r))
    if unknown:
        return {"error": "Unknown recipients: " + ", ".join(unknown), "people": [n or e for e, n in people]}
    if not to:
        return {"error": "Send to whom? Give a name of the team or an e-mail"}
    to = list(dict.fromkeys(to))[:10]
    title = REPORTS[kind]["ar" if ar else "en"]
    where = f" — {f.name}" if f else ""
    summary = (f"إرسال {title}{where} إلى {'، '.join(to)}" if ar else f"Send {title}{where} to {', '.join(to)}")
    payload = {"kind": SENDABLE[kind], "field_ids": [str(f.id)] if f else [], "recipients": to, "lang": lang, "format": "pdf"}
    return {"id": uuid.uuid4().hex[:12], "action": "send_report", "kind": kind, "field": f.name if f else None, "field_id": str(f.id) if f else None, "date": date.today().isoformat(),
            "summary": summary[:290], "payload": payload, "needs_confirm": True}


# report → the delivery kind that can e-mail it
SENDABLE = {"brief": "brief", "farm_month": "month", "season": "season", "field": "field", "manager_week": "manager"}


# ------------------------------------------------------------------ the built-in advisor: report requests in plain words

_ASK = ("report", "pdf", "excel", "تقرير", "تقارير", "اطلع", "أطلع", "استخرج", "صدّر", "صدر", "اعطني", "أعطني", "عطني", "ابي", "أبي", "اريد", "أريد")


def report_request(db: Session, org_id: uuid.UUID, question: str, focus_id: uuid.UUID | None, lang: str) -> dict | None:
    """"weekly report for Pivot 1" → the brief's files; None when the question does not ask for a report."""
    q = _norm(question)
    if not any(_norm(w) in q for w in _ASK):
        return None
    best, score = None, 0
    for kind, spec in REPORTS.items():
        s = max((len(w) for w in spec["words"] if _norm(w) in q), default=0)
        if s > score:
            best, score = kind, s
    if best is None:
        return None
    fmts = [x for x, words in (("pdf", ("pdf", "بي دي اف")), ("xlsx", ("excel", "xlsx", "اكسل", "إكسل")), ("docx", ("word", "docx", "وورد"))) if any(_norm(w) in q for w in words)]
    ref = None
    for f in fields(db, org_id):
        if _norm(f.name) in q.replace("بيفوت", "pivot").replace("بفوت", "pivot"):
            ref = f.name
            break
    return report(db, org_id, best, ref, focus_id, lang, fmts or None)


# ------------------------------------------------------------------ the built-in advisor: a record or a job in plain words

_LOG = ("سجل", "سجّل", "record", "log ", "we did", "irrigated", "sprayed", "رويت", "روينا", "رشيت", "رشينا", "حشينا", "حصدنا")
_PLAN = ("جدول", "جدوّل", "خطط", "schedule", "plan ", "remind", "ذكرني", "ذكّرني")
_KIND_WORDS = (
    ("irrigation", ("ري", "رويت", "روينا", "سقي", "irrigat", "water")),
    ("spraying", ("رش", "مبيد", "spray")),
    ("fertilizing", ("سماد", "تسميد", "fertili", "urea", "يوريا")),
    ("cut", ("حش", "حشة", "حشه", "cut")),
    ("harvest", ("حصاد", "حصدنا", "harvest")),
    ("scouting", ("كشف", "تفقد", "scout")),
    ("planting", ("زراع", "بذر", "plant", "sow")),
)
_UNIT_WORDS = (("mm", ("mm", "مم", "ملم")), ("m3", ("m3", "م3", "م³", "متر مكعب")), ("h", ("ساعة", "ساعات", "hour", "hrs", " h")), ("bales", ("بالة", "بالات", "bale")), ("t", ("طن", "ton", " t")))


def command_request(db: Session, org_id: uuid.UUID, question: str, focus_id: uuid.UUID | None, lang: str) -> dict | None:
    """"سجّل ري 25 مم لبيفوت 1" / "schedule a cut on Pivot 2 in 3 days" → a command to confirm; None when not asked."""
    q = " " + _norm(question) + " "
    plan = any(_norm(w) in q for w in _PLAN)
    log = any(_norm(w) in q for w in _LOG)
    if not (plan or log):
        return None
    kind = next((k for k, words in _KIND_WORDS if any(re.search(rf"(?<![\w])(?:ال|لل|بال|وال)?{re.escape(_norm(w))}", q) for w in words)), None)
    if kind is None:
        return None
    ref = None
    for f in fields(db, org_id):
        if _norm(f.name) in q.replace("بيفوت", "pivot").replace("بفوت", "pivot"):
            ref = f.name
            break
    day = date.today()
    m = re.search(r"(?:بعد|in)\s+(\d+)\s*(?:ايام|يوم|days?)", q)
    if "غدا" in q or "بكره" in q or "tomorrow" in q:
        day += timedelta(days=1)
    elif m:
        day += timedelta(days=int(m.group(1)))
    elif "امس" in q or "yesterday" in q:
        day -= timedelta(days=1)
    a: dict = {"action": "plan" if plan or day > date.today() else "log", "kind": kind, "field": ref, "date": day.isoformat()}
    # the amount: a number followed by a unit word (field numbers like "Pivot 2" are not amounts)
    for um in re.finditer(r"(\d+(?:[.,]\d+)?)\s*([^\d\s]+(?:\s[^\d\s]+)?)", q):
        unit = next((u for u, words in _UNIT_WORDS if any(um.group(2).startswith(_norm(w).strip()) for w in words)), None)
        if unit:
            a["amount"], a["unit"] = float(um.group(1).replace(",", ".")), unit
            break
    if a["action"] == "log" and a.get("unit") and a["unit"] not in UNITS.get(kind, ()):
        a.pop("unit"), a.pop("amount")
    if a["action"] == "plan" and kind == "cut":
        a["kind"] = "harvest"
    if a["action"] == "log" and kind not in LOG_KINDS:
        a["action"] = "plan"
    return command(db, org_id, a, focus_id, lang)

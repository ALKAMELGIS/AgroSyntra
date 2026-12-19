"""What the Advisor prepared, kept and carried out on the user's confirm; the farm's memory; and what it brings up on its
own each day.

- ``attach``: the commands of an answer are stored as ``AgentAction`` rows (status proposed); the card carries their ids.
- ``confirm`` / ``cancel``: the user's decision. Confirming checks the role's right for that kind of action (a worker
  records work and notes; planning, crops and irrigation plans need an agronomist; sending a report needs the owner or an
  admin), then does it here on the server and records the outcome: the log of who asked, who confirmed and what was saved.
- Memory: short facts the farm tells the Advisor ("a bale sells at 45 AED"), read with every question.
- ``today``: the morning priorities (overdue jobs, jobs due today, fields to irrigate, alerts to scout, forage due), each
  with an action ready to confirm; the same list opens the daily brief on WhatsApp / e-mail.
- ``irrigation_week``: next week's irrigation for every irrigated field, one planned job each, to confirm together.
"""

from __future__ import annotations

import re
import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import Perm, has_perm
from app.models import AgentAction, Alert, FarmFact, Field, FieldSeason, Note, Operation
from app.services import agent_commands as AC

# who may confirm what
NEEDS = {
    "log": Perm.operations_write,
    "done": Perm.operations_write,
    "postpone": Perm.operations_write,
    "note": Perm.notes_write,
    "plan": Perm.fields_write,
    "set_crop": Perm.fields_write,
    "send_report": Perm.org_manage,
}
PUBLIC = ("id", "action", "kind", "field", "field_id", "date", "summary", "rotation", "notes")


class ActionError(Exception):
    pass


# ------------------------------------------------------------------ storing what the Advisor prepared
def store(db: Session, org_id: uuid.UUID, user_id: uuid.UUID | None, cmd: dict, source: str = "chat", dedupe: str | None = None) -> AgentAction:
    payload = dict(cmd.get("payload") or {})
    if cmd.get("request"):
        payload["body"] = cmd["request"]["body"]
    if cmd.get("operation_id"):
        payload["operation_id"] = cmd["operation_id"]
    a = AgentAction(
        org_id=org_id,
        user_id=user_id,
        action=cmd["action"],
        kind=str(cmd.get("kind") or "")[:24],
        field_id=uuid.UUID(cmd["field_id"]) if cmd.get("field_id") else None,
        summary=str(cmd["summary"])[:300],
        payload=payload,
        source=source,
        dedupe=dedupe,
    )
    db.add(a)
    db.flush()
    return a


def card_item(a: AgentAction, cmd: dict | None = None, role=None) -> dict:
    out = {k: (cmd or {}).get(k) for k in PUBLIC if (cmd or {}).get(k) is not None}
    out.update(id=str(a.id), action=a.action, kind=a.kind, summary=(cmd or {}).get("summary") or a.summary, status=a.status)
    if a.field_id:
        out["field_id"] = str(a.field_id)
    if role is not None:
        out["allowed"] = has_perm(role, NEEDS[a.action])
    return out


def attach(db: Session, org_id: uuid.UUID, user_id: uuid.UUID | None, res: dict, role=None, question: str = "") -> dict:
    """Store the commands of an answer and put their ids (and whether this person may confirm them) on the card; store
    its recommendations (actions tied to a field) for the track record."""
    from app.services import recommendations

    card = res.get("card")
    if not card:
        return res
    if card.get("commands"):
        card["commands"] = [card_item(store(db, org_id, user_id, c), c, role) for c in card["commands"]]
    recommendations.record(db, org_id, user_id, card, question)
    db.commit()
    return res


# ------------------------------------------------------------------ carrying it out
def _field(db: Session, a: AgentAction) -> Field:
    f = db.get(Field, a.field_id) if a.field_id else None
    if f is None or f.org_id != a.org_id:
        raise ActionError("The field no longer exists")
    return f


def _ops(db: Session, a: AgentAction) -> list[Operation]:
    ids = a.payload.get("operation_ids") or ([a.payload["operation_id"]] if a.payload.get("operation_id") else [])
    ops = [op for op in (db.get(Operation, uuid.UUID(i)) for i in ids) if op is not None and op.org_id == a.org_id]
    if not ops:
        raise ActionError("The job no longer exists")
    return ops


def execute(ctx, a: AgentAction, extra: dict | None = None) -> dict:
    """Do it, as the confirming user. Returns what was saved."""
    from geoalchemy2.shape import from_shape
    from shapely.geometry import Point

    from app.schemas.common import OperationIn
    from app.services import geo
    from app.services.records import quicklog

    db, p, extra = ctx.db, a.payload, extra or {}
    if a.action == "log":
        op = quicklog.log(ctx, _field(db, a), p["body"])
        return {"operation_id": str(op.id)}
    if a.action == "plan":
        body = OperationIn(**{**p["body"], "assignee_id": None}).model_dump()
        op = Operation(org_id=a.org_id, **body)
        db.add(op)
        db.commit()
        return {"operation_id": str(op.id)}
    if a.action == "done":
        ops = _ops(db, a)
        for op in ops:
            op.status, op.completed_date = "done", date.today()
        db.commit()
        return {"operation_ids": [str(o.id) for o in ops]}
    if a.action == "postpone":
        ops = _ops(db, a)
        day = date.today() + timedelta(days=int(p.get("days") or 2))
        for op in ops:
            op.planned_date = day
        db.commit()
        return {"operation_ids": [str(o.id) for o in ops], "planned_date": day.isoformat()}
    if a.action == "set_crop":
        f = _field(db, a)
        fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.season_id == uuid.UUID(p["season_id"]))).first()
        if fs is None:
            fs = FieldSeason(org_id=a.org_id, field_id=f.id, season_id=uuid.UUID(p["season_id"]), crop=p["crop"])
            db.add(fs)
        fs.crop = p["crop"]
        db.commit()
        return {"field_season_id": str(fs.id)}
    if a.action == "note":
        f = _field(db, a)
        try:
            lat, lon = float(extra["lat"]), float(extra["lon"])
            pt = Point(lon, lat)
            if not geo.from_db(f.geom).buffer(0.01).contains(pt):  # GPS from elsewhere: pin it on the field instead
                raise ValueError
        except (KeyError, TypeError, ValueError):
            pt = geo.from_db(f.geom).representative_point()
        n = Note(org_id=a.org_id, field_id=f.id, author_id=ctx.user.id, geom=from_shape(pt, srid=4326), category=p.get("category") or "scouting", text=p["text"], observed_at=datetime.now(UTC))
        db.add(n)
        db.commit()
        return {"note_id": str(n.id), "gps": "lat" in extra}
    if a.action == "send_report":
        from app.models import Organization
        from app.services import mailer, report_delivery

        if not mailer.configured(db):
            raise ActionError("No e-mail server is set up — an administrator can add one in Admin → E-mail.")
        org = db.get(Organization, a.org_id)
        params = {"format": p.get("format") or "pdf", "lang": p.get("lang") or "en", "field_ids": p.get("field_ids") or [], "season_id": None, "prices": {}}
        files = report_delivery.build(db, org, p["kind"], params, charge=p["kind"] in ("field", "brief"), user_id=ctx.user.id)
        if not files:
            raise ActionError("Nothing to report on")
        subject, body, txt = report_delivery.email_html(p["kind"], files, params["lang"], org.name, "AgroSyntra Advisor", params["format"])
        mailer.send(db, list(p["recipients"]), subject, txt, body, [(f["name"], f["data"], f["mime"]) for f in files])
        return {"sent_to": p["recipients"]}
    raise ActionError(f"Unknown action {a.action}")


def decide(ctx, action_id: uuid.UUID, confirm: bool, extra: dict | None = None) -> AgentAction:
    a = ctx.db.get(AgentAction, action_id)
    if a is None or a.org_id != ctx.org.id:
        raise ActionError("not_found")
    if a.status != "proposed":
        return a
    if not confirm:
        a.status = "cancelled"
    else:
        ctx.require(NEEDS[a.action])
        try:
            a.result = execute(ctx, a, extra)
            a.status = "confirmed"
        except Exception as e:  # noqa: BLE001 - the failure is recorded on the action and shown to the user
            ctx.db.rollback()
            a = ctx.db.get(AgentAction, action_id)
            a.status, a.result = "failed", {"error": str(e)[:300] or e.__class__.__name__}
    a.decided_by, a.decided_at = ctx.user.id, datetime.now(UTC)
    ctx.db.commit()
    return a


# ------------------------------------------------------------------ the farm's memory
def _key(text: str) -> str:
    words = re.findall(r"[\w؀-ۿ]+", AC._norm(text))
    stop = {"the", "a", "an", "is", "are", "our", "we", "of", "at", "in", "on", "that", "ان", "أن", "في", "على", "من", "هو", "هي", "سعر"}
    # the subject, not the value: "a bale sells at 45" and "a bale sells at 50" are the same fact
    return " ".join([w for w in words if w not in stop and not re.search(r"\d", w)][:4])[:80] or AC._norm(text)[:80]


def remember(db: Session, org_id: uuid.UUID, user_id: uuid.UUID | None, text: str) -> FarmFact:
    """Keep a fact; a new fact on the same subject replaces the old one."""
    text = re.sub(r"\s+", " ", text).strip()[:500]
    key = _key(text)
    f = db.scalars(select(FarmFact).where(FarmFact.org_id == org_id, FarmFact.key == key)).first()
    if f is None:
        f = FarmFact(org_id=org_id, key=key, text=text, created_by=user_id)
        db.add(f)
    else:
        f.text, f.created_by = text, user_id
    db.commit()
    return f


def facts(db: Session, org_id: uuid.UUID) -> list[str]:
    return [f.text for f in db.scalars(select(FarmFact).where(FarmFact.org_id == org_id).order_by(FarmFact.updated_at.desc()).limit(40))]


_REMEMBER = re.compile(r"^\s*(?:تذكر|تذكّر|احفظ|اعرف|خليك فاكر|remember|note that|keep in mind)\s*(?:ان|أن|that|:)?\s*(.+)$", re.I | re.S)


def remember_request(question: str) -> str | None:
    """"تذكّر أن سعر بالة البرسيم 45 درهم" → the fact; None for anything else."""
    m = _REMEMBER.match(question.strip())
    return m.group(1).strip() if m and len(m.group(1).strip()) >= 4 else None


# ------------------------------------------------------------------ irrigation for the week
def irrigation_week(db: Session, org_id: uuid.UUID, lang: str, only: list[uuid.UUID] | None = None) -> list[dict]:
    """One planned irrigation per irrigated field that needs water this week: the date of the next irrigation and the
    week's gross depth, with the schedule (passes or daily depth) in the note."""
    from app.services import irrigation

    ar = lang == "ar"
    out = []
    for f in AC.fields(db, org_id):
        if only and f.id not in only:
            continue
        sys_ = (f.irrigation or "").lower()
        if not sys_ or sys_ in ("rainfed", "none"):
            continue
        try:
            p = irrigation.plan(db, f)
        except Exception:  # noqa: BLE001 - a field without weather is left out of the plan
            db.rollback()
            continue
        wk, sc = p["week"], p["schedule"]
        if not wk.get("gross_mm"):
            continue
        if sc.get("type") == "pivot":
            how = (f"{sc['passes']} مرات × {sc['gross_mm_per_pass']} مم" if ar else f"{sc['passes']} passes × {sc['gross_mm_per_pass']} mm") + (f" · {sc['speed_pct']:.0f}%" if sc.get("speed_pct") else "")
        else:
            how = f"{sc.get('gross_mm_per_day')} مم/يوم" if ar else f"{sc.get('gross_mm_per_day')} mm/day"
        day = max(date.today(), date.fromisoformat(p["next_irrigation"]))
        cmd = AC.command(db, org_id, {"action": "plan", "kind": "irrigation", "field": f.name, "date": day.isoformat(), "amount": wk["gross_mm"], "unit": "mm", "product": "Water",
                                      "note": f"{how} · {wk['volume_m3']:.0f} m³"}, None, lang)
        if cmd.get("needs_confirm"):
            cmd["summary"] = (f"ري {f.name}: {wk['gross_mm']} مم هذا الأسبوع ({how}) من {day.isoformat()}" if ar else f"Irrigate {f.name}: {wk['gross_mm']} mm this week ({how}) from {day.isoformat()}")
            cmd["water"] = {"gross_mm": wk["gross_mm"], "volume_m3": wk["volume_m3"], "status": p["status"]}
            out.append(cmd)
    return out


# ------------------------------------------------------------------ today: priorities with their actions
def _today_items(db: Session, org_id: uuid.UUID, lang: str) -> list[tuple[int, str, dict]]:
    """(weight, dedupe key, command or info) — the most urgent first."""
    ar = lang == "ar"
    today = date.today()
    names = {f.id: f.name for f in AC.fields(db, org_id)}
    items: list[tuple[int, str, dict]] = []
    ops = db.scalars(select(Operation).where(Operation.org_id == org_id, Operation.status == "planned", Operation.planned_date <= today).order_by(Operation.planned_date)).all()
    groups: dict = {}
    for op in ops:
        if op.field_id in names:
            groups.setdefault((op.field_id, op.kind, op.planned_date), []).append(op)
    for (fid, kind, day), same in list(groups.items())[:5]:
        what = AC.KIND_AR.get(kind, kind) if ar else kind
        late = (today - day).days
        n = f" (×{len(same)})" if len(same) > 1 else ""
        ids = [str(o.id) for o in same]
        base = {"field": names[fid], "field_id": str(fid), "operation_id": ids[0], "date": day.isoformat(), "kind": kind, "payload": {"operation_ids": ids}}
        if late:
            head = f"هل تمّ {what} في {names[fid]}{n}؟ متأخر {late} يوم" if ar else f"Was the {what} on {names[fid]}{n} done? {late} day{'s' if late > 1 else ''} late"
        else:
            head = f"{what} في {names[fid]}{n} اليوم" if ar else f"{what.capitalize()} on {names[fid]}{n} today"
        key = f"{fid}:{kind}:{day}:{today}"
        items.append((90 + min(late, 9), f"done:{key}", {**base, "action": "done", "summary": head}))
        later = {**base, "action": "postpone", "summary": ("أجّله يومين" if ar else "Postpone 2 days"), "payload": {"operation_ids": ids, "days": 2}, "secondary": True}
        items.append((89.99 + min(late, 9), f"postpone:{key}", later))
    since = datetime.now(UTC) - timedelta(days=7)
    for al in db.scalars(select(Alert).where(Alert.org_id == org_id, Alert.created_at >= since).order_by(Alert.created_at.desc())).all()[:12]:
        fid = al.field_id
        if fid not in names:
            continue
        if al.kind in ("vegetation_drop", "moisture_drop"):
            d = al.data or {}
            share = d.get("share_pct")
            head = (f"تراجع في {names[fid]} على {share}% من الحقل: افحصه غداً" if ar else f"{names[fid]} dropped on {share}% of the field: scout it tomorrow")
            cmd = AC.command(db, org_id, {"action": "plan", "kind": "scouting", "field": names[fid], "date": (today + timedelta(days=1)).isoformat(), "note": al.title}, None, lang)
            if cmd.get("needs_confirm"):
                cmd["summary"] = head
                cmd["sheet"] = f"/api/v1/alerts/{al.id}/scouting?lang={lang}"
                items.append((80, f"scout:{al.id}", cmd))
        elif al.kind in ("irrigation", "irrigation_critical"):
            w = irrigation_week(db, org_id, lang, only=[fid])
            if w:
                items.append((85 if al.kind == "irrigation_critical" else 75, f"irr:{fid}:{today}", w[0]))
    return sorted(items, key=lambda x: -x[0])


def today(db: Session, org_id: uuid.UUID, user_id: uuid.UUID | None, lang: str, role=None, limit: int = 6) -> list[dict]:
    """Today's priorities as confirmable actions (stored once a day per subject, so a confirm or a cancel sticks)."""
    out, seen = [], set()
    for _w, key, cmd in _today_items(db, org_id, lang):
        # several alerts on one field (irrigation and irrigation_critical, repeated alerts) give the same subject once
        if key in seen:
            continue
        seen.add(key)
        if len(seen) > limit * 2:
            break
        a = db.scalars(select(AgentAction).where(AgentAction.org_id == org_id, AgentAction.dedupe == key)).first()
        if a is None:
            a = store(db, org_id, user_id, cmd, source="today", dedupe=key)
        item = card_item(a, cmd, role)
        for k in ("operation_id", "sheet", "secondary", "water"):
            if cmd.get(k):
                item[k] = cmd[k]
        out.append(item)
    db.commit()
    return [x for x in out if x["status"] == "proposed"][:limit] + [x for x in out if x["status"] != "proposed"][: max(0, limit - 1)]


def priorities_text(db: Session, org_id: uuid.UUID, lang: str, n: int = 3) -> list[str]:
    """The first lines of the morning brief: the day's most urgent things, in words (no buttons on WhatsApp)."""
    lines = []
    for _w, _k, cmd in _today_items(db, org_id, lang):
        if cmd.get("secondary"):
            continue
        lines.append(cmd["summary"])
        if len(lines) >= n:
            break
    return lines

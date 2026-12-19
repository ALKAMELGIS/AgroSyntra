"""AgroSyntra Assistant: questions about the farm, answered from the organization's own data, attached files and the
plant camera's findings."""

import json
import logging
import queue
import threading
import time
import uuid
from datetime import datetime
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, field_validator
from pydantic import Field as PField
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, Conflict, NotFound, TooManyRequests
from app.core.permissions import Perm
from app.core.ratelimit import limiter
from app.db.session import SessionLocal
from app.models import AssistantFile, Field, Note, PlantDetection
from app.services import agent_actions, assistant, docs_ai, plant_ai, storage
from app.services.audit import audit

router = APIRouter(tags=["assistant"])
IMAGE_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


HISTORY_TURNS = 20
TURN_CHARS = 6000


class Turn(BaseModel):
    role: str = PField(pattern="^(user|assistant)$")
    content: str

    @field_validator("content")
    @classmethod
    def _cut(cls, v: str) -> str:
        return v[:TURN_CHARS]  # a long answer (a farm brief, a report) is cut, never a reason to refuse the question


class AskIn(BaseModel):
    message: str = PField(min_length=1, max_length=2000)
    history: list[Turn] = PField(default_factory=list)

    @field_validator("history")
    @classmethod
    def _recent(cls, v: list[Turn]) -> list[Turn]:
        return v[-HISTORY_TURNS:]  # a long chat keeps its latest turns; it used to fail with "Invalid request" after 20
    field_id: uuid.UUID | None = None
    files: list[uuid.UUID] = PField(default_factory=list, max_length=5)
    lang: str = "en"
    send_photos: bool = False  # the user agreed to send attached photos to the AI service
    depth: Literal["quick", "balanced", "deep"] = "balanced"  # how long the Advisor may think


def _guard(ctx: OrgContext) -> None:
    """Questions to the Advisor are limited per person per minute and per farm per day, so a loop or a shared login
    cannot run up the AI provider's bill. Counted per API worker (in memory)."""
    s = get_settings()
    if not limiter.allow(f"advisor:u:{ctx.user.id}", s.assistant_rate_limit_per_minute):
        raise TooManyRequests("Too many questions in a minute; wait a moment and ask again")
    if not limiter.allow(f"advisor:o:{ctx.org.id}", s.assistant_daily_limit_per_org, 86_400):
        raise TooManyRequests("This farm reached today's limit of questions to the Advisor")


@router.post("/assistant/chat")
def chat(body: AskIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    _guard(ctx)
    if body.field_id is not None:
        f = ctx.db.get(Field, body.field_id)
        if f is None or f.org_id != ctx.org.id:
            raise NotFound("Field not found")
    files = [get_owned(ctx.db, AssistantFile, fid, ctx.org.id, "File") for fid in dict.fromkeys(body.files)]
    images = [(IMAGE_TYPES[f.name.rsplit(".", 1)[-1].lower()], storage.get(f.storage_key)) for f in files if f.kind == "image" and body.send_photos][:3]
    msg = body.message.strip()
    mem = _remembered(ctx, msg, body.lang)
    if mem:
        return mem
    res = assistant.answer(ctx.db, ctx.org.id, msg, [t.model_dump() for t in body.history], body.field_id, body.lang, files, images, depth=body.depth)
    return agent_actions.attach(ctx.db, ctx.org.id, ctx.user.id, res, ctx.role, msg)


def _remembered(ctx: OrgContext, msg: str, lang: str) -> dict | None:
    """"تذكّر أن …" / "remember that …": kept in the farm's memory, read by the Advisor with every question."""
    fact = agent_actions.remember_request(msg)
    if not fact:
        return None
    ctx.require(Perm.notes_write)
    agent_actions.remember(ctx.db, ctx.org.id, ctx.user.id, fact)
    ar = assistant.question_lang(msg, lang) == "ar"
    head = "حفظتُها في ذاكرة المزرعة" if ar else "Kept in the farm's memory"
    card = {"headline": head, "facts": [], "actions": [], "missing": [], "sources": [], "memory": [fact]}
    return {"answer": f"{head}: {fact}", "source": "builtin", "card": card, "suggestions": []}


# with the AI on, an answer not ready after this many seconds is shown first as the built-in advisor's draft
DRAFT_AFTER = 2.0


@router.post("/assistant/chat/stream")
def chat_stream(body: AskIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The same answer as /assistant/chat, streamed as server-sent events while the Advisor works: ``think`` before each
    model turn, ``step`` (run / done, with what it found and the data's date) for each data look-up, ``check`` and
    ``checked`` for the number check, then ``answer`` (the /assistant/chat body) and ``end``."""
    _guard(ctx)
    if body.field_id is not None:
        f = ctx.db.get(Field, body.field_id)
        if f is None or f.org_id != ctx.org.id:
            raise NotFound("Field not found")
    file_ids = [get_owned(ctx.db, AssistantFile, fid, ctx.org.id, "File").id for fid in dict.fromkeys(body.files)]
    org_id, msg, hist = ctx.org.id, body.message.strip(), [t.model_dump() for t in body.history]
    user_id, role = ctx.user.id, ctx.role
    mem = _remembered(ctx, msg, body.lang)
    if mem:
        return StreamingResponse(iter([f"data: {json.dumps({'type': 'answer', **mem}, ensure_ascii=False)}\n\n", 'data: {"type": "end"}\n\n']), media_type="text/event-stream")
    q: queue.Queue = queue.Queue()

    def work() -> None:
        # its own session: the request's session closes when this endpoint returns, the answer takes longer
        with SessionLocal() as db:
            try:
                files = [db.get(AssistantFile, i) for i in file_ids]
                images = [(IMAGE_TYPES[f.name.rsplit(".", 1)[-1].lower()], storage.get(f.storage_key)) for f in files if f.kind == "image" and body.send_photos][:3]
                res = assistant.answer(db, org_id, msg, hist, body.field_id, body.lang, files, images, on_event=q.put, depth=body.depth)
                q.put({"type": "answer", **agent_actions.attach(db, org_id, user_id, res, role, body.message.strip())})
            except Exception:  # noqa: BLE001 - the client shows an error line instead of hanging
                logging.getLogger(__name__).exception("assistant stream failed")
                q.put({"type": "error"})
            finally:
                q.put(None)

    threading.Thread(target=work, daemon=True).start()

    draft_due = time.monotonic() + DRAFT_AFTER if assistant.configured(ctx.db) else None

    def draft() -> dict | None:
        # the AI is still working: the built-in advisor's answer from the same data, shown until the AI's replaces it
        try:
            with SessionLocal() as db:
                d = assistant.builtin_answer(db, org_id, msg, body.field_id, body.lang)
            return {"type": "draft", "answer": d["answer"]}
        except Exception:  # noqa: BLE001 - a draft is optional
            return None

    def events():
        nonlocal draft_due
        yield ": open\n\n"
        quiet = 0.0
        while True:
            wait = 0.25 if draft_due is not None else 15
            try:
                ev = q.get(timeout=wait)
            except queue.Empty:
                if draft_due is not None and time.monotonic() >= draft_due:
                    draft_due = None
                    d = draft()
                    if d:
                        yield f"data: {json.dumps(d, ensure_ascii=False, default=str)}\n\n"
                quiet += wait
                if quiet >= 15:
                    quiet = 0.0
                    yield ": ping\n\n"  # keeps proxies from closing a quiet connection
                continue
            quiet = 0.0
            if isinstance(ev, dict) and ev.get("type") == "answer":
                draft_due = None
            if ev is None:
                yield 'data: {"type": "end"}\n\n'
                return
            yield f"data: {json.dumps(ev, ensure_ascii=False, default=str)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/assistant/coverage")
def coverage(field_id: uuid.UUID | None = None, ctx: OrgContext = Depends(require(Perm.fields_read))):
    if field_id is not None:
        get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return assistant.coverage(ctx.db, ctx.org.id, field_id)


@router.get("/assistant/status")
def status(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return {"ai": assistant.configured(ctx.db)}


# ------------------------------------------------------------------ attached files


def _file_out(f: AssistantFile) -> dict:
    a = f.analysis or {}
    return {
        "id": str(f.id),
        "name": f.name,
        "kind": f.kind,
        "size": f.size,
        "created_at": f.created_at.isoformat(),
        "summary": a.get("summary", ""),
        "measures": a.get("measures", []),
        "flags": a.get("flags", []),
        "fields": a.get("fields", []),
        "tables": [{"name": t["name"], "rows": t["rows"], "columns": t["columns"]} for t in a.get("tables", [])],
        "pages": a.get("pages"),
        "words": a.get("words", 0),
    }


@router.post("/assistant/files", status_code=201)
async def upload_file(file: UploadFile = File(...), lang: str = Form("en"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    name = (file.filename or "file").replace("/", "_").replace("\\", "_")[:255]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext in IMAGE_TYPES:  # a photo for the Advisor: kept as is, sent to the AI only when the user agrees
        data = await file.read()
        if not data:
            raise BadRequest("The file is empty.")
        if len(data) > 5 * 1024 * 1024:
            raise BadRequest("The photo is larger than 5 MB.")
        key = storage.put(f"orgs/{ctx.org.id}/assistant", data, ext)
        f = AssistantFile(org_id=ctx.org.id, user_id=ctx.user.id, name=name, kind="image", size=len(data), storage_key=key, extract={}, analysis={})
        ctx.db.add(f)
        ctx.db.commit()
        return _file_out(f)
    try:
        kind = docs_ai.kind_of(name)
    except docs_ai.FileError as e:
        raise BadRequest(str(e)) from e
    data = await file.read()
    if len(data) > min(docs_ai.MAX_BYTES, get_settings().max_upload_mb * 1024 * 1024):
        raise BadRequest("The file is larger than 15 MB.")
    if not data:
        raise BadRequest("The file is empty.")
    try:
        ex = docs_ai.extract(name, data)
    except docs_ai.FileError as e:
        raise BadRequest(str(e)) from e
    names = list(ctx.db.scalars(select(Field.name).where(Field.org_id == ctx.org.id, Field.status != "archived")))
    an = docs_ai.analyze(ex, names, "ar" if lang == "ar" else "en")
    key = storage.put(f"orgs/{ctx.org.id}/assistant", data, name.rsplit(".", 1)[-1].lower())
    f = AssistantFile(org_id=ctx.org.id, user_id=ctx.user.id, name=name, kind=kind, size=len(data), storage_key=key, extract=docs_ai.stored(ex), analysis=an)
    ctx.db.add(f)
    ctx.db.commit()
    return _file_out(f)


@router.get("/assistant/files")
def list_files(ctx: OrgContext = Depends(require(Perm.fields_read))):
    rows = ctx.db.scalars(select(AssistantFile).where(AssistantFile.org_id == ctx.org.id, AssistantFile.user_id == ctx.user.id).order_by(AssistantFile.created_at.desc()).limit(30)).all()
    return [_file_out(f) for f in rows]


@router.get("/assistant/files/{file_id}/download")
def download_file(file_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, AssistantFile, file_id, ctx.org.id, "File")
    return Response(storage.get(f.storage_key), media_type="application/octet-stream", headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(f.name)}"})


@router.delete("/assistant/files/{file_id}", status_code=204)
def delete_file(file_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, AssistantFile, file_id, ctx.org.id, "File")
    if f.user_id != ctx.user.id:
        ctx.require(Perm.org_manage)
    storage.delete(f.storage_key)
    ctx.db.delete(f)
    ctx.db.commit()


# ------------------------------------------------------------------ plant camera (results of on-device models)


@router.get("/plant/advice")
def plant_advice(label: str = Query(..., max_length=120), ctx: OrgContext = Depends(require(Perm.fields_read))):
    crop, cond = plant_ai.parse_label(label)
    return {"label": label, "crop": crop, "condition": cond, "advice": plant_ai.advice(label)}


@router.get("/plant/field-at")
def plant_field_at(lat: float, lon: float, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = plant_ai.field_at(ctx.db, ctx.org.id, lat, lon)
    return {"field_id": str(f.id) if f else None, "field_name": f.name if f else None}


@router.post("/plant/detections", status_code=201)
async def save_detection(result: str = Form(..., max_length=20_000), image: UploadFile | None = File(None), ctx: OrgContext = Depends(require(Perm.notes_write))):
    """``result``: JSON {label, confidence, top:[{label,p}], boxes:[{label,p,x,y,w,h}], model, runtime, field_id?, lat?, lon?,
    notes?, taken_at?} produced on the device."""
    try:
        r = json.loads(result)
        label = str(r["label"])[:120]
        conf = float(r.get("confidence", 0))
    except (ValueError, KeyError, TypeError) as e:
        raise BadRequest("Invalid detection result") from e
    if not 0 <= conf <= 1:
        raise BadRequest("Confidence must be between 0 and 1")
    lat, lon = r.get("lat"), r.get("lon")
    lat = float(lat) if isinstance(lat, (int, float)) and -90 <= lat <= 90 else None
    lon = float(lon) if isinstance(lon, (int, float)) and -180 <= lon <= 180 else None
    field = None
    if r.get("field_id"):
        try:
            field = get_owned(ctx.db, Field, uuid.UUID(str(r["field_id"])), ctx.org.id, "Field")
        except ValueError as e:
            raise BadRequest("Invalid field") from e
    elif lat is not None and lon is not None:
        field = plant_ai.field_at(ctx.db, ctx.org.id, lat, lon)
    key = None
    if image is not None:
        if (image.content_type or "") not in ("image/jpeg", "image/png", "image/webp"):
            raise BadRequest("Only JPEG, PNG or WebP photos")
        data = await image.read()
        if len(data) > 8 * 1024 * 1024:
            raise BadRequest("Photo too large (8 MB max)")
        key = storage.put(f"orgs/{ctx.org.id}/plant", data, {"image/png": "png", "image/webp": "webp"}.get(image.content_type, "jpg"))
    top = [{"label": str(t.get("label", ""))[:120], "p": round(float(t.get("p", 0)), 4)} for t in (r.get("top") or [])[:5] if isinstance(t, dict)]
    boxes = [{k: (round(float(b[k]), 4) if k != "label" else str(b[k])[:60]) for k in ("label", "p", "x", "y", "w", "h") if k in b} for b in (r.get("boxes") or [])[:50] if isinstance(b, dict)]
    taken = None
    if isinstance(r.get("taken_at"), str):
        try:
            taken = datetime.fromisoformat(r["taken_at"].replace("Z", "+00:00"))
        except ValueError:
            taken = None
    d = plant_ai.save(
        ctx.db,
        ctx.org.id,
        ctx.user.id,
        label=label,
        confidence=conf,
        top=top,
        boxes=boxes,
        model=str(r.get("model", "")),
        runtime=str(r.get("runtime", "")),
        field=field,
        lat=lat,
        lon=lon,
        image_key=key,
        notes=str(r.get("notes", "")),
        taken_at=taken,
    )
    audit(
        ctx.db, "plant.detection", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="plant_detection", target_id=d.id, data={"label": label, "confidence": conf, "field_id": str(field.id) if field else None}
    )
    ctx.db.commit()
    return plant_ai.out(d, field.name if field else None)


@router.get("/plant/detections")
def list_detections(field_id: uuid.UUID | None = None, limit: int = Query(50, ge=1, le=200), ctx: OrgContext = Depends(require(Perm.fields_read))):
    q = select(PlantDetection).where(PlantDetection.org_id == ctx.org.id)
    if field_id:
        q = q.where(PlantDetection.field_id == field_id)
    rows = ctx.db.scalars(q.order_by(PlantDetection.created_at.desc()).limit(limit)).all()
    names = {f.id: f.name for f in ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id))}
    return [plant_ai.out(d, names.get(d.field_id)) for d in rows]


@router.get("/plant/detections/{det_id}/image")
def detection_image(det_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    d = get_owned(ctx.db, PlantDetection, det_id, ctx.org.id, "Detection")
    if not d.image_key:
        raise NotFound("Photo")
    ext = d.image_key.rsplit(".", 1)[-1]
    return Response(storage.get(d.image_key), media_type={"png": "image/png", "webp": "image/webp"}.get(ext, "image/jpeg"))


class DetPatch(BaseModel):
    status: str | None = PField(default=None, pattern="^(auto|confirmed|rejected)$")
    notes: str | None = PField(default=None, max_length=2000)


@router.patch("/plant/detections/{det_id}")
def update_detection(det_id: uuid.UUID, body: DetPatch, ctx: OrgContext = Depends(require(Perm.notes_write))):
    d = get_owned(ctx.db, PlantDetection, det_id, ctx.org.id, "Detection")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(d, k, v)
    ctx.db.commit()
    f = ctx.db.get(Field, d.field_id) if d.field_id else None
    return plant_ai.out(d, f.name if f else None)


@router.delete("/plant/detections/{det_id}", status_code=204)
def delete_detection(det_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.notes_write))):
    """A wrong diagnosis is removed with the scouting note it created on the field."""
    d = get_owned(ctx.db, PlantDetection, det_id, ctx.org.id, "Detection")
    note = ctx.db.get(Note, d.note_id) if d.note_id else None
    if note is not None and note.org_id == ctx.org.id:
        for ph in note.photos:
            if ph.get("key") != d.image_key:
                storage.delete(ph["key"])
        ctx.db.delete(note)
    if d.image_key:
        storage.delete(d.image_key)
    ctx.db.delete(d)
    ctx.db.commit()


# ------------------------------------------------------------------ what the Advisor prepared: confirm, cancel, the log
class DecideIn(BaseModel):
    lat: float | None = PField(default=None, ge=-90, le=90)
    lon: float | None = PField(default=None, ge=-180, le=180)


def _action_out(a, names: dict | None = None) -> dict:
    return {
        "id": str(a.id),
        "action": a.action,
        "kind": a.kind,
        "summary": a.summary,
        "status": a.status,
        "source": a.source,
        "field_id": str(a.field_id) if a.field_id else None,
        "result": a.result,
        "created_at": a.created_at.isoformat(),
        "decided_at": a.decided_at.isoformat() if a.decided_at else None,
        "asked_by": (names or {}).get(a.user_id),
        "decided_by": (names or {}).get(a.decided_by),
    }


def _decide(action_id: uuid.UUID, ctx: OrgContext, confirm: bool, body: DecideIn | None = None) -> dict:
    try:
        a = agent_actions.decide(ctx, action_id, confirm, body.model_dump() if body and body.lat is not None else None)
    except agent_actions.ActionError as e:
        raise NotFound("Action not found") from e
    if a.status == "failed":
        raise BadRequest(a.result.get("error") or "The action failed")
    audit(ctx.db, f"assistant.action.{a.status}", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="agent_action", target_id=a.id, data={"action": a.action, "summary": a.summary})
    ctx.db.commit()
    return _action_out(a)


@router.post("/assistant/actions/{action_id}/confirm")
def confirm_action(action_id: uuid.UUID, body: DecideIn | None = None, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Carry out what the Advisor prepared, as this user (their role must allow that kind of action)."""
    return _decide(action_id, ctx, True, body)


@router.post("/assistant/actions/{action_id}/cancel")
def cancel_action(action_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    return _decide(action_id, ctx, False)


@router.get("/assistant/actions")
def list_actions(limit: int = Query(60, ge=1, le=300), status: str | None = Query(None, pattern="^(proposed|confirmed|cancelled|failed)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The log: what the Advisor prepared, who asked, who confirmed or cancelled it, and what was saved."""
    from app.models import AgentAction, User

    q = select(AgentAction).where(AgentAction.org_id == ctx.org.id)
    if status:
        q = q.where(AgentAction.status == status)
    rows = list(ctx.db.scalars(q.order_by(AgentAction.created_at.desc()).limit(limit)))
    ids = {x for a in rows for x in (a.user_id, a.decided_by) if x}
    names = {u.id: (u.full_name or u.email) for u in ctx.db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    return [_action_out(a, names) for a in rows]


@router.get("/assistant/today")
def today(lang: str = Query("en", pattern="^(en|ar)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Today's priorities, each ready to confirm: jobs overdue or due today (done / postpone), fields to irrigate, drops to scout."""
    return {"items": agent_actions.today(ctx.db, ctx.org.id, ctx.user.id, lang, ctx.role)}


@router.post("/assistant/irrigation-week")
def irrigation_week(lang: str = Query("en", pattern="^(en|ar)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Next week's irrigation for every irrigated field, as planned jobs to confirm (one per field)."""
    cmds = agent_actions.irrigation_week(ctx.db, ctx.org.id, lang)
    items = []
    for c in cmds:
        a = agent_actions.store(ctx.db, ctx.org.id, ctx.user.id, c, source="chat")
        items.append({**agent_actions.card_item(a, c, ctx.role), "water": c.get("water")})
    ctx.db.commit()
    return {"items": items}


class FactIn(BaseModel):
    text: str = PField(min_length=3, max_length=500)


@router.get("/assistant/memory")
def memory(ctx: OrgContext = Depends(require(Perm.fields_read))):
    from app.models import FarmFact

    return [{"id": str(f.id), "text": f.text, "updated_at": f.updated_at.isoformat()} for f in ctx.db.scalars(select(FarmFact).where(FarmFact.org_id == ctx.org.id).order_by(FarmFact.updated_at.desc()))]


@router.post("/assistant/memory", status_code=201)
def add_memory(body: FactIn, ctx: OrgContext = Depends(require(Perm.notes_write))):
    f = agent_actions.remember(ctx.db, ctx.org.id, ctx.user.id, body.text)
    return {"id": str(f.id), "text": f.text, "updated_at": f.updated_at.isoformat()}


@router.delete("/assistant/memory/{fact_id}", status_code=204)
def delete_memory(fact_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.notes_write))):
    from app.models import FarmFact

    f = get_owned(ctx.db, FarmFact, fact_id, ctx.org.id, "Fact")
    ctx.db.delete(f)
    ctx.db.commit()


# ------------------------------------------------------------------ recommendations and their outcomes
class RecDecideIn(BaseModel):
    status: str = PField(pattern="^(accepted|rejected)$")
    feedback: str = PField(default="", max_length=2000)


class RecOutcomeIn(BaseModel):
    result: str = PField(pattern="^(improved|no_change|worse)$")
    note: str = PField(default="", max_length=2000)


def _rec(ctx: OrgContext, rec_id: uuid.UUID):
    from app.models import AgentRecommendation

    return get_owned(ctx.db, AgentRecommendation, rec_id, ctx.org.id, "Recommendation")


@router.get("/assistant/recommendations")
def list_recommendations(
    field_id: uuid.UUID | None = None, status: str | None = Query(None, pattern="^(proposed|accepted|rejected)$"), limit: int = Query(60, ge=1, le=300),
    ctx: OrgContext = Depends(require(Perm.fields_read)),
):
    """The agent's recommendations, newest first: what it advised for which location, the decision and the outcome."""
    from app.models import AgentRecommendation
    from app.services import recommendations

    q = select(AgentRecommendation).where(AgentRecommendation.org_id == ctx.org.id)
    if field_id:
        q = q.where(AgentRecommendation.field_id == field_id)
    if status:
        q = q.where(AgentRecommendation.status == status)
    rows = ctx.db.scalars(q.order_by(AgentRecommendation.created_at.desc()).limit(limit)).all()
    names = {f.id: f.name for f in ctx.db.scalars(select(Field).where(Field.id.in_({r.field_id for r in rows if r.field_id})))} if rows else {}
    return [recommendations.out(r, names) for r in rows]


@router.get("/assistant/recommendations/stats")
def recommendation_stats(ctx: OrgContext = Depends(require(Perm.fields_read))):
    from app.services import recommendations

    return recommendations.stats(ctx.db, ctx.org.id)


@router.post("/assistant/recommendations/{rec_id}/decide")
def decide_recommendation(rec_id: uuid.UUID, body: RecDecideIn, ctx: OrgContext = Depends(require(Perm.notes_write))):
    """Accept or reject a recommendation (a rejection's reason is read by the agent before it advises again)."""
    from app.services import recommendations

    r = recommendations.decide(ctx.db, _rec(ctx, rec_id), ctx.user.id, body.status, body.feedback)
    ctx.db.commit()
    return recommendations.out(r)


@router.post("/assistant/recommendations/{rec_id}/outcome")
def recommendation_outcome(rec_id: uuid.UUID, body: RecOutcomeIn, ctx: OrgContext = Depends(require(Perm.notes_write))):
    """What happened in the field; the field's NDVI is measured before and after the decision and kept with it."""
    from app.services import recommendations

    r = _rec(ctx, rec_id)
    if r.status != "accepted":
        raise Conflict("Record the outcome of an accepted recommendation")
    recommendations.set_outcome(ctx.db, r, body.result, body.note)
    ctx.db.commit()
    return recommendations.out(r)

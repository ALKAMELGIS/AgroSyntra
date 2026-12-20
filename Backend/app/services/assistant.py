"""AgroSyntra Assistant: answers a farmer's questions from the organization's own data.

Every answer is grounded in a compact snapshot of the farm (fields, crops, latest vegetation and moisture readings and
their trend, the water balance, the week's weather, open alerts and planned work). With a language model configured by
the platform owner (Admin → AI assistant; Anthropic API key stored sealed, never returned), the snapshot goes to the model
with the question. Without one, a built-in advisor answers the common questions (what needs attention, irrigation,
vegetation, weather and spraying, a single field) directly from the same snapshot, so the assistant always works and
never invents numbers.
"""

from __future__ import annotations

import json
import logging
import re
import time
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Alert, Field, FieldEnvProfile, IndexObservation, Operation, PlantDetection, SamplePoint, SamplingPlan, SensorStation
from app.services import docs_ai, geo, irrigation, llm, weather
from app.services.fleet.secrets import seal, unseal
from app.services.settings_store import get_setting, set_setting

ANTHROPIC = "https://api.anthropic.com/v1/messages"
DEFAULT_MODEL = "claude-sonnet-5-5"
_TRANSPORT: dict = {}  # tests plug an httpx.MockTransport here
MAX_FIELDS = 40


class AssistantError(Exception):
    pass


# ------------------------------------------------------------------ configuration (platform owner)


def _cfg(db: Session) -> dict:
    return get_setting(db, "assistant") or {}


# Stored as {"provider": the primary ("" = built-in only), "keys": {provider: sealed key}, "models": {provider: model}}.
# Settings saved before Gemini came (one Anthropic key in "secret_enc", its model in "model") are read the same way.


def _env_key(prov: str) -> str:
    s = get_settings()
    return ({"gemini": s.gemini_api_key, "anthropic": s.anthropic_api_key, "openai": s.openai_api_key}.get(prov) or "").strip()


def from_env() -> bool:
    """Keys in the server's .env take over: the app then has nothing to set (and shows no key field)."""
    return any(_env_key(p) for p in llm.PROVIDERS)


def _sealed(c: dict, prov: str) -> str | None:
    if from_env():
        return "env" if _env_key(prov) else None
    return (c.get("keys") or {}).get(prov) or (c.get("secret_enc") if prov == "anthropic" else None)


def _model(c: dict, prov: str) -> str:
    if from_env():
        s = get_settings()
        return ({"gemini": s.gemini_model, "anthropic": s.anthropic_model, "openai": s.openai_model}.get(prov) or "").strip() or llm.DEFAULT_MODEL[prov]
    m = (c.get("models") or {}).get(prov)
    if not m and prov == "anthropic" and (c.get("provider") in ("anthropic", "") or not c.get("models")):
        m = c.get("model")
    return m or llm.DEFAULT_MODEL[prov]


def key_of(db: Session, prov: str) -> str | None:
    if from_env():
        return _env_key(prov) or None
    s = _sealed(_cfg(db), prov)
    return (unseal(s) or {}).get("s") if s else None


def chain(db: Session) -> list[str]:
    """The providers to ask, in order: the primary, then the other one when it has a key (the built-in advisor after)."""
    c = _cfg(db)
    if from_env():
        want = (get_settings().ai_provider or "").strip().lower()
        have = [p for p in llm.PROVIDERS if _env_key(p)]
        return sorted(have, key=lambda p: (p != want, p != "gemini"))
    first = c.get("provider") or ""
    if first not in llm.PROVIDERS or not _sealed(c, first):
        return []
    return [first] + [p for p in llm.PROVIDERS if p != first and _sealed(c, p)]


def configured(db: Session) -> bool:
    return bool(chain(db))


def public_config(db: Session) -> dict:
    c = _cfg(db)
    prov = (chain(db) or [""])[0] if from_env() else (c.get("provider") or "")
    return {
        "source": "env" if from_env() else "admin",
        "provider": prov,
        "model": _model(c, prov) if prov in llm.PROVIDERS else DEFAULT_MODEL,
        "has_secret": bool(prov in llm.PROVIDERS and _sealed(c, prov)),
        "configured": configured(db),
        "providers": {p: {"has_secret": bool(_sealed(c, p)), "model": _model(c, p), "label": llm.LABEL[p]} for p in llm.PROVIDERS},
        "chain": chain(db),
    }


def save_config(db: Session, body: dict) -> None:
    """``provider``: the primary ("" = the built-in advisor only); ``secret`` and ``model`` are that provider's (a key is
    kept until replaced or removed with ``remove_key``)."""
    if from_env():
        raise AssistantError("The AI provider is set in the server's .env file")
    cur = _cfg(db)
    prov = body.get("provider") or ""
    if prov not in ("", *llm.PROVIDERS):
        raise AssistantError("Provider must be openai, anthropic or gemini (or empty for the built-in advisor)")
    keys = {p: _sealed(cur, p) for p in llm.PROVIDERS if _sealed(cur, p)}
    models = {p: _model(cur, p) for p in llm.PROVIDERS}
    if prov:
        model = str(body.get("model") or _model(cur, prov)).strip()
        if not re.fullmatch(r"[a-z0-9][a-z0-9.\-]{2,80}", model):
            raise AssistantError("Model name looks wrong")
        models[prov] = model
        if body.get("secret"):
            keys[prov] = seal({"s": str(body["secret"]).strip()})
    gone = body.get("remove_key")
    if gone in keys:
        keys.pop(gone)
    set_setting(db, "assistant", {"provider": prov, "keys": keys, "models": models})


def test_key(db: Session, prov: str, secret: str | None = None) -> dict:
    """Checks a key (the one given, or the saved one) and lists the models it can use."""
    if prov not in llm.PROVIDERS:
        raise AssistantError("Unknown provider")
    key = (secret or "").strip() or key_of(db, prov)
    if not key:
        raise AssistantError("No key saved for this provider")
    try:
        return llm.list_models(prov, key, _TRANSPORT)
    except llm.LLMError as e:
        raise AssistantError(str(e)) from e
    except httpx.HTTPError as e:
        raise AssistantError("The AI service could not be reached from this server") from e


# ------------------------------------------------------------------ the farm snapshot


def _series(db: Session, field_ids: list[uuid.UUID], index: str, since: date) -> dict[uuid.UUID, list[tuple[date, float]]]:
    rows = db.execute(
        select(IndexObservation.field_id, IndexObservation.acquired_on, IndexObservation.mean)
        .where(IndexObservation.field_id.in_(field_ids), IndexObservation.index == index, IndexObservation.valid_fraction >= 0.55, IndexObservation.mean.is_not(None), IndexObservation.acquired_on >= since)
        .order_by(IndexObservation.acquired_on)
    ).all()
    out: dict[uuid.UUID, list[tuple[date, float]]] = {}
    for fid, d, m in rows:
        out.setdefault(fid, []).append((d, round(float(m), 3)))
    return out


def _crop(f: Field) -> str:
    seasons = sorted(f.crops, key=lambda c: c.sowing_date or date.min, reverse=True)
    return seasons[0].crop if seasons else ""


def snapshot(db: Session, org_id: uuid.UUID, focus_id: uuid.UUID | None = None, today: date | None = None) -> dict:
    today = today or date.today()
    fields = db.scalars(select(Field).where(Field.org_id == org_id, Field.status != "archived").order_by(Field.name)).all()[:MAX_FIELDS]
    ids = [f.id for f in fields]
    ndvi = _series(db, ids, "ndvi", today - timedelta(days=120)) if ids else {}
    ndmi = _series(db, ids, "ndmi", today - timedelta(days=120)) if ids else {}
    out_fields = []
    for f in fields:
        nv, nm = ndvi.get(f.id, []), ndmi.get(f.id, [])
        last = nv[-1] if nv else None
        prev = next((v for d, v in reversed(nv[:-1]) if last and (last[0] - d).days >= 10), None) if nv else None
        out_fields.append(
            {
                "id": str(f.id),
                "location_id": f.location_id,
                "name": f.name,
                "area_ha": round(f.area_ha, 1),
                "crop": _crop(f),
                "irrigation": f.irrigation,
                "soil": f.soil_type,
                "ndvi": last[1] if last else None,
                "ndvi_date": last[0].isoformat() if last else None,
                "ndvi_change": round(last[1] - prev, 3) if last and prev is not None else None,
                "ndmi": nm[-1][1] if nm else None,
                "focus": f.id == focus_id,
            }
        )
    alerts = db.scalars(select(Alert).where(Alert.org_id == org_id, Alert.created_at >= datetime.now(UTC) - timedelta(days=14)).order_by(Alert.created_at.desc()).limit(12)).all()
    names = {f.id: f.name for f in fields}
    ops = db.scalars(select(Operation).where(Operation.org_id == org_id, Operation.status.in_(("planned", "in_progress"))).order_by(Operation.planned_date).limit(12)).all()
    snap = {
        "today": today.isoformat(),
        "fields": out_fields,
        "alerts": [{"field": names.get(a.field_id, ""), "severity": a.severity, "title": a.title} for a in alerts],
        "planned_work": [{"field": names.get(o.field_id, ""), "kind": o.kind, "date": o.planned_date.isoformat() if o.planned_date else None, "status": o.status} for o in ops],
        "water": [],
        "weather": None,
    }
    names_by_id = {f.id: f.name for f in fields}
    _extend(db, org_id, fields, snap, names_by_id)
    # water balance for the focused field, else the irrigated fields (the first few), and the week's weather
    targets = [f for f in fields if f.id == focus_id] or [f for f in fields if f.irrigation and f.irrigation != "rainfed"][:6]
    for f in targets:
        try:
            p = irrigation.plan(db, f, today)
            snap["water"].append(
                {
                    "field": f.name,
                    "status": p["status"],
                    "soil_water_pct": p["soil"]["soil_water_pct"],
                    "next_irrigation": p["next_irrigation"],
                    "week_gross_mm": p["week"]["gross_mm"],
                    "week_volume_m3": p["week"]["volume_m3"],
                }
            )
        except Exception:  # noqa: BLE001 - weather unreachable: the rest of the snapshot still helps
            continue
    ref = next((f for f in fields if f.id == focus_id), fields[0] if fields else None)
    snap["region"] = None
    if ref is not None:
        try:
            c = geo.from_db(ref.geom).centroid
            from app.services.advisor_agent import region_of

            snap["region"] = region_of(c.y, c.x)
            fc = weather.forecast(db, c.y, c.x)
            d = fc.get("daily") or {}
            days = []
            for i, _day in enumerate((d.get("time") or [])[:5]):
                x = weather.day_conditions(fc, i)
                days.append({**x, "wind_max": x["wind_max_kmh"]})
            # local "now" at the field (forecast hours are local): a window that has already started counts, past hours don't
            now_local = (datetime.now(UTC) + timedelta(seconds=int(fc.get("utc_offset_seconds") or 0))).strftime("%Y-%m-%dT%H")
            win = [w for w in weather.spray_windows(fc, 96) if w["time"][:13] >= now_local][:72]
            first = next((w["time"] for w in win if w["suitable"]), None)
            snap["weather"] = {"place": ref.name, "days": days, "next_spray_window": first, "spray_hours_72h": sum(w["hours"] for w in win if w["suitable"])}
        except Exception:  # noqa: BLE001
            pass
    return snap


def _extend(db: Session, org_id: uuid.UUID, fields: list[Field], snap: dict, names: dict) -> None:
    """Crop history, soil analyses, sensor readings and plant-camera findings — each part optional, never fatal."""
    for f, out in zip(fields, snap["fields"], strict=False):
        try:
            out["history"] = [{"crop": c.crop, "season": getattr(c.season, "name", ""), "yield_t_ha": c.actual_yield_t_ha} for c in list(f.crops)[:4]]
        except Exception:  # noqa: BLE001
            out["history"] = []
    try:
        soil: dict[str, dict[str, list[float]]] = {}
        q = select(SamplingPlan.field_id, SamplePoint.results).join(SamplePoint, SamplePoint.plan_id == SamplingPlan.id).where(SamplingPlan.org_id == org_id, SamplePoint.results != {})
        for fid, res in db.execute(q).all()[:3000]:
            for k, v in (res or {}).items():
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    soil.setdefault(names.get(fid, ""), {}).setdefault(k, []).append(float(v))
        snap["soil"] = [{"field": n, **{k: round(sum(v) / len(v), 2) for k, v in m.items()}, "samples": max(len(v) for v in m.values())} for n, m in soil.items() if n]
    except Exception:  # noqa: BLE001
        snap["soil"] = []
    try:  # OpenLandMap (open global maps): soil, texture, land cover, elevation, rainfall per field
        from app.services import openlandmap

        ps = db.scalars(select(FieldEnvProfile).where(FieldEnvProfile.org_id == org_id, FieldEnvProfile.source == "openlandmap")).all()
        snap["soil_maps"] = [{"field": names.get(p.field_id, ""), **openlandmap.summary(p.data)} for p in ps if p.data and names.get(p.field_id)]
    except Exception:  # noqa: BLE001
        snap["soil_maps"] = []
    try:
        st = db.scalars(select(SensorStation).where(SensorStation.org_id == org_id).limit(12)).all()
        snap["sensors"] = [
            {
                "station": s.name or s.external_id,
                "field": names.get(s.field_id, ""),
                **{k: v for k, v in (s.latest or {}).items() if isinstance(v, (int, float))},
                "last": s.last_communication.isoformat()[:16] if s.last_communication else None,
            }
            for s in st
        ]
    except Exception:  # noqa: BLE001
        snap["sensors"] = []
    try:
        ds = db.scalars(select(PlantDetection).where(PlantDetection.org_id == org_id, PlantDetection.status != "rejected").order_by(PlantDetection.created_at.desc()).limit(10)).all()
        snap["plant_findings"] = [
            {"field": names.get(d.field_id, ""), "crop": d.crop, "condition": d.condition, "confidence": round(d.confidence, 2), "date": (d.taken_at or d.created_at).isoformat()[:10]} for d in ds
        ]
    except Exception:  # noqa: BLE001
        snap["plant_findings"] = []


def _at(d: dict, k: str, i: int):
    v = d.get(k) or []
    return v[i] if i < len(v) else None


# ------------------------------------------------------------------ answers

SYSTEM = """You are AgroSyntra Assistant, a practical agronomist for farms in the UAE and the Gulf (hot arid climate, \
irrigated crops: date palm, Rhodes grass, alfalfa, vegetables, wheat in winter). You help farmers and farm staff decide what \
to do. Rules:
- Use ONLY the farm data in <farm> for facts about this farm. Never invent readings, dates or numbers. If something is \
missing, say what is missing and how to get it in AgroSyntra (run an index analysis, log irrigation, add the crop).
- Name fields exactly as written. Talk like a person, an agronomist who knows this farm speaking to the farmer: start \
with the answer in one natural sentence said to them ("Yes, you can spray Pivot 1 this morning"), then a few short, \
warm sentences on why and what you would do; a short list only when there are several separate steps. Never "Based on \
the data", "Here is" or "As an AI". Use units (ha, mm, m³, °C, km/h).
- NDVI: <0.2 bare/stressed, 0.2–0.4 low, 0.4–0.6 moderate, >0.6 dense. A drop of ≥0.05 in 10–20 days deserves a field visit. \
NDMI below 0 suggests water stress.
- Safety: give general agronomic guidance; for pesticide products and doses tell them to follow the label and local \
regulations (UAE MOCCAE). Do not give financial or medical advice.
- Files the user attached are in <file> tags: read them, cite figures from them exactly, link what they say to the \
farm's fields, and say what is missing. Never claim to have read something that is not there.
- soil_maps are OpenLandMap model estimates (global maps, 250 m): use them when there are no lab results, say they are estimates.
- plant_findings are results of the on-device plant camera (a model, not a lab test): treat them as leads to check.
- Answer in the user's language ({lang})."""


def _llm(db: Session, snap: dict, question: str, history: list[dict], lang: str, files: str = "") -> str:
    c = _cfg(db)
    key = key_of(db, "anthropic")
    if not key:
        raise AssistantError("The AI key is missing")
    msgs = [m for m in history[-8:] if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)]
    msgs = [{"role": m["role"], "content": m["content"][:4000]} for m in msgs]
    while msgs and msgs[0]["role"] != "user":
        msgs.pop(0)
    farm = json.dumps(snap, ensure_ascii=False, separators=(",", ":"))
    msgs.append({"role": "user", "content": f"<farm>{farm}</farm>\n{files}\n\n{question[:2000]}"})
    with httpx.Client(timeout=45, **_TRANSPORT) as cli:
        r = cli.post(
            ANTHROPIC,
            headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
            json={"model": c.get("model") or DEFAULT_MODEL, "max_tokens": 900, "system": SYSTEM.format(lang="Arabic" if lang == "ar" else "English"), "messages": msgs},
        )
    if r.status_code >= 400:
        raise AssistantError(f"AI service error {r.status_code}")
    parts = r.json().get("content") or []
    text = "".join(p.get("text", "") for p in parts if p.get("type") == "text").strip()
    if not text:
        raise AssistantError("Empty answer")
    return text


DEPTH = {"quick": (3, 0.6), "balanced": (8, 1.0), "deep": (12, 2.2)}  # (model calls at most, × the time budget)


def answer(
    db: Session,
    org_id: uuid.UUID,
    question: str,
    history: list[dict] | None = None,
    focus_id: uuid.UUID | None = None,
    lang: str = "en",
    files: list | None = None,
    images: list[tuple[str, bytes]] | None = None,
    on_event=None,
    depth: str = "balanced",
) -> dict:
    """``files``: AssistantFile rows (documents) attached to this question; ``images``: photos the user agreed to send to
    the AI service, as (media type, bytes). With the AI configured, the Advisor agent answers (it looks data up with tools);
    otherwise, or when the AI service fails, the built-in advisor answers from the same data."""
    files = [f for f in (files or []) if f.kind != "image"]
    from app.services import advisor_agent

    c = _cfg(db)
    providers = chain(db)
    # one time budget for every provider together: past it, the built-in advisor answers (it takes well under a second)
    # how long the Advisor may think, chosen by the person: quick (a few look-ups, a short wait), balanced, deep (more
    # look-ups and time, e.g. comparing fields over a season)
    steps, budget = DEPTH.get(depth, DEPTH["balanced"])
    deadline = time.monotonic() + max(3.0, float(get_settings().ai_time_budget or 10)) * budget
    snap = snapshot(db, org_id, focus_id) if providers else None
    if snap is not None:
        from app.services.agent_actions import facts

        snap["memory"] = facts(db, org_id)
    for prov in providers:  # the primary model, then the other provider, then the built-in advisor below
        key = key_of(db, prov)
        if not key:
            continue
        try:
            ctx = "\n".join(docs_ai.context_for_model(f.name, f.extract, f.analysis, 24_000 // max(1, len(files))) for f in files)
            out = advisor_agent.ask(
                db,
                org_id,
                key=key,
                model=_model(c, prov),
                question=question,
                history=history or [],
                focus_id=focus_id,
                files_ctx=ctx,
                images=images,
                transport=_TRANSPORT,
                on_event=on_event,
                provider=prov,
                farm=snap,
                deadline=deadline,
                max_steps=steps,
            )
            res = {
                "answer": out["answer"],
                "source": "ai",
                "provider": prov,
                "model": _model(c, prov),
                "tools": out["tools"],
                "used": out.get("used", []),
                "suggestions": suggestions(snap, question_lang(question, lang)),
            }
            if out.get("card"):
                res["card"] = out["card"]
                if out["card"].get("follow_ups"):
                    res["suggestions"] = out["card"]["follow_ups"]
            return res
        except Exception:  # noqa: BLE001 - the farmer still gets an answer from the next provider or the built-in advisor
            logging.getLogger(__name__).warning("assistant provider %s failed", prov, exc_info=True)
            db.rollback()
            if on_event:
                on_event({"type": "fallback", "provider": prov})
    return builtin_answer(db, org_id, question, focus_id, lang, files)


_IRR_WEEK = ("خطة الري", "جدول الري", "ري الاسبوع", "ري هذا الاسبوع", "irrigation plan", "plan irrigation", "irrigation this week", "irrigation for the week")
_TABLES = (
    ("work", ("متاخر", "متأخر", "الاعمال", "الأعمال", "overdue", "behind", "work table", "jobs")),
    ("water", ("الماء هذا الشهر", "استهلاك الماء", "كم ماء", "water this month", "water use", "water table")),
    ("fields", ("جدول الحقول", "كل الحقول", "قارن الحقول", "all fields", "fields table", "compare fields", "compare the fields")),
)


def _builtin_farm(db: Session, org_id: uuid.UUID, question: str, lang: str) -> tuple[str | None, dict | None]:
    """The built-in advisor's farm-wide answers: next week's irrigation to confirm, or a table of the farm."""
    from app.services import agent_actions, agent_commands, agent_tables

    q = agent_commands._norm(question)
    ar = lang == "ar"
    if any(agent_commands._norm(w) in q for w in _IRR_WEEK):
        cmds = agent_actions.irrigation_week(db, org_id, lang)
        if not cmds:
            return ("لا يحتاج أي حقل مروي إلى ماء هذا الأسبوع حسب ميزان المياه." if ar else "No irrigated field needs water this week by the water balance."), None
        head = f"خطة ري الأسبوع جاهزة لـ {len(cmds)} حقول: أكّدها لتُضاف إلى العمليات." if ar else f"This week's irrigation is ready for {len(cmds)} field(s): confirm to add it to Operations."
        return head, {"headline": head, "facts": [], "actions": [], "missing": [], "sources": [{"label": "FAO-56", "kind": "general"}], "commands": cmds}
    for kind, words in _TABLES:
        if any(agent_commands._norm(w) in q for w in words):
            tb = agent_tables.table(db, org_id, kind, lang)
            if kind == "work":
                late = [r for r in tb["rows"] if r["late"]]
                head = (f"{len(late)} حقول فيها أعمال متأخرة" if ar else f"{len(late)} field(s) with overdue jobs") if late else ("لا أعمال متأخرة" if ar else "No overdue jobs")
            elif kind == "water":
                low = [r for r in tb["rows"] if r["ratio"] is not None and r["ratio"] < 85]
                if not tb["rows"]:
                    head = "لا حقول مروية" if ar else "No irrigated fields"
                else:
                    head = f"{len(low)} حقول أخذت أقل من 85% من حاجتها في 30 يوماً" if ar else f"{len(low)} field(s) got under 85% of their need in 30 days"
            else:
                have = [r for r in tb["rows"] if r["ndvi"] is not None]
                low = min(have, key=lambda r: r["ndvi"]) if have else None
                if low is None:
                    head = tb["title"]
                else:
                    head = f"الأضعف الآن {low['field']} بـ NDVI {low['ndvi']}" if ar else f"Weakest now: {low['field']}, NDVI {low['ndvi']}"
            return head, {"headline": head, "facts": [], "actions": [], "missing": [], "sources": [], "tables": [tb]}
    return None, None


def builtin_answer(db: Session, org_id: uuid.UUID, question: str, focus_id: uuid.UUID | None = None, lang: str = "en", files: list | None = None) -> dict:
    """The built-in advisor: rules over the same farm data, no AI service, well under a second."""
    lang = question_lang(question, lang)
    snap = snapshot(db, org_id, focus_id)
    # a question about a named field ("…spraying on Pivot 2?") is answered for that field: its own water balance and
    # forecast, not those of the field that happens to be open (or the first one)
    named = _named_field(snap, question)
    if named and not named["focus"]:
        snap = snapshot(db, org_id, uuid.UUID(named["id"]))
    files = files or []
    source = "builtin"
    text = None
    if text is None and files:
        parts = []
        for f in files:
            specific = docs_ai.answer_about(f.analysis, f.extract, question, lang == "ar")
            parts.append(f"**{f.name}**\n" + (specific or f.analysis.get("summary") or ""))
        text = "\n\n".join(parts)
    card = None
    if text is None and not files:
        # "weekly report for Pivot 1": the report itself, ready to download
        from app.services import agent_commands

        rr = agent_commands.report_request(db, org_id, question, focus_id, lang)
        if rr is not None:
            ar = lang == "ar"
            if rr.get("files"):
                where = f" — {rr['field']}" if rr.get("field") else ""
                text = (f"{rr['title']}{where} جاهز للتنزيل." if ar else f"{rr['title']}{where} is ready to download.")
                card = {"headline": text, "facts": [], "actions": [], "missing": [], "sources": [], "files": [rr]}
            elif rr.get("fields"):
                text = ("لأي حقل؟ " + "، ".join(rr["fields"])) if ar else ("Which field? " + ", ".join(rr["fields"]))
        else:
            text, card = _builtin_salinity(db, org_id, snap, question, lang)
            if text is None:
                text, card = _builtin_farm(db, org_id, question, lang)
            cr = agent_commands.command_request(db, org_id, question, focus_id, lang) if text is None else None
            if cr is not None:
                ar = lang == "ar"
                if cr.get("needs_confirm"):
                    text = "جاهز للتأكيد: اضغط «تأكيد» ليُحفظ." if ar else "Ready to confirm: tap Confirm to save it."
                    card = {"headline": text, "facts": [], "actions": [], "missing": [], "sources": [], "commands": [cr]}
                elif cr.get("fields"):
                    text = ("لأي حقل؟ " + "، ".join(cr["fields"])) if ar else ("Which field? " + ", ".join(cr["fields"]))
    if text is None:
        text = Advisor(snap, lang).reply(question)
    out = {"answer": text, "source": source, "suggestions": suggestions(snap, lang)}
    if card:
        out["card"] = card
    return out


_ARABIC = re.compile(r"[\u0600-\u06FF]")
# words that mark a general agronomy question (answered from the knowledge base by the built-in advisor)
_GENERAL = (
    "when to",
    "when should",
    "sow",
    "plant ",
    "how to",
    "symptom",
    "treat",
    "control",
    "what is",
    "calendar",
    "season plan",
    "متى",
    "موعد",
    "أزرع",
    "ازرع",
    "زراعة",
    "كيف",
    "علاج",
    "مكافحة",
    "أعراض",
    "اعراض",
    "ما هو",
    "ما هي",
    "خطة",
)
_LATIN = re.compile(r"[A-Za-z]{3,}")


def question_lang(question: str, ui_lang: str) -> str:
    """Answer in the language the farmer wrote in (Arabic letters → Arabic; only Latin words → English), else the UI's.
    Field names in Latin letters inside an Arabic sentence ("رش Pivot 2") keep it Arabic."""
    if _ARABIC.search(question):
        return "ar"
    if _LATIN.search(question):
        return "en"
    return "ar" if ui_lang == "ar" else "en"


_SALT = re.compile(r"salin|salt|saline|ملوح|مالح|ملح|أملاح|املاح", re.I)


def _builtin_salinity(db: Session, org_id: uuid.UUID, snap: dict, question: str, lang: str) -> tuple[str | None, dict | None]:
    """'Is the soil in AOI 1 saline?': the field's satellite salinity (SI severity, the share of the field per class,
    NDSI) on its latest clear image, with lab EC when sampled and what to do."""
    if not _SALT.search(question) or not snap["fields"]:
        return None, None
    f = _named_field(snap, question) or next((x for x in snap["fields"] if x["focus"]), None) or (snap["fields"][0] if len(snap["fields"]) == 1 else None)
    ar = lang == "ar"
    if f is None:
        head = "لأي حقل؟" if ar else "Which field?"
        choices = [{"label": x["name"], "ask": (f"هل التربة في {x['name']} مالحة؟" if ar else f"Is the soil in {x['name']} saline?")} for x in snap["fields"][:8]]
        return head, {"headline": head, "facts": [], "actions": [], "missing": [], "sources": [], "choices": choices}
    from app.services import advisor_agent

    r = advisor_agent._t_salinity({"db": db, "org_id": org_id, "focus_id": uuid.UUID(f["id"])}, {"field": f["name"]})
    if r.get("si") is None:
        note = r.get("note") or r.get("salsev_error") or ""
        text = (f"لا أستطيع قراءة ملوحة {f['name']} من الأقمار الآن. {note}" if ar else f"I can't read the salinity of {f['name']} from satellite now. {note}").strip()
        return text, None
    sev = r["severity"] or {"en": "", "ar": ""}
    rank = ["Non-saline", "Slightly saline", "Moderately saline", "Highly saline", "Extremely saline"].index(sev["en"]) if sev["en"] else 0
    tone = "good" if rank == 0 else "warn" if rank <= 2 else "bad"
    shares = r.get("share_of_field") or {}
    affected = r.get("affected_pct", sum(v for k, v in shares.items() if k != "Non-saline"))
    day = r["date"]
    ec = next((x.get("ec") for x in (snap.get("soil") or []) if x.get("field") == f["name"]), None)
    saline = [k for k, v in shares.items() if k != "Non-saline" and v]
    names_ar = {"Non-saline": "غير مالحة", "Slightly saline": "ملوحة خفيفة", "Moderately saline": "ملوحة متوسطة", "Highly saline": "ملوحة عالية", "Extremely saline": "ملوحة شديدة جداً"}
    if ar:
        head = f"تربة {f['name']} {sev['ar']} حسب صورة {day} — {affected}% من الحقل فيه أثر ملوحة." if shares else f"تربة {f['name']} {sev['ar']} حسب صورة {day}."
        parts = [f"**{head}**", "", f"- مؤشر الملوحة SI = **{r['si']}** ({sev['ar']}) — Sentinel-2، {day}"]
        if r.get("ndsal") is not None:
            parts.append(f"- NDSI = **{r['ndsal']}** (يرتفع نحو الصفر وما فوقه في التربة المالحة المكشوفة)")
        if shares:
            parts.append("- توزيع الحقل: " + "، ".join(f"{names_ar[k]} {v}%" for k, v in shares.items() if v))
        parts.append(f"- تحليل المختبر: EC = **{ec}** dS/m" if ec is not None else "- لا يوجد تحليل مختبر للملوحة (EC) لهذا الحقل بعد.")
        parts += ["", "**ماذا تفعل:**"]
        if rank >= 2:
            parts += ["1. خذ 3–5 عينات تربة من البقع المالحة (0–30 سم) وقِس EC لتأكيد الشدة.",
                      "2. أعطِ رية غسيل زائدة 15–25% فوق حاجة المحصول إن كان الصرف جيداً، وتجنّب الري الخفيف المتكرر الذي يرفع الأملاح للسطح.",
                      "3. في البقع العالية: الجبس الزراعي إن كانت التربة صودية، ومحاصيل تتحمل الملوحة (الشعير، الرودس، النخيل)."]
        else:
            parts += ["1. الحالة مقبولة؛ راقب البقع الخفيفة كل شهر من طبقة «تصنيف شدة الملوحة».",
                      "2. أكّد بعينة EC واحدة على الأقل في الموسم، خاصة إن كانت مياه الري مالحة."]
        parts += ["", "_حدود الفئات تقريبية من الأقمار الصناعية وتختلف حسب التربة؛ النبات الكثيف يُخفي التربة فيخفض القراءة._"]
        acts = [{"text": "شدة الملوحة", "kind": "layer", "index": "salsev"}]
        if affected:
            acts.append({"text": f"المالح فقط · {affected}%", "kind": "layer", "index": "salsev", "classes": saline})
        acts += [{"text": "NDSI", "kind": "layer", "index": "ndsal"}, {"text": "خطة عينات تربة لقياس EC", "kind": "sampling"}]
        facts = [{"label": "SI · شدة الملوحة", "value": str(r["si"]), "note": f"{sev['ar']} · {day}", "tone": tone}]
        if shares:
            facts.append({"label": "الجزء المتأثر", "value": str(affected), "unit": "%", "note": "من مساحة الحقل", "tone": tone})
        if r.get("ndsal") is not None:
            facts.append({"label": "NDSI", "value": str(r["ndsal"]), "note": day, "tone": "neutral"})
    else:
        head = f"{f['name']}: {sev['en'].lower()} on the {day} image — {affected}% of the field shows salt." if shares else f"{f['name']}: {sev['en'].lower()} on the {day} image."
        parts = [f"**{head}**", "", f"- Salinity Index SI = **{r['si']}** ({sev['en']}) — Sentinel-2, {day}"]
        if r.get("ndsal") is not None:
            parts.append(f"- NDSI = **{r['ndsal']}** (rises towards 0 and above on salt-affected bare soil)")
        if shares:
            parts.append("- Field split: " + ", ".join(f"{k} {v}%" for k, v in shares.items() if v))
        parts.append(f"- Lab: EC = **{ec}** dS/m" if ec is not None else "- No lab salinity (EC) for this field yet.")
        parts += ["", "**What to do:**"]
        if rank >= 2:
            parts += ["1. Take 3–5 soil samples in the salty patches (0–30 cm) and measure EC to confirm.",
                      "2. Give a leaching irrigation 15–25% above crop need where drainage is good; avoid frequent light irrigations that pull salt up.",
                      "3. In the worst patches: gypsum if the soil is sodic, and salt-tolerant crops (barley, Rhodes grass, date palm)."]
        else:
            parts += ["1. Acceptable; check the light patches monthly on the Salinity severity layer.", "2. Confirm with at least one EC sample a season, especially with saline irrigation water."]
        parts += ["", "_Class limits are indicative from satellite and vary with soil; dense green crop hides the soil and lowers the reading._"]
        acts = [{"text": "Salinity severity", "kind": "layer", "index": "salsev"}]
        if affected:
            acts.append({"text": f"Salty parts only · {affected}%", "kind": "layer", "index": "salsev", "classes": saline})
        acts += [{"text": "NDSI", "kind": "layer", "index": "ndsal"}, {"text": "Plan soil samples for EC", "kind": "sampling"}]
        facts = [{"label": "SI · severity", "value": str(r["si"]), "note": f"{sev['en']} · {day}", "tone": tone}]
        if shares:
            facts.append({"label": "Affected", "value": str(affected), "unit": "%", "note": "of the field", "tone": tone})
        if r.get("ndsal") is not None:
            facts.append({"label": "NDSI", "value": str(r["ndsal"]), "note": day, "tone": "neutral"})
    for a in acts:
        a.update({"field": f["name"], "field_id": r["field_id"], "bbox": r["bbox"]})
    body = "\n".join(x.strip("_") for x in parts[2:]).strip()
    card = {"headline": head, "body": body, "facts": [], "actions": acts[:4], "missing": [] if ec is not None else ["EC"],
            "sources": [{"label": f"Sentinel-2 L2A · {f['name']}", "date": day, "kind": "farm"}],
            # the map shows the salinity severity layer of the field as the answer arrives
            "map_layer": {"index": "salsev", "field_id": r["field_id"], "bbox": r["bbox"]}}
    return "\n".join(parts), card


def _named_field(snap: dict, question: str) -> dict | None:
    """The field the question names — the longest matching name, so "Pivot 12" is not taken for "Pivot 1"."""
    ql = question.lower()
    hits = [f for f in snap["fields"] if f["name"] and f["name"].lower() in ql]
    return max(hits, key=lambda f: len(f["name"])) if hits else None


def suggestions(snap: dict, lang: str) -> list[str]:
    focus = next((f for f in snap["fields"] if f["focus"]), None)
    if lang == "ar":
        s = ["ما الذي يحتاج انتباهي اليوم؟", "أي الحقول تحتاج ري هذا الأسبوع؟", "هل الطقس مناسب للرش؟"]
        if focus:
            s.insert(0, f"كيف حال {focus['name']}؟")
        return s[:4]
    s = ["What needs my attention today?", "Which fields need irrigation this week?", "Is the weather good for spraying?"]
    if focus:
        s.insert(0, f"How is {focus['name']} doing?")
    return s[:4]


DAYS_EN = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
DAYS_AR = ("الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد")
MONTHS_EN = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
MONTHS_AR = ("يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر")


class Advisor:
    """Deterministic answers from the snapshot (no language model)."""

    def __init__(self, snap: dict, lang: str):
        self.s, self.ar = snap, lang == "ar"

    def day(self, iso: str | None, weekday: bool = False) -> str:
        """'2026-11-02' → 'Mon 2 Nov' / 'الاثنين 2 نوفمبر' ('2 Nov' without the weekday)."""
        if not iso:
            return ""
        try:
            d = date.fromisoformat(iso[:10])
        except ValueError:
            return iso
        wd = (DAYS_AR if self.ar else DAYS_EN)[d.weekday()] + " " if weekday else ""
        out = f"{wd}{d.day} {(MONTHS_AR if self.ar else MONTHS_EN)[d.month - 1]}"
        return out + (f" {iso[11:16]}" if len(iso) > 11 else "")

    def t(self, en: str, ar: str) -> str:
        return ar if self.ar else en

    def reply(self, q: str) -> str:
        quick = self.quick(q)
        if quick:
            return quick
        if not self.s["fields"]:
            return self.t(
                "You have no fields yet. Draw or import a field on the map, then I can follow its vegetation, water and weather.",
                "لا توجد حقول بعد. ارسم حقلاً أو استورده على الخريطة، وبعدها أتابع لك الغطاء النباتي والمياه والطقس.",
            )
        ql = q.lower()
        named = sorted([f for f in self.s["fields"] if f["name"].lower() in ql], key=lambda f: -len(f["name"]))
        personal = any(k in f" {ql} " for k in (" my ", " our ", "حقل", "مزرع", "عندي", "لدي", "لدينا"))
        if not named and not personal and any(k in ql for k in _GENERAL):
            ref = self.reference(q)
            if ref:
                return ref
        if any(k in ql for k in ("disease", "pest", "camera", "diagnos", "infect", "مرض", "أمراض", "امراض", "آف", "افات", "كاميرا", "تشخيص", "إصابة", "اصابة")):
            return self.plants()
        if any(k in ql for k in ("soil", "ph", "salinity", "fertil", "nutrient", "تربة", "التربة", "ملوحة", "خصوبة", "تسميد", "عناصر")):
            return self.soil()
        if any(k in ql for k in ("sensor", "station", "metos", "حساس", "محطة")):
            return self.sensors()
        if any(k in ql for k in ("irrigat", "water", "ري", "سقي", "مياه", "ماء")):
            return self.water()
        if any(k in ql for k in ("weather", "spray", "rain", "wind", "heat", "طقس", "رش", "مطر", "رياح", "حرارة", "الجو")):
            return self.weather()
        if named:
            return self.field(named[0])
        if any(k in ql for k in ("ndvi", "health", "vegetation", "growth", "stress", "صحة", "نمو", "غطاء", "إجهاد", "اجهاد", "نباتي")):
            return self.vegetation()
        focus = next((f for f in self.s["fields"] if f["focus"]), None)
        if focus and any(k in ql for k in ("this field", "how is", "حال", "هذا الحقل")):
            return self.field(focus)
        return self.today()

    def quick(self, q: str) -> str | None:
        """A question about a crop (sowing, harvest, yield, water, salinity, temperature, pests, a season plan) or a named pest:
        a few lines from the crop table and the pest library, for the region asked about or the farm's own region."""
        from app.services import crops, knowledge

        lang = "ar" if self.ar else "en"
        crop = crops.find(q)
        wants = crops.intents(q)
        ql = q.lower()
        if any(w in ql for w in ("my field", "my farm", "حقلي", "مزرعتي", "حقولي")):
            return None
        region = crops.region_in(q) or self.s.get("region")
        region = None if region == "global" else region
        if crop and wants & {"sow", "harvest", "yield", "water", "salt", "temp", "plan"}:
            return crops.answer(crop, region, lang, wants)
        pid = crops.find_pest(q)
        e = knowledge.get(pid) if pid else None
        short = e and e.get("short_ar" if self.ar else "short_en")
        if short:
            head = crops.PEST_AR.get(e["id"]) if self.ar else None
            return f"**{head or e['title'].split(' (')[0]}**\n{short}"
        if crop and (wants or len(ql.split()) <= 4):
            return crops.answer(crop, region, lang, wants)
        return None

    def reference(self, q: str) -> str | None:
        """A general agronomy question (sowing dates, a pest, salinity…): the knowledge base entry that matches best."""
        from app.services import knowledge

        hits = knowledge.search(q, limit=2, min_score=3)
        if not hits:
            return None
        h = hits[0]
        e = knowledge.get(h["id"]) or {}
        short = e.get("short_ar" if self.ar else "short_en")
        if short:
            from app.services.crops import PEST_AR

            return f"**{(PEST_AR.get(h['id']) if self.ar else None) or h['title'].split(' (')[0]}**\n{short}"
        if self.ar:
            return None  # no Arabic text for this entry: the farm answers below are better than English paragraphs
        first = " ".join(h["text"].split(". ")[:2]).strip()
        return f"**{h['title'].split(' (')[0]}**\n{first}."

    def plants(self) -> str:
        ps = self.s.get("plant_findings") or []
        if not ps:
            return self.t(
                "No plant-camera findings yet. Open the plant camera, photograph a leaf and save the result to its field; I'll follow it here.",
                "لا توجد نتائج من كاميرا النبات بعد. افتح كاميرا النبات وصوّر ورقة واحفظ النتيجة في حقلها، وسأتابعها هنا.",
            )
        lines = [self.t("**Plant camera findings** (on-device model — confirm in the field)", "**نتائج كاميرا النبات** (نموذج على الجهاز — تحقّق في الحقل)")]
        for p in ps[:8]:
            where = f"**{p['field']}** · " if p["field"] else ""
            lines.append(f"- {where}{p['crop']}: {p['condition']} ({p['confidence'] * 100:.0f}%) · {self.day(p['date'])}")
        sick = [p for p in ps if p["condition"].lower() != "healthy"]
        if sick:
            lines.append(self.t("\nOpen each finding for treatment and prevention; products and doses must follow the label.", "\nافتح كل نتيجة لترى العلاج والوقاية؛ المبيدات وجرعاتها حسب الملصق."))
        return "\n".join(lines)

    def soil_maps(self) -> str:
        sm = self.s.get("soil_maps") or []
        lines = [
            self.t(
                "**Soil from OpenLandMap** (global model maps — 250 m soil, 30 m land cover; confirm with a lab sample)",
                "**التربة من OpenLandMap** (خرائط نموذجية عالمية — تربة 250 م، غطاء أرضي 30 م؛ أكّدها بعينة مختبر)",
            )
        ]
        for r in sm[:8]:
            parts = []
            if r.get("ph") is not None:
                parts.append(f"pH {r['ph']}")
            if r.get("soc_g_kg") is not None:
                parts.append(self.t(f"organic carbon {r['soc_g_kg']} g/kg", f"الكربون العضوي {r['soc_g_kg']} غ/كغ"))
            if r.get("sand_pct") is not None:
                parts.append(self.t(f"sand {r['sand_pct']:.0f}%", f"الرمل {r['sand_pct']:.0f}%"))
            if r.get("texture"):
                parts.append(r["texture"])
            if r.get("land_cover"):
                parts.append(self.t(f"land cover {r['land_cover']} ({r['land_cover_year']})", f"الغطاء الأرضي {r['land_cover']} ({r['land_cover_year']})"))
            lines.append(f"- **{r['field']}** · " + ("، " if self.ar else ", ").join(parts))
            if isinstance(r.get("ph"), (int, float)) and r["ph"] > 8.2:
                lines.append(self.t("  alkaline: phosphorus, iron and zinc are less available.", "  قلوية: يقل توفر الفوسفور والحديد والزنك."))
            if isinstance(r.get("sand_pct"), (int, float)) and r["sand_pct"] >= 70:
                lines.append(self.t("  sandy: low water holding — shorter, more frequent irrigations.", "  رملية: احتفاظ ضعيف بالماء — ريّات أقصر وأكثر تكراراً."))
        return "\n".join(lines)

    def soil(self) -> str:
        so = self.s.get("soil") or []
        if not so and self.s.get("soil_maps"):
            return self.soil_maps()
        if not so:
            return self.t(
                "No soil analysis results yet. Create a sampling plan on a field and enter the lab results (pH, EC, organic matter, N-P-K), or attach the lab report here.",
                "لا توجد نتائج تحليل تربة بعد. أنشئ خطة عينات للحقل وأدخل نتائج المختبر (pH، EC، المادة العضوية، NPK)، أو أرفق تقرير المختبر هنا.",
            )
        lines = [self.t("**Soil (average of analysed samples)**", "**التربة (متوسط العينات المحللة)**")]
        for r in so[:8]:
            vals = ", ".join(f"{k} {v}" for k, v in r.items() if k not in ("field", "samples"))
            lines.append(f"- **{r['field']}** · {vals} ({r['samples']} " + self.t("samples)", "عينة)"))
            ph, ec = r.get("ph"), r.get("ec")
            if isinstance(ph, (int, float)) and ph > 8.2:
                lines.append(
                    self.t(
                        "  alkaline: phosphorus, iron and zinc are less available — consider acidifying fertilisers and chelates.",
                        "  قلوية: يقل توفر الفوسفور والحديد والزنك — فكّر في أسمدة حمضية التأثير ومخلبيات.",
                    )
                )
            if isinstance(ec, (int, float)) and ec > 4:
                lines.append(self.t("  saline: plan leaching irrigations and salt-tolerant crops.", "  مالحة: خطط لري الغسيل ومحاصيل تتحمل الملوحة."))
        return "\n".join(lines)

    def sensors(self) -> str:
        st = self.s.get("sensors") or []
        if not st:
            return self.t(
                "No sensor stations connected. Connect FieldClimate (METOS) in Sensors to see live readings here.", "لا توجد محطات حساسات مربوطة. اربط FieldClimate (METOS) من صفحة الحساسات لترى القراءات هنا."
            )
        lines = [self.t("**Sensor stations (latest readings)**", "**محطات الحساسات (آخر القراءات)**")]
        for s in st[:8]:
            vals = ", ".join(f"{k} {v}" for k, v in s.items() if k not in ("station", "field", "last"))
            lines.append(f"- **{s['station']}**" + (f" ({s['field']})" if s["field"] else "") + f": {vals}")
        return "\n".join(lines)

    # -- pieces
    def _ndvi_word(self, v: float | None) -> str:
        """The NDVI class name of the colour standard (the same words as the map legend)."""
        if v is None:
            return self.t("no clear image yet", "لا توجد صورة واضحة بعد")
        from app.services.index_classes import classify

        c = classify("ndvi", v)
        return (c["ar"] if self.ar else c["en"].lower()) if c else ""

    def _drops(self) -> list[dict]:
        return sorted([f for f in self.s["fields"] if (f["ndvi_change"] or 0) <= -0.05], key=lambda f: f["ndvi_change"])

    def today(self) -> str:
        lines = [self.t("**Today on your farm**", "**مزرعتك اليوم**")]
        water = {w["field"]: w for w in self.s["water"] if w["status"] in ("irrigate_now", "irrigate_soon")}
        drops = {f["name"]: f for f in self._drops()}
        for name in list(dict.fromkeys([*drops, *water]))[:5]:
            parts = []
            if name in drops:
                f = drops[name]
                parts.append(
                    self.t(
                        f"NDVI fell {abs(f['ndvi_change']):.2f} to {f['ndvi']:.2f}, check the weak areas, irrigation and pests",
                        f"انخفض NDVI بمقدار {abs(f['ndvi_change']):.2f} إلى {f['ndvi']:.2f}، افحص المناطق الضعيفة والري والآفات",
                    )
                )
            if name in water:
                w = water[name]
                parts.append(
                    self.t(
                        f"{'irrigate now' if w['status'] == 'irrigate_now' else 'irrigate soon'}: root zone at {w['soil_water_pct']:.0f}%, about {w['week_gross_mm']:.0f} mm for the coming days",
                        f"{'اسقِ الآن' if w['status'] == 'irrigate_now' else 'الري قريباً'}: ماء الجذور {w['soil_water_pct']:.0f}%، يحتاج نحو {w['week_gross_mm']:.0f} مم للأيام القادمة",
                    )
                )
            lines.append(f"- **{name}**: " + ("؛ " if self.ar else "; ").join(parts) + ".")
        crit, seen = [], set()
        for a in self.s["alerts"]:
            if a["severity"] not in ("warning", "critical") or a["title"] in seen:
                continue  # the same alert twice (e.g. raised on two days) is one line
            seen.add(a["title"])
            # an irrigation alert for a field already named above says nothing new
            if water and any(n in a["title"] for n in water) and "rrigat" in a["title"]:
                continue
            crit.append(a)
        if crit:
            # alert titles are stored in English; the app's translator renders them in Arabic on screen
            for a in crit[:2]:
                lines.append(f"- {a['title']}")
            if len(crit) > 2:
                n = len(crit) - 2
                lines.append(self.t(f"- {n} more warning{'s' if n != 1 else ''} in the alerts bell.", f"- {n} تحذيرات أخرى في جرس التنبيهات."))
        for o in self.s["planned_work"][:3]:
            lines.append(
                self.t(
                    f"- Planned: {o['kind']} on **{o['field']}**" + (f" ({self.day(o['date'])})" if o["date"] else ""),
                    f"- مخطط: {o['kind']} في **{o['field']}**" + (f" ({self.day(o['date'])})" if o["date"] else ""),
                )
            )
        if len(lines) == 1:
            lines.append(self.t("- Nothing urgent: no vegetation drops, no irrigation due and no warnings.", "- لا شيء عاجل: لا انخفاض في الغطاء النباتي، ولا ري مستحق، ولا تحذيرات."))
        missing = [f["name"] for f in self.s["fields"] if f["ndvi"] is None]
        if missing:
            lines.append(
                self.t(
                    f"\nNo clear satellite image yet for {', '.join(missing[:4])}: run an index analysis to follow them.",
                    f"\nلا توجد صورة قمر صناعي واضحة بعد لـ {', '.join(missing[:4])}: شغّل تحليل المؤشرات لمتابعتها.",
                )
            )
        return "\n".join(lines)

    def _water_line(self, w: dict) -> str:
        st = {"irrigate_now": self.t("irrigate now", "اسقِ الآن"), "irrigate_soon": self.t("irrigate soon", "الري قريباً"), "ok": self.t("enough water", "الماء كافٍ")}.get(w["status"], w["status"])
        return self.t(
            f"- **{w['field']}**: {st}, root zone at {w['soil_water_pct']:.0f}%; about {w['week_gross_mm']:.0f} mm ({w['week_volume_m3']:,.0f} m³) for the next days.",
            f"- **{w['field']}**: {st}، ماء منطقة الجذور {w['soil_water_pct']:.0f}%؛ تحتاج نحو {w['week_gross_mm']:.0f} مم ({w['week_volume_m3']:,.0f} م³) للأيام القادمة.",
        )

    def water(self) -> str:
        if not self.s["water"]:
            return self.t(
                "I can't compute the water balance right now (no irrigated fields set up, or weather is unreachable). Set the irrigation system on a field and log irrigations for accurate advice.",
                "لا أستطيع حساب الموازنة المائية الآن (لا توجد حقول مروية مضبوطة، أو الطقس غير متاح). حدّد نظام الري للحقل وسجّل عمليات الري لنصائح أدق.",
            )
        rows = sorted(self.s["water"], key=lambda w: w["soil_water_pct"] if w["soil_water_pct"] is not None else 999)
        head = self.t("**Irrigation this week** (FAO-56 water balance from the forecast and the crop's NDVI)", "**الري هذا الأسبوع** (موازنة FAO-56 من توقعات الطقس وNDVI المحصول)")
        tail = self.t("\nLog each irrigation in the field's Irrigation tab: the balance refills from what you log.", "\nسجّل كل عملية ري في تبويب الري للحقل: الموازنة تُحدَّث مما تسجّله.")
        return "\n".join([head, *[self._water_line(w) for w in rows], tail])

    def vegetation(self) -> str:
        fs = sorted([f for f in self.s["fields"] if f["ndvi"] is not None], key=lambda f: f["ndvi"])
        if not fs:
            return self.t("No clear satellite images yet. Run an index analysis on your fields first.", "لا توجد صور أقمار صناعية واضحة بعد. شغّل تحليل المؤشرات على حقولك أولاً.")
        lines = [self.t("**Vegetation (latest clear Sentinel-2 image)**", "**الغطاء النباتي (آخر صورة Sentinel-2 واضحة)**")]
        for f in fs[:8]:
            ch = f["ndvi_change"]
            trend = "" if ch is None else (f" ▼{abs(ch):.2f}" if ch < -0.01 else f" ▲{ch:.2f}" if ch > 0.01 else " =")
            lines.append(f"- **{f['name']}** · NDVI {f['ndvi']:.2f}{trend} · {self._ndvi_word(f['ndvi'])} ({self.day(f['ndvi_date'])})")
        if self._drops():
            lines.append(self.t("\nFields with ▼ of 0.05 or more deserve a visit this week.", "\nالحقول التي انخفضت 0.05 أو أكثر تستحق زيارة هذا الأسبوع."))
        return "\n".join(lines)

    def weather(self) -> str:
        w = self.s["weather"]
        if not w:
            return self.t("The forecast isn't available right now. Try again in a moment.", "توقعات الطقس غير متاحة الآن. حاول بعد قليل.")
        lines = [self.t(f"**Weather · {w['place']}**", f"**الطقس · {w['place']}**")]
        for d in w["days"][:3]:
            bits = [f"{(d['tmin'] or 0):.0f}–{(d['tmax'] or 0):.0f}°"]
            if d.get("humidity_pct") is not None:
                bits.append(self.t(f"humidity {d['humidity_pct']}%", f"رطوبة {d['humidity_pct']}%"))
            bits.append(self.t(f"wind {d['wind_max'] or 0:.0f} km/h", f"رياح {d['wind_max'] or 0:.0f} كم/س"))
            if d.get("sun_kwh_m2") is not None:
                bits.append(self.t(f"sun {d['sun_kwh_m2']} kWh/m²", f"إشعاع {d['sun_kwh_m2']} ك.و.س/م²"))
            bits.append(self.t(f"rain {d['rain_mm'] or 0:.1f} mm", f"مطر {d['rain_mm'] or 0:.1f} مم"))
            lines.append(f"{self.day(d['date'], True)}: " + " · ".join(bits))
        if any((d["tmax"] or 0) >= 42 for d in w["days"][:3]):
            lines.append(self.t("Heat ≥42°: irrigate at dawn or night, no spraying at midday.", "حر ≥42°: اسقِ فجراً أو ليلاً، ولا رش وقت الظهر."))
        lines.append(
            self.t(
                f"Spray: {self.day(w['next_spray_window'], True)}" if w["next_spray_window"] else "Spray: no good window in 72 h",
                f"الرش: {self.day(w['next_spray_window'], True)}" if w["next_spray_window"] else "الرش: لا وقت مناسب خلال 72 ساعة",
            )
        )
        return "\n".join(lines)

    def field(self, f: dict) -> str:
        lines = [f"**{f['name']}** · {f['area_ha']} ha" + (f" · {f['crop']}" if f["crop"] else "")]
        if f["ndvi"] is not None:
            ch = f["ndvi_change"]
            trend = "" if ch is None else self.t(f", {'down' if ch < 0 else 'up'} {abs(ch):.2f} from the previous image", f"، {'انخفاض' if ch < 0 else 'ارتفاع'} {abs(ch):.2f} عن الصورة السابقة")
            lines.append(
                self.t(
                    f"- Vegetation: NDVI {f['ndvi']:.2f} ({self._ndvi_word(f['ndvi'])}) on {self.day(f['ndvi_date'])}{trend}.",
                    f"- الغطاء النباتي: NDVI {f['ndvi']:.2f} ({self._ndvi_word(f['ndvi'])}) بتاريخ {self.day(f['ndvi_date'])}{trend}.",
                )
            )
        else:
            lines.append(self.t("- No clear satellite image yet: run an index analysis.", "- لا توجد صورة واضحة بعد: شغّل تحليل المؤشرات."))
        if f["ndmi"] is not None:
            lines.append(
                self.t(f"- Moisture: NDMI {f['ndmi']:.2f}" + (" (possible water stress)." if f["ndmi"] < 0 else "."), f"- الرطوبة: NDMI {f['ndmi']:.2f}" + (" (احتمال إجهاد مائي)." if f["ndmi"] < 0 else "."))
            )
        w = next((w for w in self.s["water"] if w["field"] == f["name"]), None)
        if w:
            lines.append(self._water_line(w))
        if (f["ndvi_change"] or 0) <= -0.05:
            lines.append(
                self.t(
                    "\n**Do next**: visit the weakest zones (open the map in NDVI), check emitters/pivot nozzles and look for pests.",
                    "\n**الخطوة التالية**: زر أضعف المناطق (افتح الخريطة على NDVI)، وافحص النقاطات أو فوهات الرشاش المحوري، وابحث عن الآفات.",
                )
            )
        return "\n".join(lines)


def coverage(db: Session, org_id: uuid.UUID, field_id: uuid.UUID | None) -> list[dict]:
    """What data the Advisor has for a field (or the farm): each source, whether it exists and how recent it is — the
    panel next to the answers, and the honest list of what is missing."""
    from app.models import FieldLayer, Note, Operation, YieldMap, ZoneMap

    def last(q):
        v = db.scalar(q)
        return v.isoformat()[:10] if v is not None else None

    fq = (lambda col: col == field_id) if field_id else (lambda col: col.is_not(None))
    from sqlalchemy import func

    out = [
        ("images", last(select(func.max(IndexObservation.acquired_on)).where(IndexObservation.org_id == org_id, fq(IndexObservation.field_id), IndexObservation.mean.is_not(None)))),
        (
            "soil_lab",
            last(select(func.max(SamplingPlan.created_at)).join(SamplePoint, SamplePoint.plan_id == SamplingPlan.id).where(SamplingPlan.org_id == org_id, fq(SamplingPlan.field_id), SamplePoint.results != {})),
        ),
        ("zones", last(select(func.max(ZoneMap.created_at)).where(ZoneMap.org_id == org_id, fq(ZoneMap.field_id)))),
        ("yield", last(select(func.max(func.coalesce(YieldMap.harvested_on, func.date(YieldMap.created_at)))).where(YieldMap.org_id == org_id, fq(YieldMap.field_id)))),
        ("layers", last(select(func.max(FieldLayer.created_at)).where(FieldLayer.org_id == org_id, fq(FieldLayer.field_id)))),
        ("sensors", last(select(func.max(SensorStation.last_communication)).where(SensorStation.org_id == org_id, fq(SensorStation.field_id)))),
        ("operations", last(select(func.max(func.coalesce(Operation.completed_date, Operation.planned_date))).where(Operation.org_id == org_id, fq(Operation.field_id)))),
        ("notes", last(select(func.max(Note.created_at)).where(Note.org_id == org_id, fq(Note.field_id)))),
    ]
    return [{"key": k, "have": v is not None, "date": v} for k, v in out]

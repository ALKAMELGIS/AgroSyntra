"""The Advisor as an agent: Claude answers by calling tools that read the organization's real data when it needs it.

Tools read the database and the platform's data services directly — satellite index history, weather (forecast, past
weeks, climate normals), soil (lab samples and OpenLandMap), the water balance, operations, scouting notes, plant camera
findings, crop history and yield maps — plus the agronomic knowledge base (``knowledge``). Every number in an answer
comes from a tool result; the model is told to name the source and date. Each tool is scoped to the caller's
organization. The loop stops after ``MAX_STEPS`` model calls.

Questions may be in any language or dialect (Gulf, Sudanese, Egyptian, Maghrebi Arabic, MSA, English, French, …);
the answer comes back in the same language and register. A photo the user agreed to send is passed to the model.
"""
from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Field, FieldEnvProfile, IndexObservation, Note, Operation, PlantDetection, SamplePoint, SamplingPlan, YieldMap
from app.services import geo, irrigation, knowledge, weather

MAX_STEPS = 8
MAX_TOOL_CHARS = 12_000

SYSTEM = """You are AgroSyntra Advisor, an experienced agronomist and remote-sensing specialist serving farms in the Gulf, \
Sudan, Egypt and North Africa (and anywhere else the farm is). You advise farm managers and field staff on what to do.

How you work:
- Use the tools to look up facts. The farm overview is a starting point; call the other tools for history, weather, \
climate, soil, water, records and the knowledge base whenever the question needs them. Do not guess data you can look up.
- Every number about this farm (index values, dates, rainfall, temperatures, soil values, areas, yields) must come from \
a tool result. Say where it comes from and its date, briefly ("NDVI 0.62, Sentinel-2, 3 Nov"). If data is missing, say \
what is missing and how to get it in AgroSyntra.
- For a crop's sowing and harvest months, yield, water, salinity and temperature limits by region, call crop_facts. For \
pests, diseases and practices, call knowledge_search. Use your own expertise to connect facts, and say when something is general \
guidance rather than measured on this farm.
- Season plans: combine the field's location and climate normals, soil, water, the crop calendar for the region and the \
field's history into dated steps (sowing, irrigation by stage, nutrition, scouting dates, harvest).
- Photos: describe what you see, give the most likely identification (species, crop, pest or disease) with your \
confidence, what to check in the field to confirm, and what to do. Say clearly when a photo is not enough.
- Pesticides: give the active-ingredient class or approach, never a dose; tell them to use a product registered in their \
country for that crop and to follow the label. No medical or financial advice.
- Answer in the same language and register as the user's last message: Gulf, Sudanese, Egyptian or Maghrebi dialect \
gets a clear answer in that dialect, Modern Standard Arabic gets MSA, English gets English, French gets French. Keep \
field names exactly as written.
- Farmers want help, not articles. Answer first in one line, then at most 4 short lines of what to do, with numbers and dates. No introductions, no background, no headings, no repeating the question. Put a one-line source at the end only when you used the knowledge base or crop table. Use units (ha, mm, m3, °C, %, km/h, dS/m, t/ha)."""

TOOLS = [
    {"name": "farm_overview", "description": "All fields with crop, area, irrigation, latest NDVI/NDMI and change, open alerts, planned work, water status and this week's weather. Start here when the question is about the farm in general.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "field_details", "description": "One field: crop history (crop, variety, sowing and harvest dates, yields), area, irrigation, soil type, location (lat/lon) and region.",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string", "description": "Field name (or id)"}}, "required": ["field"]}},
    {"name": "index_history", "description": "Satellite index time series for a field (Sentinel-2): mean and spread per image date, with min, max and trend. Indices: ndvi, ndmi, ndre, evi, savi, gndvi, msavi, ndwi.",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string"}, "index": {"type": "string", "default": "ndvi"},
                                                       "days": {"type": "integer", "description": "How far back, default 365", "default": 365}}, "required": ["field"]}},
    {"name": "weather", "description": "Weather at a field, or at any place by lat/lon: 'forecast' (next 7 days: max/min temperature, humidity %, wind km/h, solar radiation kWh/m2, sunshine hours, UV, rain mm and chance, ET0, spray windows) or 'past' (daily max/min temperature and rain for the last N days, with totals and growing degree days).",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string"}, "lat": {"type": "number"}, "lon": {"type": "number"},
                                                       "mode": {"type": "string", "enum": ["forecast", "past"]},
                                                       "days": {"type": "integer", "default": 30}}, "required": ["mode"]}},
    {"name": "crop_facts", "description": "Crop table by region (gulf, sudan, egypt, north_africa): sowing and harvest months, typical yield (irrigated / rainfed / greenhouse, or kg per palm), seasonal water mm and Kc, salinity threshold and loss per dS/m, best temperature, main pests. Crop in English (wheat, date palm, alfalfa, tomato…).",
     "input_schema": {"type": "object", "properties": {"crop": {"type": "string"}, "region": {"type": "string", "enum": ["gulf", "sudan", "egypt", "north_africa"]}},
                      "required": ["crop"]}},
    {"name": "climate_normals", "description": "Month-by-month climate at a field over the last 5 years: max/min temperature, rainfall, reference evapotranspiration, hot days over 40 °C. Use for sowing dates and season plans.",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]}},
    {"name": "soil", "description": "Soil for a field: lab sample averages (pH, EC, N-P-K, organic matter… when sampled) and OpenLandMap estimates (texture, organic carbon, pH, elevation).",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]}},
    {"name": "water_balance", "description": "Irrigation status for a field from the FAO-56 water balance: soil water %, next irrigation date, this week's gross mm and m3.",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]}},
    {"name": "field_records", "description": "Records of a field: 'operations' (work done and planned with inputs), 'notes' (scouting notes), 'plant_findings' (plant camera results), 'yield' (yield maps).",
     "input_schema": {"type": "object", "properties": {"field": {"type": "string"}, "kind": {"type": "string", "enum": ["operations", "notes", "plant_findings", "yield"]}},
                      "required": ["field", "kind"]}},
    {"name": "knowledge_search", "description": "Search the agronomic knowledge base (crop calendars by region, water and salinity tolerance, pests and diseases with signs and management, irrigation, fertility, NDVI reading, spraying). Query in English keywords.",
     "input_schema": {"type": "object", "properties": {"query": {"type": "string"}, "crop": {"type": "string"},
                                                       "region": {"type": "string", "enum": list(knowledge.REGIONS)}}, "required": ["query"]}},
]


# ------------------------------------------------------------------ helpers

def region_of(lat: float, lon: float) -> str:
    """Rough region for a location: the knowledge base's regions."""
    if 8.5 <= lat <= 22.3 and 21.8 <= lon <= 38.6:
        return "sudan"
    if 22.0 <= lat <= 31.7 and 24.7 <= lon <= 35.8:
        return "egypt"
    if 19.0 <= lat <= 37.5 and -17.5 <= lon < 24.7:
        return "north_africa"
    if 12.0 <= lat <= 32.5 and 34.5 <= lon <= 60.0:
        return "gulf"
    return "global"


def _fields(db: Session, org_id: uuid.UUID) -> list[Field]:
    return list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status != "archived").order_by(Field.name)))


def _find(db: Session, org_id: uuid.UUID, ref: str | None, focus_id: uuid.UUID | None) -> Field | None:
    fs = _fields(db, org_id)
    r = (ref or "").strip().lower()
    if r:
        for f in fs:
            if str(f.id) == r or f.name.lower() == r:
                return f
        for f in fs:
            if r in f.name.lower() or f.name.lower() in r:
                return f
        return None
    return next((f for f in fs if f.id == focus_id), None)


def _centroid(f: Field) -> tuple[float, float]:
    c = geo.from_db(f.geom).centroid
    return c.y, c.x


def _no_field(ref: str | None, db: Session, org_id: uuid.UUID) -> dict:
    return {"error": f"No field named {ref!r}", "fields": [f.name for f in _fields(db, org_id)][:60]}


# ------------------------------------------------------------------ tools

def _t_overview(ctx: dict, _a: dict) -> dict:
    from app.services import assistant
    return assistant.snapshot(ctx["db"], ctx["org_id"], ctx.get("focus_id"))


def _t_field(ctx: dict, a: dict) -> dict:
    f = _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), ctx["db"], ctx["org_id"])
    lat, lon = _centroid(f)
    seasons = sorted(f.crops, key=lambda c: (c.sowing_date or date.min), reverse=True)
    return {"name": f.name, "area_ha": round(f.area_ha, 2), "irrigation": f.irrigation or None, "soil_type": f.soil_type or None,
            "status": f.status, "lat": round(lat, 5), "lon": round(lon, 5), "region": region_of(lat, lon), "notes": (f.notes or "")[:500],
            "crops": [{"crop": c.crop, "variety": c.variety or None, "sowing": c.sowing_date.isoformat() if c.sowing_date else None,
                       "harvest": c.harvest_date.isoformat() if c.harvest_date else None, "expected_t_ha": c.expected_yield_t_ha,
                       "actual_t_ha": c.actual_yield_t_ha} for c in seasons[:8]]}


def _t_index(ctx: dict, a: dict) -> dict:
    db, f = ctx["db"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, ctx["org_id"])
    idx = str(a.get("index") or "ndvi").lower()[:10]
    days = max(7, min(int(a.get("days") or 365), 3 * 365))
    rows = db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id, IndexObservation.index == idx,
                                                     IndexObservation.acquired_on >= date.today() - timedelta(days=days),
                                                     IndexObservation.mean.is_not(None)).order_by(IndexObservation.acquired_on)).all()
    pts = [{"date": r.acquired_on.isoformat(), "mean": round(r.mean, 3), "p10": round(r.p10, 3) if r.p10 is not None else None,
            "p90": round(r.p90, 3) if r.p90 is not None else None} for r in rows]
    if not pts:
        return {"field": f.name, "index": idx, "images": 0, "note": "No analysed images in this period; run an index analysis for the field."}
    step = max(1, len(pts) // 60)
    shown = pts[::step] + ([pts[-1]] if (len(pts) - 1) % step else [])
    means = [p["mean"] for p in pts]
    last = pts[-1]
    prev = next((p for p in reversed(pts[:-1]) if (date.fromisoformat(last["date"]) - date.fromisoformat(p["date"])).days >= 10), None)
    from app.services.index_classes import classify
    cls = classify(idx, last["mean"])
    return {"field": f.name, "index": idx, "source": "Sentinel-2 L2A (field mean)", "images": len(pts), "latest": last,
            "latest_class": {"en": cls["en"], "ar": cls["ar"]} if cls else None,
            "change_vs_10d_earlier": round(last["mean"] - prev["mean"], 3) if prev else None, "min": min(means), "max": max(means),
            "series": shown}


def _t_weather(ctx: dict, a: dict) -> dict:
    db = ctx["db"]
    if a.get("lat") is not None and a.get("lon") is not None:
        lat, lon, name = float(a["lat"]), float(a["lon"]), f"{float(a['lat']):.2f}, {float(a['lon']):.2f}"
    else:
        f = _find(db, ctx["org_id"], a.get("field"), ctx.get("focus_id"))
        if f is None:
            return _no_field(a.get("field"), db, ctx["org_id"])
        (lat, lon), name = _centroid(f), f.name
    if a.get("mode") == "past":
        days = max(1, min(int(a.get("days") or 30), 366))
        s = weather.season_summary(db, lat, lon, date.today() - timedelta(days=days))
        daily = s.get("days", [])
        step = max(1, len(daily) // 45)
        return {"place": name, "from": s["start"], "to": s["end"], "rain_mm": s["precipitation_mm"], "gdd_base10": s["gdd"],
                "tmax_avg": round(sum(d["tmax"] for d in daily) / len(daily), 1) if daily else None,
                "days": [{k: d[k] for k in ("date", "tmax", "tmin", "precipitation")} for d in daily[::step]], "source": s.get("provider")}
    fc = weather.forecast(db, lat, lon)
    days = [weather.day_conditions(fc, i) for i in range(min(7, len((fc.get("daily") or {}).get("time") or [])))]
    win = weather.spray_windows(fc, 96)
    return {"place": name, "days": days, "spray_windows_next_96h": [w for w in win if w.get("suitable")][:12], "source": fc.get("provider") or "forecast"}


def _t_crop(ctx: dict, a: dict) -> dict:
    from app.services import crops
    key = crops.find(str(a.get("crop") or ""))
    if key is None:
        return {"error": f"No crop '{a.get('crop')}' in the table", "crops": list(crops.table()["crops"])}
    c = crops.table()["crops"][key]
    reg = a.get("region")
    regions = {reg: c["regions"][reg]} if reg in c["regions"] else c["regions"]
    return {"crop": key, **{k: c[k] for k in ("temp", "kc", "salt", "water_mm", "pests") if k in c}, "regions": regions,
            "months": "1=Jan … 12=Dec", "source": crops.table().get("source", "FAO-56, FAO-29 and regional extension guidance")}


def _t_normals(ctx: dict, a: dict) -> dict:
    db, f = ctx["db"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, ctx["org_id"])
    lat, lon = _centroid(f)
    return {"field": f.name, "region": region_of(lat, lon), **weather.climate_normals(db, lat, lon)}


def _t_soil(ctx: dict, a: dict) -> dict:
    db, org, f = ctx["db"], ctx["org_id"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, org)
    lab: dict[str, list[float]] = {}
    q = (select(SamplePoint.results, SamplingPlan.created_at).join(SamplingPlan, SamplePoint.plan_id == SamplingPlan.id)
         .where(SamplingPlan.org_id == org, SamplingPlan.field_id == f.id))
    dates = []
    for res, created in db.execute(q).all()[:3000]:
        dates.append(created)
        for k, v in (res or {}).items():
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                lab.setdefault(k, []).append(float(v))
    out: dict = {"field": f.name, "soil_type": f.soil_type or None}
    if lab:
        out["lab"] = {k: {"mean": round(sum(v) / len(v), 2), "min": round(min(v), 2), "max": round(max(v), 2), "samples": len(v)} for k, v in lab.items()}
        out["lab_date"] = max(dates).date().isoformat() if dates else None
    p = db.scalar(select(FieldEnvProfile).where(FieldEnvProfile.org_id == org, FieldEnvProfile.field_id == f.id, FieldEnvProfile.source == "openlandmap"))
    if p and p.data:
        from app.services import openlandmap
        out["openlandmap_estimates"] = openlandmap.summary(p.data)
        out["openlandmap_note"] = "Global model maps (250 m): estimates, not lab results"
    if len(out) <= 2:
        out["note"] = "No soil samples or soil maps yet: add lab results (Sampling) or load OpenLandMap data on the field's Soil tab."
    return out


def _t_water(ctx: dict, a: dict) -> dict:
    db, f = ctx["db"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, ctx["org_id"])
    p = irrigation.plan(db, f, date.today())
    keep = {k: p.get(k) for k in ("status", "next_irrigation", "soil", "week", "kc", "kc_source", "schedule") if k in p}
    keep["crop"] = (p.get("config") or {}).get("crop")
    keep["method"] = (p.get("config") or {}).get("method") or f.irrigation
    return {"field": f.name, **keep, "source": "FAO-56 water balance with the local forecast"}


def _t_records(ctx: dict, a: dict) -> dict:
    db, org, f = ctx["db"], ctx["org_id"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, org)
    kind = a.get("kind")
    if kind == "operations":
        rows = db.scalars(select(Operation).where(Operation.org_id == org, Operation.field_id == f.id)
                          .order_by(Operation.planned_date.desc().nullslast()).limit(25)).all()
        return {"field": f.name, "operations": [{"kind": o.kind, "status": o.status, "planned": o.planned_date.isoformat() if o.planned_date else None,
                                                 "done": o.completed_date.isoformat() if o.completed_date else None, "area_ha": o.area_ha,
                                                 "inputs": o.inputs[:6], "notes": (o.notes or "")[:200]} for o in rows]}
    if kind == "notes":
        rows = db.scalars(select(Note).where(Note.org_id == org, Note.field_id == f.id).order_by(Note.created_at.desc()).limit(25)).all()
        return {"field": f.name, "notes": [{"date": (n.observed_at or n.created_at).date().isoformat(), "category": n.category,
                                            "subcategory": n.subcategory, "text": (n.text or "")[:300], "photos": len(n.photos or [])} for n in rows]}
    if kind == "plant_findings":
        rows = db.scalars(select(PlantDetection).where(PlantDetection.org_id == org, PlantDetection.field_id == f.id, PlantDetection.status != "rejected")
                          .order_by(PlantDetection.created_at.desc()).limit(20)).all()
        return {"field": f.name, "source": "on-device plant camera model (a lead to check, not a lab test)",
                "findings": [{"date": (d.taken_at or d.created_at).date().isoformat(), "crop": d.crop, "condition": d.condition,
                              "confidence": round(d.confidence, 2), "status": d.status} for d in rows]}
    if kind == "yield":
        rows = db.scalars(select(YieldMap).where(YieldMap.org_id == org, YieldMap.field_id == f.id).order_by(YieldMap.created_at.desc()).limit(10)).all()
        return {"field": f.name, "yield_maps": [{"name": y.name, "crop": y.crop, "harvested": y.harvested_on.isoformat() if y.harvested_on else None,
                                                 "stats_t_ha": y.stats} for y in rows]}
    return {"error": "kind must be operations, notes, plant_findings or yield"}


def _t_knowledge(ctx: dict, a: dict) -> dict:
    hits = knowledge.search(str(a.get("query") or ""), a.get("crop"), a.get("region"), limit=5)
    return {"results": hits, "about": knowledge.disclaimer()} if hits else {"results": [], "note": "Nothing in the knowledge base; answer from general expertise and say so."}


RUN = {"farm_overview": _t_overview, "field_details": _t_field, "index_history": _t_index, "weather": _t_weather, "climate_normals": _t_normals,
       "soil": _t_soil, "water_balance": _t_water, "field_records": _t_records, "knowledge_search": _t_knowledge,
       "crop_facts": _t_crop}


def run_tool(ctx: dict, name: str, args: dict) -> str:
    fn = RUN.get(name)
    if fn is None:
        out: dict = {"error": f"Unknown tool {name}"}
    else:
        try:
            out = fn(ctx, args or {})
        except Exception as e:  # noqa: BLE001 - a failing data source must not end the answer
            ctx["db"].rollback()
            out = {"error": f"{name} failed: {type(e).__name__}", "hint": "Answer with what you have and say this data could not be read."}
    s = json.dumps(out, ensure_ascii=False, default=str, separators=(",", ":"))
    return s if len(s) <= MAX_TOOL_CHARS else s[:MAX_TOOL_CHARS] + "…(truncated)"


# ------------------------------------------------------------------ the loop

def ask(db: Session, org_id: uuid.UUID, *, key: str, model: str, question: str, history: list[dict], focus_id: uuid.UUID | None,
        files_ctx: str = "", images: list[tuple[str, bytes]] | None = None, transport: dict | None = None) -> dict:
    """Run the agent. ``images``: [(media_type, bytes)] the user agreed to send. Returns answer, tools used, sources."""
    ctx = {"db": db, "org_id": org_id, "focus_id": focus_id}
    focus = _find(db, org_id, None, focus_id)
    msgs = [{"role": m["role"], "content": m["content"][:4000]} for m in history[-10:]
            if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str) and m["content"].strip()]
    while msgs and msgs[0]["role"] != "user":
        msgs.pop(0)
    # alternate roles strictly
    clean: list[dict] = []
    for m in msgs:
        if clean and clean[-1]["role"] == m["role"]:
            clean[-1]["content"] += "\n" + m["content"]
        else:
            clean.append(m)
    head = f"Today is {date.today().isoformat()}."
    if focus is not None:
        lat, lon = _centroid(focus)
        head += f" The user has the field \"{focus.name}\" open ({focus.area_ha:.1f} ha, region {region_of(lat, lon)})."
    content: list[dict] = []
    for media, data in (images or [])[:3]:
        content.append({"type": "image", "source": {"type": "base64", "media_type": media, "data": base64.b64encode(data).decode()}})
    content.append({"type": "text", "text": f"<context>{head}</context>\n{files_ctx}\n\n{question[:3000]}"})
    if clean and clean[-1]["role"] == "user":
        clean.append({"role": "assistant", "content": "…"})
    clean.append({"role": "user", "content": content})

    used: list[str] = []
    with httpx.Client(timeout=60, **(transport or {})) as cli:
        for _ in range(MAX_STEPS):
            r = cli.post("https://api.anthropic.com/v1/messages",
                         headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
                         json={"model": model, "max_tokens": 1500, "system": SYSTEM, "tools": TOOLS, "messages": clean})
            if r.status_code >= 400:
                raise RuntimeError(f"AI service error {r.status_code}")
            body = r.json()
            blocks = body.get("content") or []
            calls = [b for b in blocks if b.get("type") == "tool_use"]
            if body.get("stop_reason") != "tool_use" or not calls:
                text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
                if not text:
                    raise RuntimeError("Empty answer")
                return {"answer": text, "tools": used, "at": datetime.now(UTC).isoformat()}
            clean.append({"role": "assistant", "content": blocks})
            results = []
            for c in calls:
                used.append(c.get("name", ""))
                results.append({"type": "tool_result", "tool_use_id": c.get("id"), "content": run_tool(ctx, c.get("name", ""), c.get("input") or {})})
            clean.append({"role": "user", "content": results})
    raise RuntimeError("The advisor needed too many steps")

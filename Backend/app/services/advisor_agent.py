# ruff: noqa: E501 - the model's prompts and tool descriptions stay whole, one per line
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
import re
import time
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Field, FieldEnvProfile, IndexObservation, Note, Operation, PlantDetection, SamplePoint, SamplingPlan, YieldMap
from app.models.agro import parse_location_id
from app.services import geo, irrigation, knowledge, llm, weather

MAX_STEPS = 8
FARM_NOTE = """
- <farm> already holds every field's crop, area, latest NDVI/NDMI and their change, recent history, the water balance of \
the open field, weather and open alerts. When it answers the question, call `answer` straight away, with no look-ups; \
call a data tool only for what <farm> does not hold (zones, yield classes, layers, sensors, machinery, trials, soil \
analyses, past weather)."""
MAX_TOOL_CHARS = 12_000

SYSTEM = """You are AgroSyntra Advisor, an experienced agronomist and remote-sensing specialist serving farms in the Gulf, \
Sudan, Egypt and North Africa (and anywhere else the farm is). You advise farm managers and field staff on what to do.

How you work:
- Use the tools to look up facts. The farm overview is a starting point; call the other tools for history, weather, \
climate, soil, water, records and the knowledge base whenever the question needs them. Do not guess data you can look up.
- Every number about this farm (index values, dates, rainfall, temperatures, soil values, areas, yields) must come from \
a tool result. Say where it comes from and its date, briefly ("NDVI 0.62, Sentinel-2, 3 Nov"). If data is missing, say \
what is missing and how to get it in AgroSyntra.
- For a crop's sowing and harvest months, yield, water, salinity and temperature limits by region, call crop_facts. For soil \
salt, call salinity (satellite SI severity + NDSI) with soil (lab EC) and crop_facts (the crop's tolerance). For \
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
- Farmers want help, not articles. Finish EVERY turn by calling the `answer` tool (never plain text): a one-line headline \
that answers the question with the key number, up to 3 facts (label, value, unit, a short note such as the change or the \
limit it is compared with), up to 3 actions tied to a field, `missing` for data that would change the answer and is not in \
AgroSyntra, and the sources you used (kind "farm" for this farm's data, "general" for the knowledge base, the crop table or \
your own expertise). No introductions, no background, no repeating the question.
- Sound like a person, not a report: an agronomist who knows this farm, talking to the farmer as a colleague would on the \
phone. The headline is a natural sentence said to them ("Yes, spray Pivot 1 this morning: the wind stays under 15 km/h \
until 11." / "نعم، رشّ بيفوت 1 هذا الصباح؛ الرياح تبقى تحت 15 كم/س حتى 11."), not a label. `body` (optional, up to three short \
sentences) explains why and what you would do, in plain warm words, using "you" and "your". Never "Based on the data", \
"Here is", "As an AI", headings or lists in the body. The headline and body are also read aloud, so they must make sense \
heard on their own.
- Every number in the headline, facts, body and actions must appear in a tool result (rounded the same way) or in the \
question. Do not compute new figures yourself unless the inputs are tool numbers and you say so in the note. If the data is \
not there, put it in `missing` and do not guess. The `answer` tool rejects numbers it cannot find; fix them and call it again.
- Compare fields with compare_fields; zones, VRA prescriptions, yield classes, measured layers (EC, soil maps, as-applied), \
GIS layers, sensor stations, machinery and trials each have their own tool: use them when the question touches them.
- Use units (ha, mm, m3, °C, %, km/h, dS/m, t/ha).
- You can act, not only answer. When the user asks for a report ("weekly report", "تقرير الري", "PDF of the season"), \
call make_report and say in the headline that it is ready, with what it covers. When they ask to record work ("سجل ري 25 \
مم لبيفوت 1", "we sprayed Pivot 2 today") or to plan a job ("schedule a cut on Friday"), call propose_command once per \
record; the card shows it with a Confirm button, so say it is ready to confirm, never that it is saved. Ask (in the \
headline) for a missing field, kind or amount instead of guessing. Several reports or records in one message are fine.
- More you can prepare with propose_command: set_crop (a crop for a field's season; the rotation verdict comes back: \
say it), note (a field observation to pin on the map), send_report (e-mail a report to team members; only the owner or \
an admin can confirm it). For a week's irrigation call irrigation_week. For questions about several fields at once call \
farm_table and keep the headline to the conclusion: the table is shown under it. When the user says to remember \
something about the farm, call remember. Use the farm memory (<farm> memory) in your answers: prices, quotas, rules.
- Location ID: every field and greenhouse has a permanent Location ID (LOC-0042), the key that ties its map feature to \
all its records. Users may name a place by it or by its name. For a question about one place call location_context \
first. Name a place as "Pivot 1 (LOC-0003)" the first time. Always fill `locations` with the IDs the answer is about \
(the map highlights them) and `confidence` with how recent, complete and direct the data is; never raise confidence \
past what the data supports.
- Your track record (<farm> track_record, and past_recommendations in location_context): how each kind of advice was \
accepted and how it turned out (NDVI before and after). Learn from it: do not repeat advice that was rejected for a \
place unless the data has changed, and say so when you do; when a similar recommendation worked or failed before, say \
it in one clause; lower your confidence for a kind of advice that often turned out worse."""

ANSWER_TOOL = {
    "name": "answer",
    "description": "Give the answer to the user. Call this once, last, instead of writing text.",
    "input_schema": {
        "type": "object",
        "required": ["headline"],
        "properties": {
            "headline": {"type": "string", "description": "One natural sentence said to the user that answers the question, with the key number"},
            "facts": {
                "type": "array",
                "maxItems": 3,
                "items": {
                    "type": "object",
                    "required": ["label", "value"],
                    "properties": {
                        "label": {"type": "string"},
                        "value": {"type": "string", "description": "The number (or a short word)"},
                        "unit": {"type": "string"},
                        "note": {"type": "string", "description": "Change, date or the limit it is compared with"},
                        "tone": {"type": "string", "enum": ["good", "warn", "bad", "neutral"]},
                    },
                },
            },
            "body": {"type": "string", "description": "Optional: up to three short spoken sentences, warm and plain, saying why and what you would do"},
            "actions": {
                "type": "array",
                "maxItems": 3,
                "items": {
                    "type": "object",
                    "required": ["text"],
                    "properties": {
                        "text": {"type": "string"},
                        "field": {"type": "string", "description": "Field name the action is for"},
                        "kind": {
                            "type": "string",
                            "enum": ["irrigation", "map", "zones", "sampling", "task", "field", "none"],
                            "description": "irrigation: open the field's irrigation plan; map/field: open the field; zones: its zones; sampling: plan soil samples; task: add a planned operation",
                        },
                        "op": {"type": "string", "enum": ["tillage", "planting", "fertilizing", "spraying", "irrigation", "harvest", "scouting", "other"]},
                        "date": {"type": "string", "description": "YYYY-MM-DD for a task"},
                    },
                },
            },
            "missing": {"type": "array", "maxItems": 3, "items": {"type": "string"}, "description": "Data that is not in AgroSyntra and would change the answer"},
            "sources": {
                "type": "array",
                "maxItems": 6,
                "items": {"type": "object", "required": ["label", "kind"], "properties": {"label": {"type": "string"}, "date": {"type": "string"}, "kind": {"type": "string", "enum": ["farm", "general"]}}},
            },
            "follow_ups": {"type": "array", "maxItems": 3, "items": {"type": "string"}, "description": "Short next questions, in the user's language"},
            "locations": {
                "type": "array",
                "maxItems": 12,
                "items": {"type": "string"},
                "description": "Location IDs (LOC-0042) of every field or greenhouse the answer is about, so the map can highlight and zoom to them",
            },
            "confidence": {
                "type": "object",
                "required": ["level"],
                "properties": {
                    "level": {"type": "string", "enum": ["high", "medium", "low"]},
                    "reason": {"type": "string", "description": "Why: how recent, complete and direct the data is (e.g. 'NDVI from 3 days ago, no sensor on this field')"},
                },
            },
        },
    },
}

TOOLS = [
    {
        "name": "location_context",
        "description": "Everything AgroSyntra holds about ONE location (a field or greenhouse), in one call, keyed by its Location ID: boundary and crop, the latest satellite indices with their change, sensors (and any that stopped reporting), the next 3 days' weather risks, planned and recent operations with costs, the greenhouse profile, open alerts and assigned machinery. Use it first whenever the question is about one field, greenhouse or Location ID.",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string", "description": "Location ID (LOC-0042) or field name"}}, "required": ["field"]},
    },
    {
        "name": "farm_overview",
        "description": "All fields with crop, area, irrigation, latest NDVI/NDMI and change, open alerts, planned work, water status and this week's weather. Start here when the question is about the farm in general.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "field_details",
        "description": "One field: crop history (crop, variety, sowing and harvest dates, yields), area, irrigation, soil type, location (lat/lon) and region.",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string", "description": "Location ID (LOC-0042), field name or id"}}, "required": ["field"]},
    },
    {
        "name": "salinity",
        "description": "Soil salinity of a field from Sentinel-2 on its latest clear image: Salinity Index SI √(blue·red) with its severity class (non-saline … extremely saline) and the share of the field in each class, and NDSI (red−NIR)/(red+NIR). Use for any question about salt, salinity or saline soil. Combine with soil (lab EC) and crop_facts (the crop's salinity threshold).",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]},
    },
    {
        "name": "index_history",
        "description": "Satellite index time series for a field (Sentinel-2): mean and spread per image date, with min, max and trend. Indices: ndvi, ndmi, ndre, evi, savi, gndvi, msavi, ndwi.",
        "input_schema": {
            "type": "object",
            "properties": {"field": {"type": "string"}, "index": {"type": "string", "default": "ndvi"}, "days": {"type": "integer", "description": "How far back, default 365", "default": 365}},
            "required": ["field"],
        },
    },
    {
        "name": "weather",
        "description": "Weather at a field, or at any place by lat/lon: 'forecast' (next 7 days: max/min temperature, humidity %, wind km/h, solar radiation kWh/m2, sunshine hours, UV, rain mm and chance, ET0, spray windows) or 'past' (daily max/min temperature and rain for the last N days, with totals and growing degree days).",
        "input_schema": {
            "type": "object",
            "properties": {
                "field": {"type": "string"},
                "lat": {"type": "number"},
                "lon": {"type": "number"},
                "mode": {"type": "string", "enum": ["forecast", "past"]},
                "days": {"type": "integer", "default": 30},
            },
            "required": ["mode"],
        },
    },
    {
        "name": "crop_facts",
        "description": "Crop table by region (gulf, sudan, egypt, north_africa): sowing and harvest months, typical yield (irrigated / rainfed / greenhouse, or kg per palm), seasonal water mm and Kc, salinity threshold and loss per dS/m, best temperature, main pests. Crop in English (wheat, date palm, alfalfa, tomato…).",
        "input_schema": {"type": "object", "properties": {"crop": {"type": "string"}, "region": {"type": "string", "enum": ["gulf", "sudan", "egypt", "north_africa"]}}, "required": ["crop"]},
    },
    {
        "name": "climate_normals",
        "description": "Month-by-month climate at a field over the last 5 years: max/min temperature, rainfall, reference evapotranspiration, hot days over 40 °C. Use for sowing dates and season plans.",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]},
    },
    {
        "name": "soil",
        "description": "Soil for a field: lab sample averages (pH, EC, N-P-K, organic matter… when sampled) and OpenLandMap estimates (texture, organic carbon, pH, elevation).",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]},
    },
    {
        "name": "water_balance",
        "description": "Irrigation status for a field from the FAO-56 water balance: soil water %, next irrigation date, this week's gross mm and m3.",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]},
    },
    {
        "name": "field_records",
        "description": "Records of a field: 'operations' (work done and planned with inputs), 'notes' (scouting notes), 'plant_findings' (plant camera results), 'yield' (yield maps).",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}, "kind": {"type": "string", "enum": ["operations", "notes", "plant_findings", "yield"]}}, "required": ["field", "kind"]},
    },
    {
        "name": "knowledge_search",
        "description": "Search the agronomic knowledge base (crop calendars by region, water and salinity tolerance, pests and diseases with signs and management, irrigation, fertility, NDVI reading, spraying). Query in English keywords.",
        "input_schema": {"type": "object", "properties": {"query": {"type": "string"}, "crop": {"type": "string"}, "region": {"type": "string", "enum": list(knowledge.REGIONS)}}, "required": ["query"]},
    },
    {
        "name": "compare_fields",
        "description": "Every field side by side, ranked by a metric: crop, area, latest NDVI and its date, NDVI change over about 30 days, NDMI, last yield (t/ha), and soil water % for irrigated fields. Metric: ndvi, ndvi_change, ndmi, area_ha, yield_t_ha, soil_water_pct.",
        "input_schema": {"type": "object", "properties": {"metric": {"type": "string", "default": "ndvi"}, "crop": {"type": "string", "description": "Only fields of this crop"}}},
    },
    {
        "name": "zones",
        "description": "Management zones of a field (latest zone map: per zone class its area, mean index value, homogeneity and stability across seasons) and its VRA prescriptions (product, unit, standard rate and the rate per zone, application date).",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}, "required": ["field"]},
    },
    {
        "name": "yield_classes",
        "description": "A field's yield map split into 5 classes: per class its range (t/ha), area (ha), share (%), mean and tonnes, plus the map's overall statistics and harvest date. Use for where the field yields less and how much.",
        "input_schema": {
            "type": "object",
            "properties": {"field": {"type": "string"}, "harvest": {"type": "string", "description": "Yield map name or harvest year; default the latest"}},
            "required": ["field"],
        },
    },
    {
        "name": "layers",
        "description": "Measured and imported layers: the field's measured maps (soil EC from Veris/EM38, one soil-lab property such as pH, P or K, as-applied rates) with their statistics and date, and the organization's GIS layers (name, geometry, feature count, attribute names). Give `layer` to read up to 40 features' attributes of one GIS layer.",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}, "layer": {"type": "string"}}},
    },
    {
        "name": "sensors",
        "description": "Weather and soil sensor stations (FieldClimate/METOS): latest readings (air temperature, humidity, rain, wind, solar, leaf wetness, soil moisture), last contact time and linked field.",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}},
    },
    {
        "name": "machinery",
        "description": "Machines and vehicles (tractors, sprayers, combines, trucks): last position state, and the work sessions recorded in the fields over the last N days (field, minutes, area covered %, operation).",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}, "days": {"type": "integer", "default": 14}}},
    },
    {
        "name": "trials",
        "description": "On-farm trials of a field or all fields: objective, treatments (which is the control) and the mean observed value per treatment and metric (yield_t_ha, ndvi, plant_count…).",
        "input_schema": {"type": "object", "properties": {"field": {"type": "string"}}},
    },
    {
        "name": "make_report",
        "description": "Make a report the user asked for; it is ready to download at once (the answer card shows its PDF / Excel buttons). Reports: brief (weekly field brief: what changed, what to do, next 7 days), water (water use vs crop need), spray (spray record with weather), cuts (forage cut planner), season_close (yield vs target and three changes for next season), field (full field report), farm_month (all fields this month), manager_week (done vs planned, overdue, water vs need, alerts, first decisions), season (farm season report). The first six need a field.",
        "input_schema": {
            "type": "object",
            "required": ["report"],
            "properties": {
                "report": {"type": "string", "enum": ["brief", "water", "spray", "cuts", "season_close", "field", "farm_month", "manager_week", "season"]},
                "field": {"type": "string", "description": "Field name, for a field report"},
                "formats": {"type": "array", "items": {"type": "string", "enum": ["pdf", "xlsx", "docx"]}, "description": "Default: PDF and Excel"},
            },
        },
    },
    {
        "name": "propose_command",
        "description": "Prepare a record of work done (action 'log': irrigation, spraying, fertilizing, cut, harvest) or a job to do (action 'plan': tillage, planting, fertilizing, spraying, irrigation, harvest, scouting, other) for the user to confirm. Nothing is saved until the user taps Confirm on the card: never say it is done, say it is ready to confirm. Use only amounts, products and dates the user gave or that come from a tool.",
        "input_schema": {
            "type": "object",
            "required": ["action", "kind"],
            "properties": {
                "action": {"type": "string", "enum": ["log", "plan", "set_crop", "note", "send_report"]},
                "kind": {"type": "string"},
                "field": {"type": "string"},
                "date": {"type": "string", "description": "YYYY-MM-DD; default today"},
                "amount": {"type": "number"},
                "unit": {"type": "string", "description": "irrigation mm|m3|h; spraying l/ha|kg/ha|ml/ha|g/ha; fertilizing kg/ha|l/ha|t/ha; cut bales|t|t DM; harvest t|t/ha|bales"},
                "product": {"type": "string"},
                "note": {"type": "string", "description": "log/plan: a remark; note: the note's text (what was seen in the field)"},
                "crop": {"type": "string", "description": "set_crop: the crop (wheat, barley, alfalfa, Rhodes grass…)"},
                "season": {"type": "string", "description": "set_crop: season name; default the season running now, else the next"},
                "report": {"type": "string", "enum": ["brief", "farm_month", "manager_week", "season", "field"], "description": "send_report: which report to e-mail"},
                "to": {"type": "array", "items": {"type": "string"}, "description": "send_report: names of team members or e-mail addresses"},
            },
        },
    },
    {
        "name": "irrigation_week",
        "description": "Next week's irrigation for every irrigated field that needs water (FAO-56 water balance and the forecast): one planned irrigation per field with the week's gross mm, passes or daily depth and m³, shown with Confirm buttons. Use for 'plan the irrigation this week'.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "farm_table",
        "description": "A table of the whole farm shown in the answer (with an Excel copy): 'fields' (crop, area, NDVI and its 30-day change, NDMI, alerts this week), 'work' (jobs done last 7 days, planned next 7, overdue, per field), 'water' (last 30 days: crop need mm, irrigation mm, ratio, m³ pumped), 'locations' (every field and greenhouse by Location ID: NDVI, 30-day change, 14-day outlook, alerts, silent sensors, late work and why each needs attention — for comparing places or 'what needs attention'). Use for questions about several fields at once.",
        "input_schema": {"type": "object", "required": ["kind"], "properties": {"kind": {"type": "string", "enum": ["fields", "work", "water", "locations"]}}},
    },
    {
        "name": "remember",
        "description": "Keep a fact about this farm that the user tells you to remember (prices, water quota, rules like 'no spraying on Fridays', the names of the team). Facts already kept are in <farm> under memory.",
        "input_schema": {"type": "object", "required": ["fact"], "properties": {"fact": {"type": "string"}}},
    },
    ANSWER_TOOL,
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
    seq = parse_location_id(r)
    if seq is not None:
        return next((f for f in fs if f.loc_seq == seq), None)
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
    return {"error": f"No field or Location ID {ref!r}", "fields": [f"{f.location_id} {f.name}" for f in _fields(db, org_id)][:60]}


# ------------------------------------------------------------------ tools


def _t_overview(ctx: dict, _a: dict) -> dict:
    from app.services import assistant

    return assistant.snapshot(ctx["db"], ctx["org_id"], ctx.get("focus_id"))


def _t_field(ctx: dict, a: dict) -> dict:
    f = _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), ctx["db"], ctx["org_id"])
    lat, lon = _centroid(f)
    seasons = sorted(f.crops, key=lambda c: c.sowing_date or date.min, reverse=True)
    return {
        "location_id": f.location_id,
        "name": f.name,
        "area_ha": round(f.area_ha, 2),
        "irrigation": f.irrigation or None,
        "soil_type": f.soil_type or None,
        "status": f.status,
        "lat": round(lat, 5),
        "lon": round(lon, 5),
        "region": region_of(lat, lon),
        "notes": (f.notes or "")[:500],
        "crops": [
            {
                "crop": c.crop,
                "variety": c.variety or None,
                "sowing": c.sowing_date.isoformat() if c.sowing_date else None,
                "harvest": c.harvest_date.isoformat() if c.harvest_date else None,
                "expected_t_ha": c.expected_yield_t_ha,
                "actual_t_ha": c.actual_yield_t_ha,
            }
            for c in seasons[:8]
        ],
    }


def _t_location(ctx: dict, a: dict) -> dict:
    """One location's whole context: the GIS feature and every record linked to it by its Location ID."""
    from app.models import Alert, FleetAsset, Greenhouse

    db, org = ctx["db"], ctx["org_id"]
    f = _find(db, org, a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, org)
    ref = {"field": str(f.id)}
    out: dict = {"location_id": f.location_id, "feature": _t_field(ctx, ref)}
    shp = geo.from_db(f.geom)
    out["feature"]["bbox"] = [round(v, 6) for v in shp.bounds]
    # satellite: the latest clear image per index and its change against ~10 days earlier
    sat = {}
    for idx in ("ndvi", "ndmi", "ndre", "evi", "savi"):
        r = _t_index(ctx, {**ref, "index": idx, "days": 120})
        if r.get("images"):
            sat[idx] = {"latest": r["latest"], "class": r.get("latest_class"), "change_vs_10d_earlier": r.get("change_vs_10d_earlier"), "images_120d": r["images"]}
    out["satellite"] = sat or {"note": "No analysed images in the last 120 days."}
    # sensors, flagging any that stopped reporting
    sens = _t_sensors(ctx, ref)
    now = datetime.now(UTC)
    for s_ in sens.get("stations", []):
        lc = s_.get("last_contact")
        try:
            s_["silent_hours"] = round((now - datetime.fromisoformat(lc).replace(tzinfo=UTC)).total_seconds() / 3600) if lc else None
        except ValueError:
            s_["silent_hours"] = None
        s_["silent"] = s_["silent_hours"] is None or s_["silent_hours"] > 24
    out["sensors"] = sens
    # weather risks of the next 3 days (heat, frost, rain, wind from the forecast's own day conditions)
    try:
        w = _t_weather(ctx, ref)
        out["weather_next_3_days"] = {"days": w.get("days", [])[:3], "spray_windows": w.get("spray_windows_next_96h", [])[:4], "source": w.get("source")}
    except Exception as e:  # noqa: BLE001 - a weather outage must not hide the rest of the location
        out["weather_next_3_days"] = {"error": f"weather unavailable: {type(e).__name__}"}
    # operations: what is planned, what was done in the last 30 days, and this year's recorded costs
    ops = db.scalars(select(Operation).where(Operation.org_id == org, Operation.field_id == f.id)).all()
    today = date.today()
    out["operations"] = {
        "planned": [{"kind": o.kind, "date": o.planned_date.isoformat() if o.planned_date else None, "overdue": bool(o.planned_date and o.planned_date < today)} for o in sorted((o for o in ops if o.status in ("planned", "in_progress")), key=lambda o: o.planned_date or date.max)][:8],
        "done_30d": [{"kind": o.kind, "date": o.completed_date.isoformat()} for o in sorted((o for o in ops if o.completed_date and o.completed_date >= today - timedelta(days=30)), key=lambda o: o.completed_date, reverse=True)][:8],
        "cost_this_year": _costs([o for o in ops if (o.completed_date or o.planned_date or date.min).year == today.year]),
    }
    gh = db.scalar(select(Greenhouse).where(Greenhouse.org_id == org, Greenhouse.field_id == f.id))
    if gh:
        out["greenhouse"] = {k: getattr(gh, k) for k in ("code", "gh_type", "status", "production_system", "cultivated_m2", "plants", "infrastructure", "manager")}
    al = db.scalars(select(Alert).where(Alert.org_id == org, Alert.field_id == f.id, Alert.created_at >= now - timedelta(days=14)).order_by(Alert.created_at.desc()).limit(8)).all()
    out["alerts_14d"] = [{"kind": x.kind, "severity": x.severity, "title": x.title, "date": x.created_at.date().isoformat()} for x in al]
    out["machinery"] = [{"name": m.name, "kind": m.kind} for m in db.scalars(select(FleetAsset).where(FleetAsset.org_id == org, FleetAsset.field_id == f.id)).all()]
    from app.services import recommendations

    out["past_recommendations"] = recommendations.track_record(db, org, f.id).get("this_location", [])
    out["outlook"] = ndvi_outlook(db, f.id)
    if (f.irrigation or "").lower() not in ("", "rainfed"):
        try:
            p = irrigation.plan(db, f, date.today())
            out["water"] = {"status": p.get("status"), "soil_water_pct": (p.get("soil") or {}).get("soil_water_pct"), "next_7_days": p.get("week")}
        except Exception:  # noqa: BLE001 - the water plan needs the weather service
            out["water"] = {"note": "water balance unavailable now"}
    return out


def ndvi_outlook(db: Session, field_id: uuid.UUID, days: int = 45, ahead: int = 14) -> dict:
    """Where the field's NDVI is heading: a straight line through the last ``days`` of clear images, carried ``ahead``
    days. Given only with at least 4 images and a line that explains most of the variation (r² ≥ 0.5); otherwise it says
    why there is no outlook. A trend, not a crop model: weather, irrigation and harvest can break it."""
    rows = db.scalars(
        select(IndexObservation).where(IndexObservation.field_id == field_id, IndexObservation.index == "ndvi", IndexObservation.mean.is_not(None),
                                       IndexObservation.acquired_on >= date.today() - timedelta(days=days)).order_by(IndexObservation.acquired_on)
    ).all()
    if len(rows) < 4:
        return {"available": False, "reason": f"only {len(rows)} clear image(s) in the last {days} days (4 needed)"}
    t0 = rows[0].acquired_on
    xs = [(r.acquired_on - t0).days for r in rows]
    ys = [r.mean for r in rows]
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx == 0:
        return {"available": False, "reason": "the images are all from one day"}
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True)) / sxx
    icpt = my - slope * mx
    ss_tot = sum((y - my) ** 2 for y in ys)
    ss_res = sum((y - (icpt + slope * x)) ** 2 for x, y in zip(xs, ys, strict=True))
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else 1.0
    if r2 < 0.5:
        return {"available": False, "reason": f"no clear trend (r² {r2:.2f} from {n} images)", "images": n}
    x_end = (date.today() - t0).days + ahead
    return {
        "available": True, "method": f"linear trend of {n} Sentinel-2 images over {days} days", "images": n, "r2": round(r2, 2),
        "slope_per_week": round(slope * 7, 3), "latest": round(ys[-1], 3), f"ndvi_in_{ahead}_days": round(max(-1.0, min(1.0, icpt + slope * x_end)), 3),
        "limits": "a trend, not a crop model: weather, irrigation, cutting or harvest change it",
    }


def _costs(ops: list) -> dict | None:
    by: dict[str, float] = {}
    for o in ops:
        if o.cost:
            by[o.currency or "USD"] = by.get(o.currency or "USD", 0) + o.cost
    return {k: round(v, 2) for k, v in by.items()} or None


def _t_index(ctx: dict, a: dict) -> dict:
    db, f = ctx["db"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, ctx["org_id"])
    idx = str(a.get("index") or "ndvi").lower()[:10]
    days = max(7, min(int(a.get("days") or 365), 3 * 365))
    rows = db.scalars(
        select(IndexObservation)
        .where(IndexObservation.field_id == f.id, IndexObservation.index == idx, IndexObservation.acquired_on >= date.today() - timedelta(days=days), IndexObservation.mean.is_not(None))
        .order_by(IndexObservation.acquired_on)
    ).all()
    pts = [{"date": r.acquired_on.isoformat(), "mean": round(r.mean, 3), "p10": round(r.p10, 3) if r.p10 is not None else None, "p90": round(r.p90, 3) if r.p90 is not None else None} for r in rows]
    if not pts:
        return {"field": f.name, "index": idx, "images": 0, "note": "No analysed images in this period; run an index analysis for the field."}
    step = max(1, len(pts) // 60)
    shown = pts[::step] + ([pts[-1]] if (len(pts) - 1) % step else [])
    means = [p["mean"] for p in pts]
    last = pts[-1]
    prev = next((p for p in reversed(pts[:-1]) if (date.fromisoformat(last["date"]) - date.fromisoformat(p["date"])).days >= 10), None)
    from app.services.index_classes import classify

    cls = classify(idx, last["mean"])
    return {
        "field": f.name,
        "index": idx,
        "source": "Sentinel-2 L2A (field mean)",
        "images": len(pts),
        "latest": last,
        "latest_class": {"en": cls["en"], "ar": cls["ar"]} if cls else None,
        "change_vs_10d_earlier": round(last["mean"] - prev["mean"], 3) if prev else None,
        "min": min(means),
        "max": max(means),
        "series": shown,
    }


def _t_salinity(ctx: dict, a: dict) -> dict:
    """SI severity and NDSI for a field on its latest clear image: stored readings when there are, otherwise computed
    now (one index analysis each, charged like the map's) and stored, so the map shows them too."""
    db, f = ctx["db"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, ctx["org_id"])
    from app.services import credits, indices, jobs, sentinel
    from app.services.index_classes import classify, scheme

    last = db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id, IndexObservation.valid_fraction >= 0.3, IndexObservation.mean.is_not(None))
                      .order_by(IndexObservation.acquired_on.desc())).first()
    if last is None:
        return {"field": f.name, "note": "No clear satellite image of this field yet; open it on the map to analyse one."}
    out: dict = {"field": f.name, "date": last.acquired_on.isoformat(), "source": "Sentinel-2 L2A (field mean)"}
    scene = None
    for idx in ("salsev", "ndsal"):
        obs = db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id, IndexObservation.scene_id == last.scene_id, IndexObservation.index == idx)).first()
        if obs is None or obs.mean is None:
            try:
                scene = scene or sentinel.get_scene(last.scene_id)
                with credits.metered(db, ctx["org_id"], "index_analysis", reference=f"field:{f.id}:{last.scene_id}:{idx}:advisor"):
                    obs = jobs.save_observation(db, ctx["org_id"], f.id, scene, idx, indices.analyze(scene, geo.from_db(f.geom), idx))
                    db.commit()
            except Exception as e:  # no credits, the archive unreachable…
                out[f"{idx}_error"] = str(e)[:160]
                continue
        out[idx] = round(obs.mean, 3) if obs.mean is not None else None
        if idx == "salsev" and obs.mean is not None:
            c = classify("salsev", obs.mean)
            out["si"] = round(obs.mean, 3)
            out["severity"] = {"en": c["en"], "ar": c["ar"]} if c else None
            sc = scheme("salsev")
            if obs.class_shares and sc:
                out["share_of_field"] = {f"{k['en']}": round(v * 100) for k, v in zip(sc["classes"], obs.class_shares)}
                out["affected_pct"] = round((1 - obs.class_shares[0]) * 100)  # from the exact shares (rounded parts can add to 101)
    out.pop("salsev", None)
    # the answer puts the salinity severity layer on the map, on this field
    b = geo.from_db(f.geom).bounds
    out["field_id"], out["bbox"] = str(f.id), [round(v, 6) for v in b]
    ctx["map_layer"] = {"index": "salsev", "field_id": str(f.id), "bbox": out["bbox"]}
    out["thresholds"] = "SI severity classes 0.10 / 0.15 / 0.20 / 0.25 are indicative for bare or sparse soil; confirm with soil EC (dS/m) samples. Dense green crop hides the soil and lowers SI."
    return out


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
        return {
            "place": name,
            "from": s["start"],
            "to": s["end"],
            "rain_mm": s["precipitation_mm"],
            "gdd_base10": s["gdd"],
            "tmax_avg": round(sum(d["tmax"] for d in daily) / len(daily), 1) if daily else None,
            "days": [{k: d[k] for k in ("date", "tmax", "tmin", "precipitation")} for d in daily[::step]],
            "source": s.get("provider"),
        }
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
    return {
        "crop": key,
        **{k: c[k] for k in ("temp", "kc", "salt", "water_mm", "pests") if k in c},
        "regions": regions,
        "months": "1=Jan … 12=Dec",
        "source": crops.table().get("source", "FAO-56, FAO-29 and regional extension guidance"),
    }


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
    q = select(SamplePoint.results, SamplingPlan.created_at).join(SamplingPlan, SamplePoint.plan_id == SamplingPlan.id).where(SamplingPlan.org_id == org, SamplingPlan.field_id == f.id)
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
        rows = db.scalars(select(Operation).where(Operation.org_id == org, Operation.field_id == f.id).order_by(Operation.planned_date.desc().nullslast()).limit(25)).all()
        return {
            "field": f.name,
            "operations": [
                {
                    "kind": o.kind,
                    "status": o.status,
                    "planned": o.planned_date.isoformat() if o.planned_date else None,
                    "done": o.completed_date.isoformat() if o.completed_date else None,
                    "area_ha": o.area_ha,
                    "inputs": o.inputs[:6],
                    "notes": (o.notes or "")[:200],
                }
                for o in rows
            ],
        }
    if kind == "notes":
        rows = db.scalars(select(Note).where(Note.org_id == org, Note.field_id == f.id).order_by(Note.created_at.desc()).limit(25)).all()
        return {
            "field": f.name,
            "notes": [
                {"date": (n.observed_at or n.created_at).date().isoformat(), "category": n.category, "subcategory": n.subcategory, "text": (n.text or "")[:300], "photos": len(n.photos or [])} for n in rows
            ],
        }
    if kind == "plant_findings":
        rows = db.scalars(
            select(PlantDetection).where(PlantDetection.org_id == org, PlantDetection.field_id == f.id, PlantDetection.status != "rejected").order_by(PlantDetection.created_at.desc()).limit(20)
        ).all()
        return {
            "field": f.name,
            "source": "on-device plant camera model (a lead to check, not a lab test)",
            "findings": [{"date": (d.taken_at or d.created_at).date().isoformat(), "crop": d.crop, "condition": d.condition, "confidence": round(d.confidence, 2), "status": d.status} for d in rows],
        }
    if kind == "yield":
        rows = db.scalars(select(YieldMap).where(YieldMap.org_id == org, YieldMap.field_id == f.id).order_by(YieldMap.created_at.desc()).limit(10)).all()
        return {"field": f.name, "yield_maps": [{"name": y.name, "crop": y.crop, "harvested": y.harvested_on.isoformat() if y.harvested_on else None, "stats_t_ha": y.stats} for y in rows]}
    return {"error": "kind must be operations, notes, plant_findings or yield"}


def _t_knowledge(ctx: dict, a: dict) -> dict:
    hits = knowledge.search(str(a.get("query") or ""), a.get("crop"), a.get("region"), limit=5)
    return {"results": hits, "about": knowledge.disclaimer()} if hits else {"results": [], "note": "Nothing in the knowledge base; answer from general expertise and say so."}


def _r(v, n=2):
    return round(v, n) if isinstance(v, (int, float)) and not isinstance(v, bool) else v


def _t_compare(ctx: dict, a: dict) -> dict:
    from app.services import assistant

    db, org = ctx["db"], ctx["org_id"]
    snap = assistant.snapshot(db, org, ctx.get("focus_id"))
    crop = str(a.get("crop") or "").strip().lower()
    by_name = {f.name: f for f in _fields(db, org)}
    rows = []
    for x in snap["fields"]:
        if crop and crop not in (x.get("crop") or "").lower():
            continue
        last_yield = next((h["yield_t_ha"] for h in x.get("history") or [] if h.get("yield_t_ha")), None)
        row = {
            "field": x["name"],
            "crop": x.get("crop") or None,
            "area_ha": x["area_ha"],
            "ndvi": _r(x.get("ndvi"), 3),
            "ndvi_date": x.get("ndvi_date"),
            "ndvi_change": x.get("ndvi_change"),
            "ndmi": _r(x.get("ndmi"), 3),
            "yield_t_ha": last_yield,
        }
        f = by_name.get(x["name"])
        if f is not None and f.irrigation and f.irrigation != "rainfed" and len(rows) < 16:
            try:
                p = irrigation.plan(db, f, date.today())
                row.update(soil_water_pct=p["soil"]["soil_water_pct"], water_status=p["status"], next_irrigation=p["next_irrigation"])
            except Exception:  # noqa: BLE001 - the ranking still helps without the water balance
                db.rollback()
        rows.append(row)
    metric = str(a.get("metric") or "ndvi")
    if metric not in {"ndvi", "ndvi_change", "ndmi", "area_ha", "yield_t_ha", "soil_water_pct"}:
        metric = "ndvi"
    have = [r for r in rows if r.get(metric) is not None]
    have.sort(key=lambda r: r[metric], reverse=True)
    vals = [r[metric] for r in have]
    return {
        "metric": metric,
        "ranked_high_to_low": have + [r for r in rows if r.get(metric) is None],
        "farm_mean": _r(sum(vals) / len(vals), 3) if vals else None,
        "fields_without_value": [r["field"] for r in rows if r.get(metric) is None],
        "source": "Sentinel-2 field means, crop history and the FAO-56 water balance",
    }


def _t_zones(ctx: dict, a: dict) -> dict:
    from app.models import Prescription, ZoneMap

    db, org, f = ctx["db"], ctx["org_id"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, org)
    zm = db.scalar(select(ZoneMap).where(ZoneMap.org_id == org, ZoneMap.field_id == f.id).order_by(ZoneMap.created_at.desc()).limit(1))
    out: dict = {"field": f.name}
    if zm is None:
        out["note"] = "No zone map yet: create management zones on the field's Zones page."
    else:
        names = zm.class_names or []
        out["zone_map"] = {
            "name": zm.name,
            "source": zm.source,
            "method": zm.method,
            "created": zm.created_at.date().isoformat(),
            "seasons": (zm.stats or {}).get("seasons_used"),
            "stable_area_pct": _r((zm.stats or {}).get("stable_pct"), 1),
            "zones": [
                {
                    "class": z.zone_class,
                    "name": names[z.zone_class - 1] if 0 < z.zone_class <= len(names) else None,
                    "area_ha": _r(z.area_ha),
                    "share_pct": _r(100 * z.area_ha / f.area_ha, 1) if f.area_ha else None,
                    "mean_value": _r(z.mean_value, 3),
                    "homogeneity_pct": _r(z.homogeneity_pct, 1),
                    "stable_pct": _r(z.stable_pct, 1),
                }
                for z in zm.zones
            ],
            "class_1_is": "lowest",
        }
    rx = db.scalars(select(Prescription).where(Prescription.org_id == org, Prescription.field_id == f.id).order_by(Prescription.created_at.desc()).limit(5)).all()
    out["prescriptions"] = [
        {
            "name": p.name,
            "kind": p.kind,
            "application_date": p.application_date.isoformat() if p.application_date else None,
            "products": [{k: pr.get(k) for k in ("name", "unit", "standard_rate", "rates")} for pr in (p.products or [])[:4]],
            "summary": p.summary,
        }
        for p in rx
    ]
    return out


def _t_yield_classes(ctx: dict, a: dict) -> dict:
    from app.services import storage
    from app.services import yield_maps as ym

    db, org, f = ctx["db"], ctx["org_id"], _find(ctx["db"], ctx["org_id"], a.get("field"), ctx.get("focus_id"))
    if f is None:
        return _no_field(a.get("field"), db, org)
    rows = db.scalars(select(YieldMap).where(YieldMap.org_id == org, YieldMap.field_id == f.id).order_by(YieldMap.harvested_on.desc().nullslast(), YieldMap.created_at.desc())).all()
    if not rows:
        return {"field": f.name, "note": "No yield map for this field: import a yield-monitor file on the Yield page."}
    want = str(a.get("harvest") or "").strip().lower()
    y = next((r for r in rows if want and (want in r.name.lower() or (r.harvested_on and want in r.harvested_on.isoformat()))), rows[0])
    out = {
        "field": f.name,
        "yield_map": y.name,
        "crop": y.crop or None,
        "harvested": y.harvested_on.isoformat() if y.harvested_on else None,
        "stats_t_ha": y.stats,
        "other_maps": [r.name for r in rows if r is not y][:5],
    }
    if y.grid_key:
        grid, t, _ = ym.unpack_grid(storage.get(y.grid_key))
        c = ym.yield_classes(grid, t)
        out["classes"] = [{k: v for k, v in cl.items() if k != "grid"} for cl in c.get("classes", [])]
        out["class_1_is"] = "lowest"
    return out


def _t_layers(ctx: dict, a: dict) -> dict:
    from app.models import FieldLayer, GisFeature, GisLayer

    db, org = ctx["db"], ctx["org_id"]
    out: dict = {}
    f = _find(db, org, a.get("field"), ctx.get("focus_id")) if (a.get("field") or ctx.get("focus_id")) else None
    if a.get("field") and f is None:
        return _no_field(a.get("field"), db, org)
    if f is not None:
        fl = db.scalars(select(FieldLayer).where(FieldLayer.org_id == org, FieldLayer.field_id == f.id).order_by(FieldLayer.created_at.desc()).limit(12)).all()
        out["field"] = f.name
        out["measured_layers"] = [
            {"kind": x.kind, "name": x.name, "attribute": x.attribute, "unit": x.unit or None, "measured_on": x.measured_on.isoformat() if x.measured_on else None, "stats": x.stats} for x in fl
        ]
    q = select(GisLayer).where(GisLayer.org_id == org)
    if f is not None:
        q = q.where((GisLayer.field_id == f.id) | (GisLayer.field_id.is_(None)))
    gl = db.scalars(q.order_by(GisLayer.position).limit(30)).all()
    out["gis_layers"] = [{"name": g.name, "kind": g.kind, "geometry": g.geometry_type or None, "features": g.feature_count, "attributes": [c.get("name") for c in (g.schema or [])][:20]} for g in gl]
    want = str(a.get("layer") or "").strip().lower()
    if want:
        g = next((g for g in gl if g.name.lower() == want), None) or next((g for g in gl if want in g.name.lower()), None)
        if g is None:
            out["layer_error"] = f"No GIS layer named {a.get('layer')!r}"
        else:
            feats = db.scalars(select(GisFeature).where(GisFeature.layer_id == g.id).order_by(GisFeature.seq).limit(40)).all()
            out["layer"] = {"name": g.name, "features_shown": len(feats), "features_total": g.feature_count, "rows": [{k: v for k, v in list((x.props or {}).items())[:15]} for x in feats]}
    if not out.get("measured_layers") and not out["gis_layers"]:
        out["note"] = "No measured or GIS layers: import EC, soil or as-applied files on the field's Data page, or GIS files in Layers."
    return out


def _t_sensors(ctx: dict, a: dict) -> dict:
    from app.models import SensorStation

    db, org = ctx["db"], ctx["org_id"]
    q = select(SensorStation).where(SensorStation.org_id == org)
    if a.get("field"):
        f = _find(db, org, a.get("field"), None)
        if f is None:
            return _no_field(a.get("field"), db, org)
        q = q.where(SensorStation.field_id == f.id)
    st = db.scalars(q.limit(30)).all()
    names = {f.id: f.name for f in _fields(db, org)}
    if not st:
        return {"stations": [], "note": "No sensor stations connected: link a FieldClimate account in Integrations."}
    return {
        "stations": [
            {
                "name": s.name or s.external_id,
                "device": s.device or None,
                "field": names.get(s.field_id),
                "last_contact": s.last_communication.isoformat()[:16] if s.last_communication else None,
                "latest": {k: v for k, v in (s.latest or {}).items() if isinstance(v, (int, float, str)) and k != "battery_mv"},
            }
            for s in st
        ],
        "source": "FieldClimate (METOS) stations",
    }


def _t_machinery(ctx: dict, a: dict) -> dict:
    from app.models import FleetAsset, FleetWorkSession

    db, org = ctx["db"], ctx["org_id"]
    days = max(1, min(int(a.get("days") or 14), 120))
    names = {f.id: f.name for f in _fields(db, org)}
    q = select(FleetWorkSession).where(FleetWorkSession.org_id == org, FleetWorkSession.started_at >= datetime.now(UTC) - timedelta(days=days))
    if a.get("field"):
        f = _find(db, org, a.get("field"), None)
        if f is None:
            return _no_field(a.get("field"), db, org)
        q = q.where(FleetWorkSession.field_id == f.id)
    assets = db.scalars(select(FleetAsset).where(FleetAsset.org_id == org, FleetAsset.active.is_(True)).limit(40)).all()
    an = {x.id: x.name for x in assets}
    ses = db.scalars(q.order_by(FleetWorkSession.started_at.desc()).limit(30)).all()
    if not assets and not ses:
        return {"note": "No machines connected: link a telematics account in Fleet."}
    return {
        "machines": [
            {
                "name": x.name,
                "kind": x.kind,
                "make": x.make or None,
                "model": x.model or None,
                "last_seen": x.last_at.isoformat()[:16] if x.last_at else None,
                "state": {k: v for k, v in (x.last or {}).items() if k in ("speed_kmh", "engine_on", "working", "field", "fuel_pct", "state")},
            }
            for x in assets
        ],
        "work_sessions_last_days": days,
        "work_sessions": [
            {
                "machine": an.get(w.asset_id),
                "field": names.get(w.field_id),
                "date": w.started_at.date().isoformat(),
                "work_min": _r(w.work_min, 0),
                "covered_ha": _r(w.covered_ha, 1),
                "covered_pct": _r(w.covered_pct, 0),
                "operation": w.operation_kind,
                "status": w.status,
            }
            for w in ses
        ],
    }


def _t_trials(ctx: dict, a: dict) -> dict:
    from app.models import Trial, TrialObservation

    db, org = ctx["db"], ctx["org_id"]
    q = select(Trial).where(Trial.org_id == org)
    if a.get("field"):
        f = _find(db, org, a.get("field"), None)
        if f is None:
            return _no_field(a.get("field"), db, org)
        q = q.where(Trial.field_id == f.id)
    names = {f.id: f.name for f in _fields(db, org)}
    out = []
    for t in db.scalars(q.order_by(Trial.created_at.desc()).limit(8)).all():
        tr = {x.id: x for x in t.treatments}
        plot_tr = {p.id: p.treatment_id for p in t.plots}
        obs = db.scalars(select(TrialObservation).where(TrialObservation.plot_id.in_(list(plot_tr)))).all() if plot_tr else []
        agg: dict[tuple, list[float]] = {}
        for o in obs:
            agg.setdefault((plot_tr.get(o.plot_id), o.metric), []).append(o.value)
        out.append(
            {
                "name": t.name,
                "field": names.get(t.field_id),
                "status": t.status,
                "objective": t.objective[:300],
                "start": t.start_date.isoformat() if t.start_date else None,
                "treatments": [
                    {"name": x.name, "control": x.is_control, "means": {m: _r(sum(v) / len(v), 3) for (tid, m), v in agg.items() if tid == x.id}, "plots": sum(1 for p in t.plots if p.treatment_id == x.id)}
                    for x in tr.values()
                ],
            }
        )
    if not out:
        return {"trials": [], "note": "No trials yet: set up a strip trial from a prescription or on the Trials page."}
    return {"trials": out}


def _t_report(ctx: dict, a: dict) -> dict:
    from app.services import agent_commands

    r = agent_commands.report(ctx["db"], ctx["org_id"], str(a.get("report")), a.get("field"), ctx["focus_id"], ctx.get("lang", "en"), a.get("formats"))
    if r.get("files"):
        ctx.setdefault("files", []).append(r)
    return r


def _t_command(ctx: dict, a: dict) -> dict:
    from app.services import agent_commands

    r = agent_commands.command(ctx["db"], ctx["org_id"], a, ctx["focus_id"], ctx.get("lang", "en"))
    if r.get("needs_confirm"):
        ctx.setdefault("commands", []).append(r)
        r = {**r, "note": "Shown to the user with a Confirm button; not saved yet."}
    return r


def _t_irrigation_week(ctx: dict, _a: dict) -> dict:
    from app.services import agent_actions

    cmds = agent_actions.irrigation_week(ctx["db"], ctx["org_id"], ctx.get("lang", "en"))
    ctx.setdefault("commands", []).extend(cmds)
    return {"fields": [{"field": c["field"], "date": c["date"], **(c.get("water") or {})} for c in cmds], "note": "Each is shown with a Confirm button; not saved yet." if cmds else "No irrigated field needs water this week."}


def _t_table(ctx: dict, a: dict) -> dict:
    from app.services import agent_tables

    tb = agent_tables.table(ctx["db"], ctx["org_id"], str(a.get("kind")), ctx.get("lang", "en"))
    ctx.setdefault("tables", []).append(tb)
    return tb


def _t_remember(ctx: dict, a: dict) -> dict:
    from app.services import agent_actions

    fact = str(a.get("fact") or "").strip()
    if len(fact) < 3:
        return {"error": "Nothing to remember"}
    agent_actions.remember(ctx["db"], ctx["org_id"], None, fact)
    ctx.setdefault("memory", []).append(fact)
    return {"kept": fact}


RUN = {
    "irrigation_week": _t_irrigation_week,
    "farm_table": _t_table,
    "remember": _t_remember,
    "make_report": _t_report,
    "propose_command": _t_command,
    "farm_overview": _t_overview,
    "location_context": _t_location,
    "field_details": _t_field,
    "index_history": _t_index,
    "salinity": _t_salinity,
    "weather": _t_weather,
    "climate_normals": _t_normals,
    "soil": _t_soil,
    "water_balance": _t_water,
    "field_records": _t_records,
    "knowledge_search": _t_knowledge,
    "crop_facts": _t_crop,
    "compare_fields": _t_compare,
    "zones": _t_zones,
    "yield_classes": _t_yield_classes,
    "layers": _t_layers,
    "sensors": _t_sensors,
    "machinery": _t_machinery,
    "trials": _t_trials,
}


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


# ------------------------------------------------------------------ the answer card and its number check

_NUM = re.compile(r"(?<![\w.])[-−]?\d[\d,]*(?:\.\d+)?")
_AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫٬", "01234567890123456789.,")


def numbers_in(text: str) -> list[str]:
    """The numbers written in a text (Arabic-Indic digits too), as written: "1,140", "0.28", "-0.09"."""
    t = (text or "").translate(_AR_DIGITS).replace("\u200e", "").replace("\u200f", "")
    return [m.group(0).replace("−", "-") for m in _NUM.finditer(t)]


def _val(tok: str) -> float | None:
    try:
        return float(tok.replace(",", ""))
    except ValueError:
        return None


def supported(tok: str, pool: list[float]) -> bool:
    """True when a number of the answer is one the tools returned (allowing the rounding it is written with, a share
    written as a percent, and a sign dropped in "fell 0.09"), or a small count, a day of the month or a year."""
    v = _val(tok)
    if v is None:
        return True
    a = abs(v)
    if a == int(a) and (a <= 31 or 1990 <= a <= 2100):
        return True
    dec = len(tok.split(".", 1)[1]) if "." in tok else 0
    tol = 0.5 * 10**-dec + 1e-9
    for p in pool:
        for cand in (p, p * 100, p / 100):
            if abs(abs(cand) - a) <= max(tol, 0.01 * abs(cand)):
                return True
    return False


def _pool(texts: list[str]) -> list[float]:
    out: set[float] = set()
    for t in texts:
        for tok in numbers_in(t):
            v = _val(tok)
            if v is not None:
                out.add(v)
    return list(out)


def check_card(card: dict, pool: list[float]) -> list[str]:
    """Numbers in the card that no tool returned."""
    parts = [card.get("headline") or "", card.get("body") or ""]
    parts += [str(f.get("value", "")) + " " + str(f.get("note", "")) for f in card.get("facts") or []]
    parts += [x.get("text", "") for x in card.get("actions") or []]
    bad: list[str] = []
    for p in parts:
        bad += [t for t in numbers_in(p) if not supported(t, pool) and t not in bad]
    return bad


def _clean(card: dict, pool: list[float]) -> dict:
    """Last resort after a second failed check: drop the parts that hold numbers no tool returned."""
    ok = lambda t: all(supported(x, pool) for x in numbers_in(t))  # noqa: E731
    card = dict(card)
    card["facts"] = [f for f in card.get("facts") or [] if ok(str(f.get("value", "")) + " " + str(f.get("note", "")))]
    card["actions"] = [x for x in card.get("actions") or [] if ok(x.get("text", ""))]
    if card.get("body") and not ok(card["body"]):
        card.pop("body")
    card["checked"] = ok(card.get("headline") or "")
    return card


AS_OF = {
    "index_history": lambda r: (r.get("latest") or {}).get("date"),
    "soil": lambda r: r.get("lab_date"),
    "yield_classes": lambda r: r.get("harvested"),
    "zones": lambda r: (r.get("zone_map") or {}).get("created"),
}
LIVE = {"farm_overview", "weather", "water_balance", "compare_fields", "sensors", "machinery"}
GENERAL = {"knowledge_search", "crop_facts"}


def finding(name: str, r: dict, ar: bool) -> str:
    """What one data step found, in a few words with its key number: the live line under the Advisor's progress."""
    try:
        if r.get("error"):
            return "لا يوجد" if ar else "not found"
        if name == "compare_fields":
            ranked = [x for x in r.get("ranked_high_to_low") or [] if x.get(r.get("metric")) is not None]
            if ranked:
                lo = ranked[-1]
                return f"{'الأضعف' if ar else 'lowest'}: {lo['field']} · {r['metric'].upper() if r['metric'] in ('ndvi', 'ndmi') else r['metric']} {lo[r['metric']]}"
        if name == "index_history" and r.get("latest"):
            return f"{str(r.get('index', '')).upper()} {round(r['latest']['mean'], 2)}"
        if name == "water_balance" and isinstance(r.get("soil"), dict) and r["soil"].get("soil_water_pct") is not None:
            return f"{'ماء التربة' if ar else 'soil water'} {round(r['soil']['soil_water_pct'])}%"
        if name == "zones" and r.get("zone_map"):
            return f"{len(r['zone_map']['zones'])} {'مناطق' if ar else 'zones'}"
        if name == "yield_classes" and isinstance(r.get("stats_t_ha"), dict) and r["stats_t_ha"].get("mean") is not None:
            return f"{'متوسط' if ar else 'mean'} {round(r['stats_t_ha']['mean'], 1)} t/ha"
        for key, en, arw in (("stations", "stations", "محطات"), ("machines", "machines", "معدات"), ("trials", "trials", "تجارب"), ("gis_layers", "layers", "طبقات"), ("matches", "references", "مراجع")):
            if isinstance(r.get(key), list) and r[key]:
                return f"{len(r[key])} {arw if ar else en}"
    except (KeyError, TypeError, ValueError):
        pass
    return ""


def used_entry(name: str, args: dict, result: dict) -> dict:
    empty = bool(result.get("error")) or (bool(result.get("note")) and len([k for k in result if k not in ("field", "note", "source")]) <= 1)
    as_of = AS_OF[name](result) if name in AS_OF else (date.today().isoformat() if name in LIVE else None)
    return {"tool": name, "field": result.get("field") if isinstance(result.get("field"), str) else (args.get("field") or None), "as_of": as_of, "kind": "general" if name in GENERAL else "farm", "empty": empty}


def render(card: dict, ar: bool) -> str:
    """The card as plain text: the conversation history, WhatsApp and older clients."""
    out = [card.get("headline", "")]
    for f in card.get("facts") or []:
        note = f" ({f['note']})" if f.get("note") else ""
        out.append(f"- {f.get('label')}: {f.get('value')}{(' ' + f['unit']) if f.get('unit') else ''}{note}")
    if card.get("body"):
        out.append(card["body"])
    out += [f"{i}. {x.get('text')}" for i, x in enumerate(card.get("actions") or [], 1)]
    if card.get("missing"):
        out.append(("ينقص: " if ar else "Missing: ") + "؛ ".join(card["missing"]) if ar else "Missing: " + "; ".join(card["missing"]))
    return "\n".join(x for x in out if x)


def _finish(db: Session, org_id: uuid.UUID, focus_id: uuid.UUID | None, raw: dict) -> dict:
    """Clip the card to its shape and point each action at a real field of this organization."""
    card = {"headline": str(raw.get("headline") or "").strip()[:300]}
    card["facts"] = [
        {k: str(f[k])[:120] for k in ("label", "value", "unit", "note", "tone") if f.get(k) not in (None, "")}
        for f in (raw.get("facts") or [])[:3]
        if isinstance(f, dict) and f.get("label") and f.get("value") not in (None, "")
    ]
    if raw.get("body"):
        card["body"] = str(raw["body"])[:500]
    # what a voice reply says: the headline and the body, as a person would say them (facts and actions stay on screen)
    card["spoken"] = " ".join(x for x in (card["headline"], card.get("body", "")) if x).strip()
    acts = []
    for x in (raw.get("actions") or [])[:3]:
        if not isinstance(x, dict) or not x.get("text"):
            continue
        f = _find(db, org_id, x.get("field"), focus_id) if (x.get("field") or focus_id) else None
        kind = x.get("kind") if x.get("kind") in ("irrigation", "map", "zones", "sampling", "task", "field") else "none"
        act = {"text": str(x["text"])[:200], "kind": kind if f is not None else "none"}
        if f is not None:
            act.update(field_id=str(f.id), field=f.name)
        if kind == "task":
            act["op"] = x.get("op") if x.get("op") in ("tillage", "planting", "fertilizing", "spraying", "irrigation", "harvest", "scouting", "other") else "other"
            try:
                act["date"] = date.fromisoformat(str(x.get("date"))[:10]).isoformat()
            except ValueError:
                act["date"] = date.today().isoformat()
        acts.append(act)
    card["actions"] = acts
    card["missing"] = [str(m)[:200] for m in (raw.get("missing") or [])[:3] if m]
    card["sources"] = [
        {"label": str(x.get("label"))[:80], "date": str(x.get("date") or "")[:20] or None, "kind": "general" if x.get("kind") == "general" else "farm"}
        for x in (raw.get("sources") or [])[:6]
        if isinstance(x, dict) and x.get("label")
    ]
    card["follow_ups"] = [str(q)[:120] for q in (raw.get("follow_ups") or [])[:3] if q]
    # the locations the answer is about: only this organization's real fields, each with what the map needs
    fs = {f.loc_seq: f for f in _fields(db, org_id) if f.loc_seq}
    seqs: list[int] = []
    for ref in list(raw.get("locations") or [])[:12] + [a_.get("field") for a_ in acts if a_.get("field_id")]:
        f = None
        n = parse_location_id(str(ref or ""))
        if n is not None:
            f = fs.get(n)
        elif ref:
            f = _find(db, org_id, str(ref), None)
        if f is not None and f.loc_seq and f.loc_seq not in seqs:
            seqs.append(f.loc_seq)
    card["locations"] = []
    for n in seqs:
        f = fs[n]
        b = geo.from_db(f.geom).bounds
        card["locations"].append({"location_id": f.location_id, "field_id": str(f.id), "name": f.name, "bbox": [round(v, 6) for v in b]})
    conf = raw.get("confidence") if isinstance(raw.get("confidence"), dict) else {}
    if conf.get("level") in ("high", "medium", "low"):
        card["confidence"] = {"level": conf["level"], "reason": str(conf.get("reason") or "")[:240]}
    return card


def _extras(ctx: dict) -> dict:
    """The reports made and the records prepared during this answer, for the card's download and confirm buttons."""
    out = {}
    if ctx.get("files"):
        out["files"] = ctx["files"][:4]
    if ctx.get("commands"):
        out["commands"] = ctx["commands"][:12]
    if ctx.get("tables"):
        out["tables"] = ctx["tables"][:2]
    if ctx.get("memory"):
        out["memory"] = ctx["memory"][:5]
    if ctx.get("map_layer"):
        out["map_layer"] = ctx["map_layer"]
    return out


# ------------------------------------------------------------------ the loop


def ask(
    db: Session,
    org_id: uuid.UUID,
    *,
    key: str,
    model: str,
    question: str,
    history: list[dict],
    focus_id: uuid.UUID | None,
    files_ctx: str = "",
    images: list[tuple[str, bytes]] | None = None,
    transport: dict | None = None,
    on_event=None,
    provider: str = "anthropic",
    farm: dict | None = None,
    deadline: float | None = None,
    max_steps: int = MAX_STEPS,
) -> dict:
    """Run the agent with ``provider``'s model (anthropic or gemini: app.services.llm speaks to either). ``images``: [(media_type, bytes)] the user agreed to send. Returns answer, tools used, sources.
    ``on_event`` (optional) receives the live progress: think, step run/done (with what the step found), check.
    ``farm``: the farm summary, sent with the question so most answers take one model call (no look-ups).
    ``deadline``: time.monotonic() after which the agent gives up (the caller answers with the built-in advisor)."""
    emit = on_event or (lambda _e: None)
    ctx = {"db": db, "org_id": org_id, "focus_id": focus_id, "lang": "ar" if re.search(r"[\u0600-\u06FF]", question) else "en"}
    focus = _find(db, org_id, None, focus_id)
    msgs = [{"role": m["role"], "content": m["content"][:4000]} for m in history[-10:] if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str) and m["content"].strip()]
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
        head += f' The user has the field "{focus.name}" open ({focus.area_ha:.1f} ha, region {region_of(lat, lon)}).'
    content: list[dict] = []
    for media, data in (images or [])[:3]:
        content.append({"type": "image", "source": {"type": "base64", "media_type": media, "data": base64.b64encode(data).decode()}})
    if farm:
        try:  # the agent's own track record: how each kind of advice was received and turned out, recent rejections
            from app.services import recommendations

            tr = recommendations.track_record(db, org_id)
            if tr["by_kind"] or tr["recent_rejections"]:
                farm["track_record"] = tr
        except Exception:  # noqa: BLE001 - the answer never depends on it
            pass
    farm_json = json.dumps(farm, ensure_ascii=False, separators=(",", ":"), default=str)[:24_000] if farm else ""
    farm_block = f"<farm>{farm_json}</farm>\n" if farm_json else ""
    content.append({"type": "text", "text": f"<context>{head}</context>\n{farm_block}{files_ctx}\n\n{question[:3000]}"})
    if clean and clean[-1]["role"] == "user":
        clean.append({"role": "assistant", "content": "…"})
    clean.append({"role": "user", "content": content})

    used: list[str] = []
    data: list[dict] = []
    pool_texts = [question, farm_json] + [m["content"] for m in clean if isinstance(m.get("content"), str)]
    ar = bool(re.search(r"[\u0600-\u06FF]", question))
    retried = False
    system = SYSTEM + (FARM_NOTE if farm_json else "")
    with httpx.Client(timeout=60, **(transport or {})) as cli:
        for turn in range(max_steps + 1):
            emit({"type": "think", "turn": turn})
            left = None if deadline is None else deadline - time.monotonic()
            if left is not None and left < 1:
                raise TimeoutError("The advisor ran out of time")
            reply = llm.turn(cli, provider, key, model, system, TOOLS, clean, timeout=left)
            blocks = reply["content"]
            calls = [b for b in blocks if b.get("type") == "tool_use"]
            if reply["stop"] != "tool_use" or not calls:
                text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
                if not text:
                    raise RuntimeError("Empty answer")
                out = {"answer": text, "tools": used, "used": data, "at": datetime.now(UTC).isoformat()}
                if any(ctx.get(k) for k in ("files", "commands", "tables", "memory")):
                    out["card"] = {"headline": text[:300], "facts": [], "actions": [], "missing": [], "sources": [], **_extras(ctx)}
                return out
            clean.append({"role": "assistant", "content": blocks, **({"_gemini": reply["_gemini"]} if reply.get("_gemini") else {})})
            results = []
            for c in calls:
                name, args = c.get("name", ""), c.get("input") or {}
                if name == "answer":
                    continue
                used.append(name)
                emit({"type": "step", "id": c.get("id"), "tool": name, "field": args.get("field") or (focus.name if focus else None), "state": "run"})
                out = run_tool(ctx, name, args)
                pool_texts.append(out)
                try:
                    res = json.loads(out.split("…(truncated)")[0])
                    entry = used_entry(name, args, res)
                    found = finding(name, res, ar)
                except (ValueError, KeyError, TypeError):
                    entry, found = {"tool": name, "field": args.get("field"), "as_of": None, "kind": "farm", "empty": False}, ""
                data.append(entry)
                emit({"type": "step", "id": c.get("id"), "state": "done", "finding": found, **entry})
                results.append({"type": "tool_result", "tool_use_id": c.get("id"), "content": out})
            fin = next((c for c in calls if c.get("name") == "answer"), None)
            if fin is not None:
                emit({"type": "check"})
                card = _finish(db, org_id, focus_id, fin.get("input") or {})
                pool = _pool(pool_texts)
                bad = check_card(card, pool) if card["headline"] else ["(empty headline)"]
                emit({"type": "checked", "ok": not bad, "retry": bool(bad) and not retried})
                if not bad or retried:
                    if bad:
                        card = _clean(card, pool)
                    else:
                        card["checked"] = True
                    card.update(_extras(ctx))
                    if card["headline"]:
                        return {"answer": render(card, ar), "card": card, "tools": used, "used": data, "at": datetime.now(UTC).isoformat()}
                retried = True
                results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": fin.get("id"),
                        "is_error": True,
                        "content": "These numbers are in no tool result: "
                        + ", ".join(bad[:12])
                        + ". Use the tools' numbers as they are, look the data up, or move the point to `missing`; then call answer again.",
                    }
                )
            clean.append({"role": "user", "content": results})
    raise RuntimeError("The advisor needed too many steps")

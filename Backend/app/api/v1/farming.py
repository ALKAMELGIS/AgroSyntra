"""Operations, scouting notes, weather, decision support, reports and analytics."""

import uuid
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, File, Path, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PydField
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound, UpstreamError
from app.core.permissions import Perm
from app.models import (
    CreditTransaction,
    Field,
    FieldSeason,
    IndexObservation,
    Note,
    Operation,
    Prescription,
    SamplingPlan,
    Season,
    UsageEvent,
    ZoneMap,
)
from app.schemas.common import NoteIn, NoteOut, NotePatch, OperationIn, OperationOut
from app.services import credits, geo, insights, sampling, storage, weather

router = APIRouter(tags=["operations, weather & insights"])

IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"}


# ------------------------------------------------------------------ operations
def _check_refs(ctx: OrgContext, body: OperationIn) -> None:
    get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    if body.season_id:
        get_owned(ctx.db, Season, body.season_id, ctx.org.id, "Season")
    if body.prescription_id:
        get_owned(ctx.db, Prescription, body.prescription_id, ctx.org.id, "Prescription")


@router.get("/operations", response_model=list[OperationOut])
def list_operations(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None, status: str | None = None, kind: str | None = None):
    stmt = select(Operation).where(Operation.org_id == ctx.org.id)
    if field_id:
        stmt = stmt.where(Operation.field_id == field_id)
    if status:
        stmt = stmt.where(Operation.status == status)
    if kind:
        stmt = stmt.where(Operation.kind == kind)
    return ctx.db.scalars(stmt.order_by(func.coalesce(Operation.completed_date, Operation.planned_date).desc().nulls_last())).all()


@router.post("/operations", response_model=OperationOut, status_code=201)
def create_operation(body: OperationIn, ctx: OrgContext = Depends(require(Perm.operations_write))):
    _check_refs(ctx, body)
    op = Operation(org_id=ctx.org.id, **body.model_dump())
    ctx.db.add(op)
    ctx.db.commit()
    return op


@router.put("/operations/{op_id}", response_model=OperationOut)
def update_operation(op_id: uuid.UUID, body: OperationIn, ctx: OrgContext = Depends(require(Perm.operations_write))):
    op = get_owned(ctx.db, Operation, op_id, ctx.org.id, "Operation")
    _check_refs(ctx, body)
    for k, v in body.model_dump().items():
        setattr(op, k, v)
    ctx.db.commit()
    return op


@router.delete("/operations/{op_id}", status_code=204)
def delete_operation(op_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.operations_write))):
    ctx.db.delete(get_owned(ctx.db, Operation, op_id, ctx.org.id, "Operation"))
    ctx.db.commit()


# ------------------------------------------------------------------ notes
def note_out(n: Note, names: dict | None = None) -> NoteOut:
    p = geo.from_db(n.geom)
    names = names or {}
    return NoteOut(
        id=n.id,
        field_id=n.field_id,
        author_id=n.author_id,
        lon=p.x,
        lat=p.y,
        color=n.color,
        category=n.category,
        subcategory=n.subcategory,
        text=n.text,
        photos=[f"/api/v1/notes/{n.id}/photos/{i}" for i in range(len(n.photos))],
        observed_at=n.observed_at,
        created_at=n.created_at,
        status=n.status,
        resolved_at=n.resolved_at,
        severity=n.severity,
        client_id=n.client_id,
        author_name=names.get(("u", n.author_id), ""),
        field_name=names.get(("f", n.field_id), ""),
    )


def _names(ctx: OrgContext, notes: list[Note]) -> dict:
    from app.models import User

    uids = {n.author_id for n in notes if n.author_id}
    fids = {n.field_id for n in notes if n.field_id}
    out: dict = {}
    if uids:
        out |= {("u", i): (nm or em.split("@")[0]) for i, nm, em in ctx.db.execute(select(User.id, User.full_name, User.email).where(User.id.in_(uids)))}
    if fids:
        out |= {("f", i): nm for i, nm in ctx.db.execute(select(Field.id, Field.name).where(Field.id.in_(fids)))}
    return out


@router.get("/notes", response_model=list[NoteOut])
def list_notes(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None, status: str | None = Query(default=None, pattern="^(open|resolved)$")):
    stmt = select(Note).where(Note.org_id == ctx.org.id)
    if field_id:
        stmt = stmt.where(Note.field_id == field_id)
    if status:
        stmt = stmt.where(Note.status == status)
    notes = list(ctx.db.scalars(stmt.order_by(Note.created_at.desc()).limit(2000)))
    names = _names(ctx, notes)
    return [note_out(n, names) for n in notes]


@router.post("/notes", response_model=NoteOut, status_code=201)
def create_note(body: NoteIn, response: Response, ctx: OrgContext = Depends(require(Perm.notes_write))):
    if body.client_id:  # offline queue retry: the note may already be stored
        dup = ctx.db.scalar(select(Note).where(Note.org_id == ctx.org.id, Note.client_id == body.client_id))
        if dup is not None:
            response.status_code = 200
            return note_out(dup, _names(ctx, [dup]))
    if body.field_id:
        get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    try:
        pt = geo.point(body.lon, body.lat)
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    data = body.model_dump(exclude={"lon", "lat"})
    n = Note(org_id=ctx.org.id, author_id=ctx.user.id, geom=geo.to_db(pt), **data)
    if n.status == "resolved":
        n.resolved_at, n.resolved_by = datetime.now(UTC), ctx.user.id
    ctx.db.add(n)
    ctx.db.commit()
    return note_out(n, _names(ctx, [n]))


@router.get("/notes/{note_id}", response_model=NoteOut)
def get_note(note_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    n = get_owned(ctx.db, Note, note_id, ctx.org.id, "Note")
    return note_out(n, _names(ctx, [n]))


@router.patch("/notes/{note_id}", response_model=NoteOut)
def update_note(note_id: uuid.UUID, body: NotePatch, ctx: OrgContext = Depends(require(Perm.notes_write))):
    n = get_owned(ctx.db, Note, note_id, ctx.org.id, "Note")
    data = body.model_dump(exclude_unset=True)
    if data.get("field_id"):
        get_owned(ctx.db, Field, data["field_id"], ctx.org.id, "Field")
    lon, lat = data.pop("lon", None), data.pop("lat", None)
    if lon is not None and lat is not None:
        try:
            n.geom = geo.to_db(geo.point(lon, lat))
        except geo.GeometryError as e:
            raise BadRequest(str(e)) from e
    st = data.pop("status", None)
    if st and st != n.status:
        n.status = st
        n.resolved_at, n.resolved_by = (datetime.now(UTC), ctx.user.id) if st == "resolved" else (None, None)
    for k, v in data.items():
        setattr(n, k, v)
    ctx.db.commit()
    return note_out(n, _names(ctx, [n]))


@router.post("/notes/{note_id}/photos", response_model=NoteOut)
async def add_photo(note_id: uuid.UUID, file: UploadFile = File(...), ctx: OrgContext = Depends(require(Perm.notes_write))):
    n = get_owned(ctx.db, Note, note_id, ctx.org.id, "Note")
    ext = IMAGE_TYPES.get(file.content_type or "")
    if not ext:
        raise BadRequest("Only JPEG, PNG, WebP or HEIC images are accepted")
    if len(n.photos) >= 10:
        raise BadRequest("A note can have at most 10 photos")
    data = await file.read()
    if len(data) > get_settings().max_upload_mb * 1024 * 1024:
        raise BadRequest("Photo too large")
    key = storage.put(f"orgs/{ctx.org.id}/notes/{n.id}", data, ext)
    n.photos = [*n.photos, {"key": key, "content_type": file.content_type}]
    ctx.db.commit()
    return note_out(n, _names(ctx, [n]))


@router.get("/notes/{note_id}/photos/{idx}")
def get_photo(note_id: uuid.UUID, idx: int, ctx: OrgContext = Depends(require(Perm.fields_read))):
    n = get_owned(ctx.db, Note, note_id, ctx.org.id, "Note")
    if not 0 <= idx < len(n.photos):
        raise NotFound("Photo")
    ph = n.photos[idx]
    return Response(storage.get(ph["key"]), media_type=ph["content_type"])


@router.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.notes_write))):
    n = get_owned(ctx.db, Note, note_id, ctx.org.id, "Note")
    for ph in n.photos:
        storage.delete(ph["key"])
    ctx.db.delete(n)
    ctx.db.commit()


# ------------------------------------------------------------------ weather
def _centroid(f: Field) -> tuple[float, float]:
    c = geo.from_db(f.geom).centroid
    return c.y, c.x


@router.get("/fields/{field_id}/weather")
def field_weather(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    lat, lon = _centroid(f)
    fc = weather.forecast(ctx.db, lat, lon)
    return {
        "location": {"lat": lat, "lon": lon},
        "provider": fc.get("provider"),
        "step_hours": fc.get("step_hours", 1),
        "current": fc.get("current"),
        "current_units": fc.get("current_units"),
        "daily": fc.get("daily"),
        "daily_units": fc.get("daily_units"),
        "hourly": fc.get("hourly"),
        "spray_windows": weather.spray_windows(fc),
    }


SEASON_MAX_DAYS = 1100  # the field calendar goes back two years; a little over three keeps every pick inside


@router.get("/fields/{field_id}/weather/season")
def field_weather_season(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), start: date | None = None, base_temp: float = Query(default=10, ge=0, le=16)):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    lat, lon = _centroid(f)
    start = start or date(date.today().year, 1, 1)
    # the ERA5 archive answers years in one call: any period the calendar offers (up to three years back)
    if (date.today() - start).days > SEASON_MAX_DAYS:
        raise BadRequest(f"start must be within the last {SEASON_MAX_DAYS} days")
    return weather.season_summary(ctx.db, lat, lon, start, base_temp)


@router.get("/fields/{field_id}/weather/normals/cumulative")
def field_weather_cumulative_normals(field_id: uuid.UUID, start: date, end: date, ctx: OrgContext = Depends(require(Perm.fields_read)), base_temp: float = Query(default=10, ge=0, le=16)):
    """Rain and degree-days accumulated over the same days in each of the last five years: average and range."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if end < start or (end - start).days > SEASON_MAX_DAYS:
        raise BadRequest(f"the period must be 1 to {SEASON_MAX_DAYS} days")
    lat, lon = _centroid(f)
    return weather.cumulative_normals(ctx.db, lat, lon, start, end, base_temp)


# ------------------------------------------------------------------ insights & reports
def _series(ctx: OrgContext, field_id, index: str) -> list[dict]:
    rows = ctx.db.scalars(
        select(IndexObservation)
        .where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id == field_id, IndexObservation.index == index, IndexObservation.valid_fraction >= 0.5)
        .order_by(IndexObservation.acquired_on)
    )
    return [{"date": o.acquired_on.isoformat(), "mean": o.mean, "median": o.median, "std": o.std, "p10": o.p10, "p90": o.p90, "valid_fraction": o.valid_fraction} for o in rows]


def _latest_zones(ctx: OrgContext, field_id) -> list[dict]:
    zm = ctx.db.scalars(select(ZoneMap).where(ZoneMap.org_id == ctx.org.id, ZoneMap.field_id == field_id).order_by(ZoneMap.created_at.desc())).first()
    return [{"zone_class": z.zone_class, "area_ha": z.area_ha, "mean_value": z.mean_value} for z in zm.zones] if zm else []


def _soil_recs(ctx: OrgContext, field_id) -> list[dict]:
    plan = ctx.db.scalars(select(SamplingPlan).where(SamplingPlan.org_id == ctx.org.id, SamplingPlan.field_id == field_id).order_by(SamplingPlan.created_at.desc())).first()
    return sampling.recommendations([p.results for p in plan.points if p.results]) if plan else []


@router.get("/fields/{field_id}/insights")
def field_insights(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    ndvi = _series(ctx, field_id, "ndvi")
    recs = insights.field_insights(ndvi, _series(ctx, field_id, "ndmi"), _latest_zones(ctx, field_id), _soil_recs(ctx, field_id))
    return {
        "method": "statistical-and-rule-based",
        "observations": len(ndvi),
        "trend_ndvi_per_10d": insights.growth_trend(ndvi),
        "recommendations": recs,
        "notified": _notify_insights(ctx, field_id, recs),
    }


def _notify_insights(ctx: OrgContext, field_id, recs: list[dict]) -> int:
    """Findings go to the notifications (the bell), each once: the page itself only says how many there are."""
    from app.services import monitoring

    f = ctx.db.get(Field, field_id)
    made = 0
    for r in recs:
        key = f"insight:{field_id}:{r.get('topic')}:{r.get('date') or 'now'}"
        title = r["message"].split(". ")[0].rstrip(".")
        if monitoring._add(
            ctx.db,
            ctx.org.id,
            key,
            field_id=field_id,
            kind="insight",
            severity=r.get("severity", "info"),
            title=f"{f.name}: {title}" if f else title,
            body=r["message"],
            data={"topic": r.get("topic"), "date": r.get("date")},
        ):
            made += 1
    if made:
        ctx.db.commit()
    return len(recs)


REPORT_MEDIA = {"pdf": "application/pdf", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


@router.get("/fields/{field_id}/report")
@router.get("/fields/{field_id}/report.pdf", include_in_schema=False)
def field_report(
    field_id: uuid.UUID,
    ctx: OrgContext = Depends(require(Perm.reports_create)),
    season_id: uuid.UUID | None = None,
    format: str = Query(default="pdf", pattern="^(pdf|docx|xlsx)$"),
    lang: str = Query(default="en", pattern="^(en|ar)$"),
):  # noqa: A002
    """Field report for the farmer: today's condition, the season curve, what to do, zones, soil and operations — PDF, Word or Excel."""
    import re as _re

    from app.services.field_report import data as fr_data
    from app.services.field_report import docx as fr_docx
    from app.services.field_report import pdf as fr_pdf
    from app.services.field_report import xlsx as fr_xlsx

    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    with credits.metered(ctx.db, ctx.org.id, "report_pdf", user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform):
        d = fr_data.collect(ctx, f.id, season_id)
        body = {"pdf": fr_pdf.render, "docx": fr_docx.render, "xlsx": fr_xlsx.render}[format](d, lang)
    name = _re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-field-report-{f.name}-{d['season'] or d['generated']}").strip("-")[:90]
    return Response(body, media_type=REPORT_MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


class QuickLogIn(BaseModel):
    kind: str = PydField(pattern="^(irrigation|spraying|fertilizing|cut|harvest)$")
    day: date | None = PydField(default=None, alias="date")
    amount: float | None = PydField(default=None, ge=0)
    unit: str | None = PydField(default=None, max_length=12)
    product: str | None = PydField(default=None, max_length=120)
    phi_days: int | None = PydField(default=None, ge=0, le=365)
    reentry_h: int | None = PydField(default=None, ge=0, le=720)
    target: str | None = PydField(default=None, max_length=120)
    area_ha: float | None = PydField(default=None, ge=0)
    notes: str = PydField(default="", max_length=2000)


@router.post("/fields/{field_id}/log", response_model=OperationOut, status_code=201)
def quick_log(field_id: uuid.UUID, body: QuickLogIn, ctx: OrgContext = Depends(require(Perm.operations_write))):
    """One tap from the field: an irrigation, a spray, a fertiliser, a forage cut or a harvest, saved as a finished
    operation. A spray logged today keeps the wind, temperature and humidity of the moment."""
    from app.services.records import quicklog

    if body.unit and body.unit not in quicklog.UNITS[body.kind]:
        raise BadRequest(f"unit must be one of {', '.join(quicklog.UNITS[body.kind])}")
    if body.kind == "spraying" and not (body.product or "").strip():
        raise BadRequest("Name the product sprayed")
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return quicklog.log(ctx, f, {**body.model_dump(exclude={"day"}), "date": body.day.isoformat() if body.day else None})


def _zone_rows(d: dict) -> dict | None:
    z = (d.get("maps") or {}).get("zones")
    if not z:
        return None
    import base64

    out = {k: z[k] for k in ("name", "n", "colors", "rows", "live", "date", "before")}
    out["png"] = f"data:image/png;base64,{base64.b64encode(z['png']).decode()}" if z.get("png") else None
    return out


@router.get("/fields/{field_id}/records/{record}")
def field_record(
    field_id: uuid.UUID,
    record: str = Path(pattern="^(water|spray|cuts|season)$"),
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    format: str = Query(default="json", pattern="^(json|pdf|xlsx)$"),  # noqa: A002
    lang: str = Query(default="en", pattern="^(en|ar)$"),
):
    """The farm's own records as reports: irrigation and water use over the season (need vs applied, week by week),
    and the spray and application record (with the weather at the time and the pre-harvest dates). Free."""
    import re as _re

    from app.services.records import pdf as rpdf
    from app.services.records import spray, water
    from app.services.records import xlsx as rxlsx

    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if record == "season":
        import base64

        from app.services.season_close import data as sc_data
        from app.services.season_close import pdf as sc_pdf
        from app.services.season_close.view import build as sc_build

        d = sc_data.collect(ctx, f.id)
        if format == "json":
            z = d.get("zones")
            zones = {**z, "png": f"data:image/png;base64,{base64.b64encode(z['png']).decode()}" if z.get("png") else None} if z else None
            return {**sc_build(d, lang), "zones": zones, "ndvi": d["ndvi"], "ndvi_last_year": d["ndvi_last_year"], "closed": d["closed"], "crop": d["crop"], "production": d["production"]}
        body = (sc_pdf.pdf if format == "pdf" else sc_pdf.xlsx)(d, lang)
        name = _re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-season-close-{f.name}").strip("-")[:90]
        return Response(body, media_type=REPORT_MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})
    if record == "cuts":
        from app.services.records import cuts, cuts_pdf

        d = cuts.collect(ctx, f.id)
        if format == "json":
            status, head, why = cuts_pdf.verdict(d, lang)
            return {**d, "status": status, "headline": head, "why": why}
        body = (cuts_pdf.pdf if format == "pdf" else cuts_pdf.xlsx)(d, lang)
        name = _re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-cut-planner-{f.name}").strip("-")[:90]
        return Response(body, media_type=REPORT_MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})
    d = (water if record == "water" else spray).collect(ctx, f.id)
    if format == "json":
        if record == "water":
            plan_week = (d.get("plan") or {}).get("week")
            return {**water.summarise(d), "zones": _zone_rows(d), "events": d["events"], "start": d["start"], "kc_source": d["kc_source"], "efficiency": d["efficiency"], "plan_week": plan_week}
        return d
    body = {("water", "pdf"): rpdf.water_pdf, ("spray", "pdf"): rpdf.spray_pdf, ("water", "xlsx"): rxlsx.water_xlsx, ("spray", "xlsx"): rxlsx.spray_xlsx}[(record, format)](d, lang)
    name = _re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-{'water-use' if record == 'water' else 'spray-record'}-{f.name}").strip("-")[:90]
    return Response(body, media_type=REPORT_MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


@router.get("/fields/{field_id}/brief")
def field_weekly_brief(
    field_id: uuid.UUID,
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    format: str = Query(default="json", pattern="^(json|pdf|xlsx|txt)$"),
    lang: str = Query(default="en", pattern="^(en|ar)$"),
):  # noqa: A002
    """Weekly field brief: this week's tasks (water, spraying, scouting, the next crop stage), the field now and the next
    7 days. JSON for the app and the WhatsApp text are free; the PDF and Excel files cost like a field report."""
    import re as _re

    from app.services.weekly_brief import data as wb_data
    from app.services.weekly_brief import pdf as wb_pdf
    from app.services.weekly_brief import xlsx as wb_xlsx
    from app.services.weekly_brief.view import build as wb_view

    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if format in ("json", "txt"):
        d = wb_data.collect(ctx, f.id)
        v = wb_view(d, lang)
        if format == "txt":
            return Response(v["whatsapp"], media_type="text/plain; charset=utf-8")
        v.pop("latest_image", None)
        idx = (d.get("maps") or {}).get("index") or {}
        picks = [idx[ix][i] | {"index": ix} for ix, i in (("ndvi", 1), ("ndvi", 0), ("ndmi", 0)) if len(idx.get(ix) or []) > i]
        v["maps"] = [{"index": m["index"], "date": m["date"], "mean": m["mean"], "url": f"/api/v1/observations/{m['id']}/image.png"} for m in picks]
        v["zones"] = _zone_rows(d)
        return v
    ctx.require(Perm.reports_create)
    with credits.metered(ctx.db, ctx.org.id, "report_pdf", user_id=ctx.user.id, reference=f"brief:{f.id}", platform=ctx.platform):
        d = wb_data.collect(ctx, f.id)
        body = {"pdf": wb_pdf.render, "xlsx": wb_xlsx.render}[format](d, lang)
    name = _re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-weekly-brief-{f.name}-{d['today']}").strip("-")[:90]
    return Response(body, media_type=REPORT_MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


@router.get("/weather-report/elements")
def weather_report_elements(ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The weather elements a report can show, for the app's picker."""
    from app.services.weather_report import catalog

    return {"elements": catalog.public(), "max_days": catalog.MAX_DAYS, "ahead_days": 15}


@router.get("/fields/{field_id}/weather-report")
def field_weather_report(
    field_id: uuid.UUID,
    start: date,
    end: date,
    ctx: OrgContext = Depends(require(Perm.reports_create)),
    elements: str | None = None,
    format: str = Query(default="pdf", pattern="^(pdf|docx|xlsx)$"),
    lang: str = Query(default="en", pattern="^(en|ar)$"),
):  # noqa: A002
    """Weather report for any period (past, the coming 15 days, or both): the chosen elements with a chart each, the
    days that matter and advice on weather, irrigation, the crop, the soil and diseases — PDF, Word or Excel."""
    import re as _re

    from app.services.weather_report import catalog
    from app.services.weather_report import data as wr_data
    from app.services.weather_report import docx as wr_docx
    from app.services.weather_report import pdf as wr_pdf
    from app.services.weather_report import xlsx as wr_xlsx

    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    keys = catalog.pick(elements.split(",") if elements else None)
    if not keys:
        raise BadRequest("Pick at least one weather element")
    with credits.metered(ctx.db, ctx.org.id, "report_pdf", user_id=ctx.user.id, reference=f"weather:{f.id}", platform=ctx.platform):
        d = wr_data.collect(ctx, f.id, start, end, keys)
        if not d["days"]:
            raise UpstreamError("No weather data came back for this period; try again in a moment")
        body = {"pdf": wr_pdf.render, "docx": wr_docx.render, "xlsx": wr_xlsx.render}[format](d, lang)
    name = _re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-weather-{f.name}-{start}-{end}").strip("-")[:90]
    return Response(body, media_type=REPORT_MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


# ------------------------------------------------------------------ analytics
@router.get("/analytics/overview")
def analytics(ctx: OrgContext = Depends(require(Perm.fields_read)), season_id: uuid.UUID | None = None):
    org = ctx.org.id
    n_fields, total_ha = ctx.db.execute(select(func.count(Field.id), func.coalesce(func.sum(Field.area_ha), 0)).where(Field.org_id == org)).one()
    # crops of one season: the one asked for, else the season running today, else the latest; summing every season
    # counted the same hectares once per year (444 ha "cropped" on a 110 ha farm)
    seasons = ctx.db.scalars(select(Season).where(Season.org_id == org).order_by(Season.start_date)).all()
    today = date.today()
    season = next((s for s in seasons if s.id == season_id), None) if season_id else None
    season = season or next((s for s in seasons if s.start_date <= today <= s.end_date), None) or (seasons[-1] if seasons else None)
    crop_q = select(FieldSeason.crop, func.count(), func.sum(Field.area_ha)).join(Field, Field.id == FieldSeason.field_id).where(FieldSeason.org_id == org)
    if season:
        crop_q = crop_q.where(FieldSeason.season_id == season.id)
    crops = [{"crop": c, "fields": n, "area_ha": round(float(a or 0), 2)} for c, n, a in ctx.db.execute(crop_q.group_by(FieldSeason.crop)) if c]
    ops = {s: n for s, n in ctx.db.execute(select(Operation.status, func.count()).where(Operation.org_id == org).group_by(Operation.status))}
    since = date.today() - timedelta(days=30)
    usage = [
        {"action": a, "count": n, "credits": int(c or 0)}
        for a, n, c in ctx.db.execute(select(UsageEvent.action, func.count(), func.sum(UsageEvent.credits)).where(UsageEvent.org_id == org, UsageEvent.created_at >= since).group_by(UsageEvent.action))
    ]
    spent = ctx.db.scalar(
        select(func.coalesce(func.sum(CreditTransaction.amount), 0)).where(CreditTransaction.org_id == org, CreditTransaction.kind.in_(["charge", "refund"]), CreditTransaction.created_at >= since)
    )
    sub = (
        select(
            IndexObservation.field_id,
            IndexObservation.mean,
            IndexObservation.acquired_on,
            func.row_number().over(partition_by=IndexObservation.field_id, order_by=IndexObservation.acquired_on.desc()).label("rn"),
        )
        .where(IndexObservation.org_id == org, IndexObservation.index == "ndvi", IndexObservation.mean.is_not(None))
        .subquery()
    )
    vigor = [
        {"field_id": str(fid), "name": name, "ndvi": round(m, 3), "date": d.isoformat(), "area_ha": ha}
        for fid, m, d, name, ha in ctx.db.execute(
            select(sub.c.field_id, sub.c.mean, sub.c.acquired_on, Field.name, Field.area_ha).join(Field, Field.id == sub.c.field_id).where(sub.c.rn == 1).order_by(sub.c.mean)
        )
    ]
    return {
        "fields": n_fields,
        "area_ha": round(float(total_ha), 2),
        "crops": crops,
        "season": {"id": str(season.id), "name": season.name} if season else None,
        "operations": ops,
        "credits_spent_30d": -int(spent),
        "usage_30d": usage,
        "field_vigor": vigor,
        "wallet_balance": credits.get_wallet(ctx.db, org).balance,
    }

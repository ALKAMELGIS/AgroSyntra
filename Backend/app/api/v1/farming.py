"""Operations, scouting notes, weather, decision support, reports and analytics."""
import uuid
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound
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
from app.services import credits, geo, insights, reports, sampling, storage, weather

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
def list_operations(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None,
                    status: str | None = None, kind: str | None = None):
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
    return NoteOut(id=n.id, field_id=n.field_id, author_id=n.author_id, lon=p.x, lat=p.y, color=n.color, category=n.category,
                   subcategory=n.subcategory, text=n.text, photos=[f"/api/v1/notes/{n.id}/photos/{i}" for i in range(len(n.photos))],
                   observed_at=n.observed_at, created_at=n.created_at, status=n.status, resolved_at=n.resolved_at, severity=n.severity,
                   client_id=n.client_id, author_name=names.get(("u", n.author_id), ""), field_name=names.get(("f", n.field_id), ""))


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
def list_notes(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None,
               status: str | None = Query(default=None, pattern="^(open|resolved)$")):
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
    return {"location": {"lat": lat, "lon": lon}, "provider": fc.get("provider"), "step_hours": fc.get("step_hours", 1),
            "current": fc.get("current"), "current_units": fc.get("current_units"),
            "daily": fc.get("daily"), "daily_units": fc.get("daily_units"), "hourly": fc.get("hourly"),
            "spray_windows": weather.spray_windows(fc)}


@router.get("/fields/{field_id}/weather/season")
def field_weather_season(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), start: date | None = None,
                         base_temp: float = Query(default=10, ge=0, le=15)):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    lat, lon = _centroid(f)
    start = start or date(date.today().year, 1, 1)
    if (date.today() - start).days > 400:
        raise BadRequest("start must be within the last 400 days")
    return weather.season_summary(ctx.db, lat, lon, start, base_temp)


# ------------------------------------------------------------------ insights & reports
def _series(ctx: OrgContext, field_id, index: str) -> list[dict]:
    rows = ctx.db.scalars(select(IndexObservation).where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id == field_id,
                                                         IndexObservation.index == index, IndexObservation.valid_fraction >= 0.5)
                          .order_by(IndexObservation.acquired_on))
    return [{"date": o.acquired_on.isoformat(), "mean": o.mean, "median": o.median, "std": o.std, "p10": o.p10, "p90": o.p90,
             "valid_fraction": o.valid_fraction} for o in rows]


def _latest_zones(ctx: OrgContext, field_id) -> list[dict]:
    zm = ctx.db.scalars(select(ZoneMap).where(ZoneMap.org_id == ctx.org.id, ZoneMap.field_id == field_id).order_by(ZoneMap.created_at.desc())).first()
    return [{"zone_class": z.zone_class, "area_ha": z.area_ha, "mean_value": z.mean_value} for z in zm.zones] if zm else []


def _soil_recs(ctx: OrgContext, field_id) -> list[dict]:
    plan = ctx.db.scalars(select(SamplingPlan).where(SamplingPlan.org_id == ctx.org.id, SamplingPlan.field_id == field_id)
                          .order_by(SamplingPlan.created_at.desc())).first()
    return sampling.recommendations([p.results for p in plan.points if p.results]) if plan else []


@router.get("/fields/{field_id}/insights")
def field_insights(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    ndvi = _series(ctx, field_id, "ndvi")
    return {"method": "statistical-and-rule-based", "observations": len(ndvi), "trend_ndvi_per_10d": insights.growth_trend(ndvi),
            "recommendations": insights.field_insights(ndvi, _series(ctx, field_id, "ndmi"), _latest_zones(ctx, field_id), _soil_recs(ctx, field_id))}


@router.get("/fields/{field_id}/report.pdf")
def field_report(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.reports_create)), season_id: uuid.UUID | None = None):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    crop_q = select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == ctx.org.id)
    if season_id:
        crop_q = crop_q.where(FieldSeason.season_id == season_id)
    crop = ctx.db.scalars(crop_q.order_by(FieldSeason.created_at.desc())).first()
    ndvi = _series(ctx, f.id, "ndvi")
    ops = ctx.db.scalars(select(Operation).where(Operation.org_id == ctx.org.id, Operation.field_id == f.id).order_by(Operation.planned_date)).all()
    with credits.metered(ctx.db, ctx.org.id, "report_pdf", user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform):
        lat, lon = _centroid(f)
        try:
            start = (crop.sowing_date if crop and crop.sowing_date else date.today() - timedelta(days=120))
            wx = weather.season_summary(ctx.db, lat, lon, start)
        except Exception:  # noqa: BLE001 - report still useful without weather
            wx = None
        pdf = reports.field_report(
            ctx.org.name, {"name": f.name, "area_ha": f.area_ha},
            {"crop": crop.crop, "variety": crop.variety, "sowing_date": crop.sowing_date} if crop else None,
            ndvi, _latest_zones(ctx, f.id),
            [{"kind": o.kind, "status": o.status, "planned_date": o.planned_date, "completed_date": o.completed_date, "inputs": o.inputs} for o in ops],
            wx, insights.field_insights(ndvi, _series(ctx, f.id, "ndmi"), _latest_zones(ctx, f.id), _soil_recs(ctx, f.id)))
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="field-report-{f.id}.pdf"'})


# ------------------------------------------------------------------ analytics
@router.get("/analytics/overview")
def analytics(ctx: OrgContext = Depends(require(Perm.fields_read)), season_id: uuid.UUID | None = None):
    org = ctx.org.id
    n_fields, total_ha = ctx.db.execute(select(func.count(Field.id), func.coalesce(func.sum(Field.area_ha), 0)).where(Field.org_id == org)).one()
    crop_q = select(FieldSeason.crop, func.count(), func.sum(Field.area_ha)).join(Field, Field.id == FieldSeason.field_id).where(FieldSeason.org_id == org)
    if season_id:
        crop_q = crop_q.where(FieldSeason.season_id == season_id)
    crops = [{"crop": c, "fields": n, "area_ha": round(float(a or 0), 2)} for c, n, a in ctx.db.execute(crop_q.group_by(FieldSeason.crop))]
    ops = {s: n for s, n in ctx.db.execute(select(Operation.status, func.count()).where(Operation.org_id == org).group_by(Operation.status))}
    since = date.today() - timedelta(days=30)
    usage = [{"action": a, "count": n, "credits": int(c or 0)} for a, n, c in ctx.db.execute(
        select(UsageEvent.action, func.count(), func.sum(UsageEvent.credits)).where(UsageEvent.org_id == org, UsageEvent.created_at >= since).group_by(UsageEvent.action))]
    spent = ctx.db.scalar(select(func.coalesce(func.sum(CreditTransaction.amount), 0)).where(
        CreditTransaction.org_id == org, CreditTransaction.kind.in_(["charge", "refund"]), CreditTransaction.created_at >= since))
    sub = (select(IndexObservation.field_id, IndexObservation.mean, IndexObservation.acquired_on,
                  func.row_number().over(partition_by=IndexObservation.field_id, order_by=IndexObservation.acquired_on.desc()).label("rn"))
           .where(IndexObservation.org_id == org, IndexObservation.index == "ndvi", IndexObservation.mean.is_not(None)).subquery())
    vigor = [{"field_id": str(fid), "name": name, "ndvi": round(m, 3), "date": d.isoformat(), "area_ha": ha}
             for fid, m, d, name, ha in ctx.db.execute(select(sub.c.field_id, sub.c.mean, sub.c.acquired_on, Field.name, Field.area_ha)
                                                       .join(Field, Field.id == sub.c.field_id).where(sub.c.rn == 1).order_by(sub.c.mean))]
    return {"fields": n_fields, "area_ha": round(float(total_ha), 2), "crops": crops, "operations": ops,
            "credits_spent_30d": -int(spent), "usage_30d": usage, "field_vigor": vigor,
            "wallet_balance": credits.get_wallet(ctx.db, org).balance}

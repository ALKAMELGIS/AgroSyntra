import json
import uuid

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.api.deps import OrgContext, get_org_context, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, Conflict
from app.core.permissions import Perm
from app.models import Farm, Field, FieldSeason, IndexObservation, Season
from app.schemas.common import CropIn, CropOut, FarmIn, FarmOut, FieldIn, FieldOut, FieldUpdate, SeasonIn, SeasonOut
from app.services import billing, geo
from app.services.audit import audit

router = APIRouter(tags=["farms & fields"])


# ------------------------------------------------------------------ farms
@router.get("/farms", response_model=list[FarmOut])
def list_farms(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return ctx.db.scalars(select(Farm).where(Farm.org_id == ctx.org.id).order_by(Farm.name)).all()


@router.post("/farms", response_model=FarmOut, status_code=201)
def create_farm(body: FarmIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = Farm(org_id=ctx.org.id, **body.model_dump())
    ctx.db.add(f)
    ctx.db.commit()
    return f


@router.patch("/farms/{farm_id}", response_model=FarmOut)
def update_farm(farm_id: uuid.UUID, body: FarmIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Farm, farm_id, ctx.org.id, "Farm")
    f.name, f.description = body.name, body.description
    ctx.db.commit()
    return f


@router.delete("/farms/{farm_id}", status_code=204)
def delete_farm(farm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    ctx.db.delete(get_owned(ctx.db, Farm, farm_id, ctx.org.id, "Farm"))
    ctx.db.commit()


# ------------------------------------------------------------------ seasons
@router.get("/seasons", response_model=list[SeasonOut])
def list_seasons(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return ctx.db.scalars(select(Season).where(Season.org_id == ctx.org.id).order_by(Season.start_date.desc())).all()


@router.post("/seasons", response_model=SeasonOut, status_code=201)
def create_season(body: SeasonIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    if body.end_date <= body.start_date:
        raise BadRequest("end_date must be after start_date")
    if ctx.db.scalars(select(Season).where(Season.org_id == ctx.org.id, Season.name == body.name)).first():
        raise Conflict("Season with this name exists")
    s = Season(org_id=ctx.org.id, **body.model_dump())
    ctx.db.add(s)
    ctx.db.commit()
    return s


@router.delete("/seasons/{season_id}", status_code=204)
def delete_season(season_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    ctx.db.delete(get_owned(ctx.db, Season, season_id, ctx.org.id, "Season"))
    ctx.db.commit()


# ------------------------------------------------------------------ fields
def field_out(f: Field, latest_ndvi: float | None = None) -> FieldOut:
    shp = geo.from_db(f.geom)
    c = shp.centroid
    return FieldOut(id=f.id, name=f.name, farm_id=f.farm_id, area_ha=f.area_ha, notes=f.notes,
                    geometry=geo.geojson_of(f.geom), centroid=[c.x, c.y], bbox=list(shp.bounds),
                    crops=[CropOut.model_validate(c) for c in f.crops], latest_ndvi=latest_ndvi, created_at=f.created_at)


def _latest_ndvi(ctx: OrgContext, field_ids: list[uuid.UUID]) -> dict[uuid.UUID, float]:
    if not field_ids:
        return {}
    sub = (select(IndexObservation.field_id, IndexObservation.mean,
                  func.row_number().over(partition_by=IndexObservation.field_id, order_by=IndexObservation.acquired_on.desc()).label("rn"))
           .where(IndexObservation.org_id == ctx.org.id, IndexObservation.index == "ndvi",
                  IndexObservation.field_id.in_(field_ids), IndexObservation.mean.is_not(None)).subquery())
    return {fid: m for fid, m in ctx.db.execute(select(sub.c.field_id, sub.c.mean).where(sub.c.rn == 1))}


@router.get("/fields", response_model=list[FieldOut])
def list_fields(ctx: OrgContext = Depends(require(Perm.fields_read)), farm_id: uuid.UUID | None = None,
                season_id: uuid.UUID | None = None, q: str | None = Query(default=None, max_length=100)):
    stmt = select(Field).where(Field.org_id == ctx.org.id).options(selectinload(Field.crops)).order_by(Field.name)
    if farm_id:
        stmt = stmt.where(Field.farm_id == farm_id)
    if q:
        stmt = stmt.where(Field.name.ilike(f"%{q}%"))
    if season_id:
        stmt = stmt.where(Field.id.in_(select(FieldSeason.field_id).where(FieldSeason.season_id == season_id)))
    fields = ctx.db.scalars(stmt).all()
    latest = _latest_ndvi(ctx, [f.id for f in fields])
    return [field_out(f, latest.get(f.id)) for f in fields]


def _check_farm(ctx: OrgContext, farm_id: uuid.UUID | None) -> None:
    if farm_id:
        get_owned(ctx.db, Farm, farm_id, ctx.org.id, "Farm")


@router.post("/fields", response_model=FieldOut, status_code=201)
def create_field(body: FieldIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    _check_farm(ctx, body.farm_id)
    try:
        mp, ha = geo.validate_field_geometry(body.geometry)
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    billing.check_field_limits(ctx.db, ctx.org.id, ha, user=ctx.user)
    f = Field(org_id=ctx.org.id, farm_id=body.farm_id, name=body.name, geom=geo.to_db(mp), area_ha=ha, notes=body.notes)
    ctx.db.add(f)
    audit(ctx.db, "field.created", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", data={"name": body.name, "ha": ha})
    ctx.db.commit()
    ctx.db.refresh(f)
    return field_out(f)


@router.post("/fields/import", response_model=list[FieldOut], status_code=201)
async def import_fields(file: UploadFile = File(...), farm_id: uuid.UUID | None = None, ctx: OrgContext = Depends(require(Perm.fields_write))):
    data = await file.read()
    if len(data) > get_settings().max_upload_mb * 1024 * 1024:
        raise BadRequest("File too large")
    _check_farm(ctx, farm_id)
    try:
        feats = geo.parse_upload(file.filename or "", data)
        parsed = [(ft["name"][:200], *geo.validate_field_geometry(ft["geometry"])) for ft in feats]
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    billing.check_field_limits(ctx.db, ctx.org.id, sum(p[2] for p in parsed), len(parsed), user=ctx.user)
    created = []
    for name, mp, ha in parsed:
        f = Field(org_id=ctx.org.id, farm_id=farm_id, name=name, geom=geo.to_db(mp), area_ha=ha)
        ctx.db.add(f)
        created.append(f)
    audit(ctx.db, "field.imported", actor_id=ctx.user.id, org_id=ctx.org.id, data={"count": len(created), "file": file.filename})
    ctx.db.commit()
    for f in created:
        ctx.db.refresh(f)
    return [field_out(f) for f in created]


@router.get("/fields/export.geojson")
def export_fields(ctx: OrgContext = Depends(require(Perm.fields_read))):
    fields = ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id).order_by(Field.name)).all()
    fc = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": geo.geojson_of(f.geom), "properties": {"id": str(f.id), "name": f.name, "area_ha": f.area_ha}} for f in fields]}
    return Response(json.dumps(fc), media_type="application/geo+json",
                    headers={"Content-Disposition": 'attachment; filename="agrosyntra-fields.geojson"'})


@router.get("/fields/{field_id}", response_model=FieldOut)
def get_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return field_out(f, _latest_ndvi(ctx, [f.id]).get(f.id))


@router.patch("/fields/{field_id}", response_model=FieldOut)
def update_field(field_id: uuid.UUID, body: FieldUpdate, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    data = body.model_dump(exclude_unset=True)
    if "farm_id" in data:
        _check_farm(ctx, data["farm_id"])
        f.farm_id = data["farm_id"]
    if data.get("name"):
        f.name = data["name"]
    if data.get("notes") is not None:
        f.notes = data["notes"]
    if data.get("geometry"):
        try:
            mp, ha = geo.validate_field_geometry(data["geometry"])
        except geo.GeometryError as e:
            raise BadRequest(str(e)) from e
        billing.check_field_limits(ctx.db, ctx.org.id, ha - f.area_ha, 0, user=ctx.user)
        f.geom, f.area_ha = geo.to_db(mp), ha
    ctx.db.commit()
    ctx.db.refresh(f)
    return field_out(f)


@router.delete("/fields/{field_id}", status_code=204)
def delete_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    audit(ctx.db, "field.deleted", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=f.id, data={"name": f.name})
    ctx.db.delete(f)
    ctx.db.commit()


@router.put("/fields/{field_id}/crops", response_model=CropOut)
def set_crop(field_id: uuid.UUID, body: CropIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    get_owned(ctx.db, Season, body.season_id, ctx.org.id, "Season")
    fs = ctx.db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.season_id == body.season_id)).first()
    if fs is None:
        fs = FieldSeason(org_id=ctx.org.id, field_id=f.id, season_id=body.season_id, crop=body.crop)
        ctx.db.add(fs)
    for k, v in body.model_dump().items():
        setattr(fs, k, v)
    ctx.db.commit()
    return fs


@router.delete("/fields/{field_id}/crops/{season_id}", status_code=204)
def delete_crop(field_id: uuid.UUID, season_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    fs = ctx.db.scalars(select(FieldSeason).where(FieldSeason.field_id == field_id, FieldSeason.season_id == season_id,
                                                  FieldSeason.org_id == ctx.org.id)).first()
    if fs:
        ctx.db.delete(fs)
        ctx.db.commit()


@router.get("/fields/{field_id}/summary")
def field_summary(field_id: uuid.UUID, ctx: OrgContext = Depends(get_org_context)):
    """Counts used by the field page header and badges."""
    ctx.require(Perm.fields_read)
    from app.models import Note, Operation, Prescription, SamplingPlan, ZoneMap

    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")

    def count(model):
        return ctx.db.scalar(select(func.count(model.id)).where(model.org_id == ctx.org.id, model.field_id == field_id))

    return {"zone_maps": count(ZoneMap), "prescriptions": count(Prescription), "sampling_plans": count(SamplingPlan),
            "operations": count(Operation), "notes": count(Note), "observations": count(IndexObservation)}

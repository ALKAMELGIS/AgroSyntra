"""Greenhouse registry (phase 1): a greenhouse is a field with a greenhouse profile, registered on an existing field or
drawn as a rectangle from its centre, length, width and bearing; and the files attached to it (photos, drawings,
layout plans, inspection documents…), kept in the platform's storage."""

import math
import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import Response
from pydantic import BaseModel, ValidationError
from pydantic import Field as PField
from shapely.geometry import Polygon, mapping
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, Conflict, NotFound
from app.core.permissions import Perm
from app.models import Attachment, Farm, Field, Greenhouse
from app.services import billing, geo, storage
from app.services.audit import audit

router = APIRouter(tags=["greenhouses"])

TYPES = ["glasshouse", "plastic", "net_house", "shade_house", "hydroponic", "cea"]
STATUSES = ["active", "idle", "cleaning", "maintenance", "closed"]
SYSTEMS = ["soil", "hydroponic", "coco_peat", "rockwool", "perlite", "mixed", "other"]
CATEGORIES = ["photo", "drawing", "layout", "equipment", "inspection", "general", "other"]
# what may be attached: pictures, PDF, office / CSV files, drawings
FILE_TYPES = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf", "text/csv": "csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.ms-excel": "xls",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/msword": "doc",
    "image/vnd.dwg": "dwg", "application/acad": "dwg", "application/dxf": "dxf",
}
EXT_TYPES = {ext: ct for ct, ext in FILE_TYPES.items()} | {"jpeg": "image/jpeg"}


class Profile(BaseModel):
    code: str = PField(min_length=1, max_length=40)
    gh_type: str = PField(default="plastic", max_length=60)
    structure_type: str = PField(default="", max_length=60)
    status: str = PField(default="active", pattern="^(" + "|".join(STATUSES) + ")$")
    manager: str = PField(default="", max_length=120)
    supervisor: str = PField(default="", max_length=120)
    registered_on: date | None = None
    total_area_m2: float | None = PField(default=None, gt=0, le=1_000_000)
    cultivated_m2: float | None = PField(default=None, gt=0, le=1_000_000)
    length_m: float | None = PField(default=None, gt=0, le=2000)
    width_m: float | None = PField(default=None, gt=0, le=2000)
    height_m: float | None = PField(default=None, gt=0, le=50)
    sections: int | None = PField(default=None, ge=0, le=1000)
    rows: int | None = PField(default=None, ge=0, le=10_000)
    plants: int | None = PField(default=None, ge=0, le=10_000_000)
    production_system: str = PField(default="", max_length=60)
    structure_material: str = PField(default="", max_length=80)
    roof_type: str = PField(default="", max_length=80)
    ventilation: str = PField(default="", max_length=80)
    shading: str = PField(default="", max_length=80)
    infrastructure: list[str] = PField(default_factory=list, max_length=30)
    notes: str = PField(default="", max_length=4000)


class GreenhouseIn(Profile):
    name: str = PField(min_length=1, max_length=200)
    farm_id: uuid.UUID | None = None
    # where: an existing field, or a rectangle from its centre, length × width and the bearing of its length (° from north)
    field_id: uuid.UUID | None = None
    center: tuple[float, float] | None = None
    bearing: float = PField(default=0, ge=-360, le=360)


class GreenhousePatch(BaseModel):
    name: str | None = PField(default=None, min_length=1, max_length=200)
    farm_id: uuid.UUID | None = None
    profile: dict[str, Any] = PField(default_factory=dict)


def rectangle(center: tuple[float, float], length: float, width: float, bearing_deg: float) -> dict:
    """A length × width rectangle (metres) centred on [lon, lat], its length along `bearing_deg` (clockwise from north)."""
    from shapely.geometry import Point

    # a transverse Mercator on the centre itself: scale 1 and grid north = true north there, so the sizes are true
    crs = f"+proj=tmerc +lat_0={center[1]} +lon_0={center[0]} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"
    pt = Point(0, 0)
    b = math.radians(bearing_deg)
    ux, uy = math.sin(b), math.cos(b)  # along the length (east, north)
    vx, vy = math.cos(b), -math.sin(b)  # across
    hl, hw = length / 2, width / 2
    pts = [(pt.x + sx * hl * ux + sy * hw * vx, pt.y + sx * hl * uy + sy * hw * vy) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    return mapping(geo.project(Polygon(pts), crs, "EPSG:4326"))


def out(g: Greenhouse, f: Field, files: int = 0) -> dict:
    cult = g.cultivated_m2 or g.total_area_m2
    return {
        "id": str(g.id), "field_id": str(f.id), "location_id": f.location_id, "name": f.name, "farm_id": str(f.farm_id) if f.farm_id else None, "area_m2": round(f.area_ha * 10_000, 1),
        "bbox": list(geo.from_db(f.geom).bounds), "files": files,
        "plant_density": round(g.plants / cult, 3) if g.plants and cult else None,
        **{k: (v.isoformat() if isinstance(v, date) else v) for k in Profile.model_fields for v in [getattr(g, k)]},
    }


def _counts(ctx: OrgContext, ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = ctx.db.execute(select(Attachment.entity_id).where(Attachment.org_id == ctx.org.id, Attachment.entity == "greenhouse", Attachment.entity_id.in_(ids))).scalars().all()
    c: dict[uuid.UUID, int] = {}
    for r in rows:
        c[r] = c.get(r, 0) + 1
    return c


@router.get("/greenhouses/options")
def options(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return {"types": TYPES, "statuses": STATUSES, "systems": SYSTEMS, "categories": CATEGORIES}


@router.get("/greenhouses")
def list_greenhouses(ctx: OrgContext = Depends(require(Perm.fields_read))):
    rows = ctx.db.execute(select(Greenhouse, Field).join(Field, Field.id == Greenhouse.field_id).where(Greenhouse.org_id == ctx.org.id).order_by(Greenhouse.code)).all()
    c = _counts(ctx, [g.id for g, _ in rows])
    return [out(g, f, c.get(g.id, 0)) for g, f in rows]


def _get(ctx: OrgContext, field_id: uuid.UUID) -> tuple[Greenhouse, Field]:
    g = ctx.db.scalar(select(Greenhouse).where(Greenhouse.org_id == ctx.org.id, Greenhouse.field_id == field_id))
    if not g:
        raise NotFound("Greenhouse")
    return g, ctx.db.get(Field, g.field_id)


@router.get("/greenhouses/{field_id}")
def get_greenhouse(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    g, f = _get(ctx, field_id)
    return out(g, f, _counts(ctx, [g.id]).get(g.id, 0))


def _check_code(ctx: OrgContext, code: str, own: uuid.UUID | None = None):
    other = ctx.db.scalar(select(Greenhouse).where(Greenhouse.org_id == ctx.org.id, Greenhouse.code == code))
    if other and other.id != own:
        raise Conflict(f"Greenhouse ID {code} is already used")


@router.post("/greenhouses", status_code=201)
def create_greenhouse(body: GreenhouseIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    _check_code(ctx, body.code)
    if body.farm_id:
        get_owned(ctx.db, Farm, body.farm_id, ctx.org.id, "Farm")
    if body.field_id:
        f = get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
        if ctx.db.scalar(select(Greenhouse).where(Greenhouse.field_id == f.id)):
            raise Conflict("This field is already a greenhouse")
        f.name = body.name
        if body.farm_id:
            f.farm_id = body.farm_id
    else:
        if not body.center or not body.length_m or not body.width_m:
            raise BadRequest("Give an existing field, or a centre with a length and a width")
        try:
            mp, ha = geo.validate_field_geometry(rectangle(body.center, body.length_m, body.width_m, body.bearing))
        except geo.GeometryError as e:
            raise BadRequest(str(e)) from e
        billing.check_field_limits(ctx.db, ctx.org.id, ha, user=ctx.user)
        f = Field(org_id=ctx.org.id, farm_id=body.farm_id, name=body.name, geom=geo.to_db(mp), area_ha=ha, irrigation="drip")
        ctx.db.add(f)
        ctx.db.flush()
    data = body.model_dump(include=set(Profile.model_fields))
    if not data.get("total_area_m2"):
        data["total_area_m2"] = round(f.area_ha * 10_000, 1)
    g = Greenhouse(org_id=ctx.org.id, field_id=f.id, **data)
    ctx.db.add(g)
    audit(ctx.db, "greenhouse.created", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", data={"code": body.code, "field": str(f.id)})
    ctx.db.commit()
    return out(g, f)


@router.patch("/greenhouses/{field_id}")
def update_greenhouse(field_id: uuid.UUID, body: GreenhousePatch, ctx: OrgContext = Depends(require(Perm.fields_write))):
    g, f = _get(ctx, field_id)
    cur = {k: getattr(g, k) for k in Profile.model_fields}
    try:
        merged = Profile.model_validate({**cur, **body.profile})  # validated as a whole
    except ValidationError as e:
        raise RequestValidationError(e.errors(include_url=False, include_context=False)) from None
    if merged.code != g.code:
        _check_code(ctx, merged.code, g.id)
    for k, v in merged.model_dump().items():
        setattr(g, k, v)
    if body.name:
        f.name = body.name
    if "farm_id" in body.model_fields_set:
        if body.farm_id:
            get_owned(ctx.db, Farm, body.farm_id, ctx.org.id, "Farm")
        f.farm_id = body.farm_id
    audit(ctx.db, "greenhouse.updated", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", data={"code": g.code, "keys": sorted(body.profile)})
    ctx.db.commit()
    return out(g, f, _counts(ctx, [g.id]).get(g.id, 0))


@router.delete("/greenhouses/{field_id}", status_code=204)
def delete_greenhouse(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Removes the greenhouse profile and its files; the field (its polygon, crops, operations) stays."""
    g, _ = _get(ctx, field_id)
    for a in ctx.db.scalars(select(Attachment).where(Attachment.org_id == ctx.org.id, Attachment.entity == "greenhouse", Attachment.entity_id == g.id)):
        storage.delete(a.key)
        ctx.db.delete(a)
    audit(ctx.db, "greenhouse.deleted", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", data={"code": g.code})
    ctx.db.delete(g)
    ctx.db.commit()


# ------------------------------------------------------------------ files
def att_out(a: Attachment) -> dict:
    return {"id": str(a.id), "category": a.category, "caption": a.caption, "filename": a.filename, "content_type": a.content_type, "size": a.size,
            "created_at": a.created_at.isoformat(), "uploaded_by": str(a.uploaded_by) if a.uploaded_by else None, "url": f"/api/v1/attachments/{a.id}"}


@router.get("/greenhouses/{field_id}/files")
def list_files(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    g, _ = _get(ctx, field_id)
    q = select(Attachment).where(Attachment.org_id == ctx.org.id, Attachment.entity == "greenhouse", Attachment.entity_id == g.id).order_by(Attachment.created_at.desc())
    return [att_out(a) for a in ctx.db.scalars(q)]


@router.post("/greenhouses/{field_id}/files", status_code=201)
async def add_file(field_id: uuid.UUID, file: UploadFile = File(...), category: str = Form("general"), caption: str = Form(""),
                   ctx: OrgContext = Depends(require(Perm.fields_write))):
    g, f = _get(ctx, field_id)
    if category not in CATEGORIES:
        raise BadRequest(f"Category must be one of {CATEGORIES}")
    name = (file.filename or "file").rsplit("/", 1)[-1][:200]
    ctype = file.content_type or ""
    ext = FILE_TYPES.get(ctype)
    if not ext:  # some browsers send no type for .dwg / .csv: go by the extension
        e = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if e in EXT_TYPES:
            ext = "jpg" if e == "jpeg" else e
            ctype = EXT_TYPES[e]
        else:
            raise BadRequest("Images, PDF, Excel, CSV, Word or CAD drawings only")
    data = await file.read()
    if not data:
        raise BadRequest("The file is empty")
    if len(data) > get_settings().max_upload_mb * 1024 * 1024:
        raise BadRequest(f"Files up to {get_settings().max_upload_mb} MB")
    a = Attachment(org_id=ctx.org.id, field_id=f.id, entity="greenhouse", entity_id=g.id, category=category, caption=caption[:300], filename=name,
                   content_type=ctype, size=len(data), key=storage.put(f"orgs/{ctx.org.id}/greenhouses/{g.id}", data, ext), uploaded_by=ctx.user.id)
    ctx.db.add(a)
    ctx.db.commit()
    return att_out(a)


@router.get("/attachments/{att_id}")
def get_file(att_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    a = get_owned(ctx.db, Attachment, att_id, ctx.org.id, "File")
    inline = a.content_type.startswith("image/") or a.content_type == "application/pdf"
    return Response(storage.get(a.key), media_type=a.content_type,
                    headers={"Content-Disposition": f'{"inline" if inline else "attachment"}; filename="{a.filename.replace(chr(34), "")}"'})


@router.delete("/attachments/{att_id}", status_code=204)
def delete_file(att_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    a = get_owned(ctx.db, Attachment, att_id, ctx.org.id, "File")
    storage.delete(a.key)
    ctx.db.delete(a)
    ctx.db.commit()

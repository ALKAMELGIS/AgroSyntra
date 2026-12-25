import json
import re
import uuid
from datetime import UTC, date, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, File, Query, UploadFile
from fastapi.responses import Response
from shapely.geometry import mapping
from shapely.ops import unary_union
from sqlalchemy import func, select, update
from sqlalchemy.orm import selectinload

from app.api.deps import OrgContext, get_org_context, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, Conflict
from app.core.permissions import Perm
from app.models import Farm, Field, FieldFavorite, FieldGroup, FieldSeason, IndexObservation, Season
from app.schemas.common import (
    CropIn,
    CropOut,
    FarmIn,
    FarmOut,
    FieldGroupIn,
    FieldGroupOut,
    FieldIn,
    FieldMergeIn,
    FieldOut,
    FieldSplitIn,
    FieldUpdate,
    SeasonIn,
    SeasonOut,
)
from app.services import billing, exports, geo, monitoring, storage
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


@router.patch("/seasons/{season_id}", response_model=SeasonOut)
def update_season(season_id: uuid.UUID, body: SeasonIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    s = get_owned(ctx.db, Season, season_id, ctx.org.id, "Season")
    if body.end_date <= body.start_date:
        raise BadRequest("end_date must be after start_date")
    s.name, s.start_date, s.end_date = body.name, body.start_date, body.end_date
    ctx.db.commit()
    return s


@router.delete("/seasons/{season_id}", status_code=204)
def delete_season(season_id: uuid.UUID, force: bool = False, ctx: OrgContext = Depends(require(Perm.fields_write))):
    s = get_owned(ctx.db, Season, season_id, ctx.org.id, "Season")
    n = ctx.db.scalar(select(func.count(FieldSeason.id)).where(FieldSeason.season_id == s.id))
    if n and not force:
        raise Conflict(f"{n} field crop record(s) belong to this season and would be deleted too")
    ctx.db.delete(s)
    ctx.db.commit()


# ------------------------------------------------------------------ field groups
@router.get("/field-groups", response_model=list[FieldGroupOut])
def list_groups(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return ctx.db.scalars(select(FieldGroup).where(FieldGroup.org_id == ctx.org.id).order_by(FieldGroup.name)).all()


@router.post("/field-groups", response_model=FieldGroupOut, status_code=201)
def create_group(body: FieldGroupIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    if ctx.db.scalars(select(FieldGroup).where(FieldGroup.org_id == ctx.org.id, FieldGroup.name == body.name)).first():
        raise Conflict("A group with this name exists")
    g = FieldGroup(org_id=ctx.org.id, **body.model_dump())
    ctx.db.add(g)
    ctx.db.commit()
    return g


@router.patch("/field-groups/{group_id}", response_model=FieldGroupOut)
def update_group(group_id: uuid.UUID, body: FieldGroupIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    g = get_owned(ctx.db, FieldGroup, group_id, ctx.org.id, "Group")
    g.name, g.color = body.name, body.color
    ctx.db.commit()
    return g


@router.delete("/field-groups/{group_id}", status_code=204)
def delete_group(group_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    g = get_owned(ctx.db, FieldGroup, group_id, ctx.org.id, "Group")
    # fields keep existing and leave the group: done here, not left to the database's ON DELETE
    ctx.db.execute(update(Field).where(Field.group_id == g.id, Field.org_id == ctx.org.id).values(group_id=None))
    ctx.db.delete(g)
    ctx.db.commit()


# ------------------------------------------------------------------ fields
def field_out(f: Field, latest: tuple[float, date] | None = None, favorite: bool = False) -> FieldOut:
    shp = geo.from_db(f.geom)
    c = shp.centroid
    return FieldOut(
        id=f.id,
        location_id=f.location_id,
        name=f.name,
        farm_id=f.farm_id,
        area_ha=f.area_ha,
        notes=f.notes,
        geometry=geo.geojson_of(f.geom),
        centroid=[c.x, c.y],
        bbox=list(shp.bounds),
        crops=[CropOut.model_validate(c) for c in sorted(f.crops, key=lambda x: x.sowing_date or date.min, reverse=True)],
        latest_ndvi=latest[0] if latest else None,
        latest_ndvi_date=latest[1] if latest else None,
        created_at=f.created_at,
        group_id=f.group_id,
        status=f.status,
        irrigation=f.irrigation,
        soil_type=f.soil_type,
        is_favorite=favorite,
        geom_updated_at=f.geom_updated_at,
        display=f.display or {},
    )


def _latest_ndvi(ctx: OrgContext, field_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[float, date]]:
    if not field_ids:
        return {}
    sub = (
        select(
            IndexObservation.field_id,
            IndexObservation.mean,
            IndexObservation.acquired_on,
            func.row_number().over(partition_by=IndexObservation.field_id, order_by=IndexObservation.acquired_on.desc()).label("rn"),
        )
        .where(IndexObservation.org_id == ctx.org.id, IndexObservation.index == "ndvi", IndexObservation.field_id.in_(field_ids), IndexObservation.mean.is_not(None))
        .subquery()
    )
    return {fid: (m, d) for fid, m, d in ctx.db.execute(select(sub.c.field_id, sub.c.mean, sub.c.acquired_on).where(sub.c.rn == 1))}


def _favorites(ctx: OrgContext) -> set[uuid.UUID]:
    return set(ctx.db.scalars(select(FieldFavorite.field_id).where(FieldFavorite.user_id == ctx.user.id, FieldFavorite.org_id == ctx.org.id)))


def _out(ctx: OrgContext, f: Field) -> FieldOut:
    return field_out(f, _latest_ndvi(ctx, [f.id]).get(f.id), f.id in _favorites(ctx))


def _invalidate_analyses(ctx: OrgContext, f: Field) -> None:
    """The boundary changed: stored index statistics/rasters describe the old shape — drop them. Zone maps are kept
    (they hold the user's work) but are reported as `stale` from now on."""
    for o in ctx.db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id)):
        if o.image_key:
            storage.delete(o.image_key)
            storage.delete(storage.sibling(o.image_key, "c"))
        ctx.db.delete(o)
    f.geom_updated_at = datetime.now(UTC)


@router.get("/fields", response_model=list[FieldOut])
def list_fields(
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    farm_id: uuid.UUID | None = None,
    season_id: uuid.UUID | None = None,
    group_id: uuid.UUID | None = None,
    status: str | None = Query(default=None, pattern="^(active|fallow|archived)$"),
    q: str | None = Query(default=None, max_length=100),
):
    stmt = select(Field).where(Field.org_id == ctx.org.id).options(selectinload(Field.crops)).order_by(Field.name)
    if farm_id:
        stmt = stmt.where(Field.farm_id == farm_id)
    if group_id:
        stmt = stmt.where(Field.group_id == group_id)
    if status:
        stmt = stmt.where(Field.status == status)
    if q:
        stmt = stmt.where(Field.name.ilike(f"%{q}%"))
    if season_id:
        stmt = stmt.where(Field.id.in_(select(FieldSeason.field_id).where(FieldSeason.season_id == season_id)))
    fields = ctx.db.scalars(stmt).all()
    latest = _latest_ndvi(ctx, [f.id for f in fields])
    fav = _favorites(ctx)
    return [field_out(f, latest.get(f.id), f.id in fav) for f in fields]


def _check_group(ctx: OrgContext, group_id: uuid.UUID | None) -> None:
    if group_id:
        get_owned(ctx.db, FieldGroup, group_id, ctx.org.id, "Group")


def _check_farm(ctx: OrgContext, farm_id: uuid.UUID | None) -> None:
    if farm_id:
        get_owned(ctx.db, Farm, farm_id, ctx.org.id, "Farm")


@router.post("/fields/detect")
def detect_field(body: dict, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Click on the map → the field's boundary, detected from recent Sentinel-2 imagery (not saved yet)."""
    from app.services import field_detect

    try:
        lon, lat = float(body["lon"]), float(body["lat"])
    except (KeyError, TypeError, ValueError) as e:
        raise BadRequest("lon and lat are required") from e
    tol = min(max(float(body.get("tolerance", 0.07)), 0.03), 0.2)
    return field_detect.detect(lon, lat, tol)


@router.post("/fields", response_model=FieldOut, status_code=201)
def create_field(body: FieldIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.fields_write))):
    _check_farm(ctx, body.farm_id)
    _check_group(ctx, body.group_id)
    try:
        mp, ha = geo.validate_field_geometry(body.geometry)
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    billing.check_field_limits(ctx.db, ctx.org.id, ha, user=ctx.user)
    f = Field(
        org_id=ctx.org.id,
        farm_id=body.farm_id,
        group_id=body.group_id,
        name=body.name,
        geom=geo.to_db(mp),
        area_ha=ha,
        notes=body.notes,
        status=body.status,
        irrigation=body.irrigation,
        soil_type=body.soil_type,
    )
    ctx.db.add(f)
    audit(ctx.db, "field.created", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", data={"name": body.name, "ha": ha})
    ctx.db.commit()
    ctx.db.refresh(f)
    bg.add_task(monitoring.first_scan, f.id)  # its analysis is on the map within moments, without opening the field
    return _out(ctx, f)


def _boundaries(filename: str, data: bytes) -> list[dict]:
    """Field boundaries from GeoJSON / zipped Shapefile, or any GIS file the data layers read (KML, KMZ, File
    Geodatabase, GeoPackage): every polygon becomes a field, named from its name attribute."""
    low = filename.lower()
    if low.endswith((".geojson", ".json")) or (low.endswith(".zip") and b".gdbtable" not in data[:2_000_000] and b".gdb/" not in data[:2_000_000]):
        try:
            return geo.parse_upload(filename, data)
        except geo.GeometryError:
            if not low.endswith(".zip"):
                raise
    from app.services import gis_sources

    try:
        layers = gis_sources.read_file(filename, data)["layers"]
    except gis_sources.SourceError as e:
        raise geo.GeometryError(str(e)) from e
    out = []
    for ly in layers:
        for i, f in enumerate(ly["features"]):
            g = f.get("geometry") or {}
            if g.get("type") not in ("Polygon", "MultiPolygon"):
                continue
            p = f.get("properties") or {}
            nm = next((p[k] for k in ("name", "Name", "NAME", "field", "Field") if p.get(k) not in (None, "")), None) or f"{ly['name']} {i + 1}"
            out.append({"name": str(nm), "geometry": g, "properties": p})
    if not out:
        raise geo.GeometryError("The file has no polygons to use as field boundaries")
    return out


@router.post("/fields/import", response_model=list[FieldOut], status_code=201)
async def import_fields(bg: BackgroundTasks, file: UploadFile = File(...), farm_id: uuid.UUID | None = None, ctx: OrgContext = Depends(require(Perm.fields_write))):
    data = await file.read()
    if len(data) > get_settings().max_upload_mb * 1024 * 1024:
        raise BadRequest("File too large")
    _check_farm(ctx, farm_id)
    try:
        feats = _boundaries(file.filename or "", data)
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
    for f in created[:50]:  # imported boundaries get their first analysis too (a big file waits for the scheduled run)
        bg.add_task(monitoring.first_scan, f.id)
    return [field_out(f) for f in created]


def _fields_fc(fields: list[Field]) -> dict:
    return {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "geometry": geo.geojson_of(f.geom), "properties": {"id": str(f.id), "name": f.name, "area_ha": f.area_ha, "status": f.status, "crop": f.crops[0].crop if f.crops else None}}
            for f in fields
        ],
    }


def _fields_shp(fields: list[Field]) -> bytes:
    return exports.boundaries_shapefile([(f.name, geo.from_db(f.geom), f.area_ha) for f in fields])


@router.get("/fields/export.geojson")
def export_fields(ctx: OrgContext = Depends(require(Perm.fields_read)), ids: str | None = None):
    stmt = select(Field).where(Field.org_id == ctx.org.id).options(selectinload(Field.crops)).order_by(Field.name)
    if ids:
        try:
            stmt = stmt.where(Field.id.in_([uuid.UUID(x) for x in ids.split(",") if x]))
        except ValueError as e:
            raise BadRequest("ids must be comma-separated UUIDs") from e
    fc = _fields_fc(ctx.db.scalars(stmt).all())
    return Response(json.dumps(fc), media_type="application/geo+json", headers={"Content-Disposition": 'attachment; filename="agrosyntra-fields.geojson"'})


@router.post("/fields/merge", response_model=FieldOut, status_code=201)
def merge_fields(body: FieldMergeIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Union of several fields into the first one; the others (and their analyses) are deleted."""
    fields = [get_owned(ctx.db, Field, i, ctx.org.id, "Field") for i in dict.fromkeys(body.field_ids)]
    if len(fields) < 2:
        raise BadRequest("Select at least two different fields")
    union = unary_union([geo.from_db(f.geom) for f in fields]).buffer(0)
    try:
        mp, ha = geo.validate_field_geometry(mapping(union))
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    keep, rest = fields[0], fields[1:]
    keep.geom, keep.area_ha = geo.to_db(mp), ha
    if body.name:
        keep.name = body.name
    _invalidate_analyses(ctx, keep)
    audit(ctx.db, "field.merged", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=keep.id, data={"merged": [str(f.id) for f in rest], "ha": ha})
    ctx.db.commit()
    from app.services.field_purge import purge_field

    for f in rest:
        purge_field(ctx.db, f)  # merged-away fields leave nothing behind
    ctx.db.refresh(keep)
    return _out(ctx, keep)


def _fields_kml(fields: list[Field], title: str) -> bytes:
    from xml.sax.saxutils import escape

    def ring(r) -> str:
        return " ".join(f"{x:.8f},{y:.8f},0" for x, y in r.coords)

    marks = []
    for f in fields:
        polys = "".join(
            "<Polygon><outerBoundaryIs><LinearRing><coordinates>"
            + ring(p.exterior)
            + "</coordinates></LinearRing></outerBoundaryIs>"
            + "".join("<innerBoundaryIs><LinearRing><coordinates>" + ring(h) + "</coordinates></LinearRing></innerBoundaryIs>" for h in p.interiors)
            + "</Polygon>"
            for p in geo.from_db(f.geom).geoms
        )
        crop = f.crops[0].crop if f.crops else ""
        marks.append(
            f'<Placemark><name>{escape(f.name)}</name><ExtendedData><Data name="id"><value>{f.id}</value></Data>'
            f'<Data name="area_ha"><value>{f.area_ha}</value></Data><Data name="crop"><value>{escape(crop)}</value></Data></ExtendedData>'
            f"<MultiGeometry>{polys}</MultiGeometry></Placemark>"
        )
    return ('<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + escape(title) + "</name>" + "".join(marks) + "</Document></kml>").encode()


def _send(fields: list[Field], fmt: str, name: str) -> Response:
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", name).strip("_")[:40] or "fields"
    if fmt == "shp":
        return Response(_fields_shp(fields), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{safe}.zip"'})
    if fmt == "kml":
        return Response(_fields_kml(fields, name), media_type="application/vnd.google-earth.kml+xml", headers={"Content-Disposition": f'attachment; filename="{safe}.kml"'})
    return Response(json.dumps(_fields_fc(fields)), media_type="application/geo+json", headers={"Content-Disposition": f'attachment; filename="{safe}.geojson"'})


@router.get("/fields/export")
def export_fields_as(ids: str, format: str = Query(default="geojson", pattern="^(geojson|shp|kml)$"), name: str = "fields", ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Several fields (a farm, a group, a selection) in one file."""
    try:
        wanted = [uuid.UUID(x) for x in ids.split(",") if x][:2000]
    except ValueError as e:
        raise BadRequest("ids must be comma-separated UUIDs") from e
    rows = ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id, Field.id.in_(wanted)).options(selectinload(Field.crops)).order_by(Field.name)).all()
    if not rows:
        raise BadRequest("No fields to export")
    return _send(list(rows), format, name)


@router.post("/fields/{field_id}/duplicate", response_model=FieldOut, status_code=201)
def duplicate_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """A copy of the field (boundary, farm, group, attributes, map style) — e.g. to try another layout of the same land."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.check_field_limits(ctx.db, ctx.org.id, f.area_ha, 1, user=ctx.user)
    names = set(ctx.db.scalars(select(Field.name).where(Field.org_id == ctx.org.id)))
    base, n = f"{f.name} (copy)"[:200], 2
    name = base
    while name in names:
        name, n = f"{f.name} (copy {n})"[:200], n + 1
    c = Field(
        org_id=ctx.org.id,
        farm_id=f.farm_id,
        group_id=f.group_id,
        name=name,
        geom=f.geom,
        area_ha=f.area_ha,
        notes=f.notes,
        status=f.status,
        irrigation=f.irrigation,
        soil_type=f.soil_type,
        irrigation_config=dict(f.irrigation_config or {}),
        display=dict(f.display or {}),
    )
    ctx.db.add(c)
    audit(ctx.db, "field.duplicated", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=f.id, data={"copy": name})
    ctx.db.commit()
    ctx.db.refresh(c)
    return _out(ctx, c)


@router.get("/fields/{field_id}", response_model=FieldOut)
def get_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    return _out(ctx, get_owned(ctx.db, Field, field_id, ctx.org.id, "Field"))


@router.get("/fields/{field_id}/export")
def export_field(field_id: uuid.UUID, format: str = Query(default="geojson", pattern="^(geojson|shp|kml)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if format == "kml":
        return _send([f], "kml", f.name)
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", f.name).strip("_")[:40] or "field"
    if format == "shp":
        return Response(_fields_shp([f]), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{safe}.zip"'})
    return Response(json.dumps(_fields_fc([f])), media_type="application/geo+json", headers={"Content-Disposition": f'attachment; filename="{safe}.geojson"'})


@router.patch("/fields/{field_id}", response_model=FieldOut)
def update_field(field_id: uuid.UUID, body: FieldUpdate, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    data = body.model_dump(exclude_unset=True)
    if "farm_id" in data:
        _check_farm(ctx, data["farm_id"])
        f.farm_id = data["farm_id"]
    if "group_id" in data:
        _check_group(ctx, data["group_id"])
        f.group_id = data["group_id"]
    if data.get("name"):
        f.name = data["name"]
    for k in ("notes", "irrigation", "soil_type", "status"):
        if data.get(k) is not None:
            setattr(f, k, data[k])
    if "display" in data:
        f.display = {k: v for k, v in (data["display"] or {}).items() if v is not None}
    if data.get("geometry"):
        try:
            mp, ha = geo.validate_field_geometry(data["geometry"])
        except geo.GeometryError as e:
            raise BadRequest(str(e)) from e
        billing.check_field_limits(ctx.db, ctx.org.id, ha - f.area_ha, 0, user=ctx.user)
        f.geom, f.area_ha = geo.to_db(mp), ha
        _invalidate_analyses(ctx, f)
        bg.add_task(monitoring.first_scan, f.id)  # the new shape's analysis is back on the map within moments
        audit(ctx.db, "field.geometry_edited", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=f.id, data={"ha": ha})
    ctx.db.commit()
    ctx.db.refresh(f)
    return _out(ctx, f)


@router.post("/fields/{field_id}/split", response_model=list[FieldOut], status_code=201)
def split_field(field_id: uuid.UUID, body: FieldSplitIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Cut a field with a line: the largest piece keeps the field (and its history), other pieces become new fields
    with the same farm, group and crop records."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    try:
        pieces = sorted(geo.split_by_line(geo.from_db(f.geom), body.line), key=lambda g: -g.area)
        validated = [geo.validate_field_geometry(mapping(pc)) for pc in pieces]
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    billing.check_field_limits(ctx.db, ctx.org.id, 0, len(pieces) - 1, user=ctx.user)
    (mp0, ha0), rest = validated[0], validated[1:]
    f.geom, f.area_ha = geo.to_db(mp0), ha0
    _invalidate_analyses(ctx, f)
    created = [f]
    for i, (mp, ha) in enumerate(rest):
        name = body.names[i + 1] if len(body.names) > i + 1 else f"{f.name} ({i + 2})"
        nf = Field(org_id=ctx.org.id, farm_id=f.farm_id, group_id=f.group_id, name=name[:200], geom=geo.to_db(mp), area_ha=ha, status=f.status, irrigation=f.irrigation, soil_type=f.soil_type)
        ctx.db.add(nf)
        ctx.db.flush()
        for c in f.crops:
            ctx.db.add(
                FieldSeason(
                    org_id=ctx.org.id, field_id=nf.id, season_id=c.season_id, crop=c.crop, variety=c.variety, sowing_date=c.sowing_date, harvest_date=c.harvest_date, expected_yield_t_ha=c.expected_yield_t_ha
                )
            )
        created.append(nf)
    if body.names:
        f.name = body.names[0][:200]
    audit(ctx.db, "field.split", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=f.id, data={"pieces": len(created)})
    ctx.db.commit()
    for x in created:
        ctx.db.refresh(x)
    return [_out(ctx, x) for x in created]


@router.put("/fields/{field_id}/favorite", status_code=204)
def favorite_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if not ctx.db.scalars(select(FieldFavorite).where(FieldFavorite.user_id == ctx.user.id, FieldFavorite.field_id == f.id)).first():
        ctx.db.add(FieldFavorite(org_id=ctx.org.id, user_id=ctx.user.id, field_id=f.id))
        ctx.db.commit()


@router.delete("/fields/{field_id}/favorite", status_code=204)
def unfavorite_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    for fav in ctx.db.scalars(select(FieldFavorite).where(FieldFavorite.user_id == ctx.user.id, FieldFavorite.field_id == field_id)):
        ctx.db.delete(fav)
    ctx.db.commit()


@router.delete("/fields/{field_id}", status_code=204)
def delete_field(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    from app.services.field_purge import purge_field

    audit(ctx.db, "field.deleted", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=f.id, data={"name": f.name})
    purge_field(ctx.db, f)  # the field and every layer, analysis, image, job and record that belongs to it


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
    fs = ctx.db.scalars(select(FieldSeason).where(FieldSeason.field_id == field_id, FieldSeason.season_id == season_id, FieldSeason.org_id == ctx.org.id)).first()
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

    return {
        "zone_maps": count(ZoneMap),
        "prescriptions": count(Prescription),
        "sampling_plans": count(SamplingPlan),
        "operations": count(Operation),
        "notes": count(Note),
        "observations": count(IndexObservation),
    }

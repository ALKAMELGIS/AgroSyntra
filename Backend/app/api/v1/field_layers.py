"""Field data: import soil EC, soil-lab results and as-applied rates from files and show them as maps of the field."""

import uuid
from datetime import date

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.api.v1.yields import _read_upload
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, FieldLayer, Zone, ZoneMap
from app.services import field_layers as fl
from app.services import geo, storage, zoning
from app.services import yield_maps as ym
from app.services.audit import audit

router = APIRouter(tags=["field data"])
KIND_LABEL = {"ec": "Soil EC", "soil": "Soil", "as_applied": "As-applied"}


def _out(x: FieldLayer) -> dict:
    return {
        "id": str(x.id),
        "field_id": str(x.field_id),
        "kind": x.kind,
        "name": x.name,
        "attribute": x.attribute,
        "unit": x.unit,
        "measured_on": x.measured_on.isoformat() if x.measured_on else None,
        "source_file": x.source_file,
        "method": x.method,
        "stats": x.stats,
        "range": x.value_range,
        "ramp": x.ramp,
        "corners": x.corners,
        "samples": x.points,
        "image_url": f"/api/v1/field-layers/{x.id}/image.png" if x.image_key else None,
        "created_at": x.created_at.isoformat(),
    }


@router.post("/fields/{field_id}/layers/preview")
async def preview(field_id: uuid.UUID, kind: str = Form(...), file: UploadFile = File(...), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Read the file and suggest the column(s) to map — nothing is stored."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    d = fl.describe(fl.read(file.filename or "", await _read_upload(file)), geo.from_db(f.geom), kind)
    if d["inside_pct"] < 5:
        d["warning"] = "Almost no points fall inside this field — is the file for another field?"
    return d


@router.post("/fields/{field_id}/layers", status_code=201)
async def create(
    field_id: uuid.UUID,
    kind: str = Form(...),
    columns: str = Form(..., description="comma-separated column names: one map each"),
    file: UploadFile = File(...),
    unit: str = Form(""),
    measured_on: date | None = Form(None),
    name: str | None = Form(None),
    ctx: OrgContext = Depends(require(Perm.fields_write)),
):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    cols = [c.strip() for c in columns.split(",") if c.strip()][:24]
    if not cols:
        raise BadRequest("Pick at least one column to map")
    pts = fl.read(file.filename or "", await _read_upload(file))
    g = geo.from_db(f.geom)
    out = []
    for c in cols:
        res = fl.build(pts, g, kind, c)
        label = name if (name and len(cols) == 1) else f"{KIND_LABEL.get(kind, 'Data')} · {c}"
        x = FieldLayer(
            org_id=ctx.org.id,
            field_id=f.id,
            kind=kind,
            name=label[:200],
            attribute=c[:80],
            unit=unit[:30],
            measured_on=measured_on,
            source_file=(file.filename or "")[:255],
            method=res["method"],
            stats=res["stats"],
            value_range=res["range"],
            ramp=res["ramp"],
            points=res["samples"],
            corners=res["corners"],
        )
        ctx.db.add(x)
        ctx.db.flush()
        x.grid_key = storage.put(f"orgs/{ctx.org.id}/layers/{x.id}", ym.pack_grid(res["grid"], res["transform"], res["crs"]), "npz")
        x.image_key = storage.put(f"orgs/{ctx.org.id}/layers/{x.id}", res["png"], "png")
        audit(ctx.db, "field_layer.created", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field_layer", target_id=x.id, data={"kind": kind, "column": c, "points": res["stats"]["points_used"]})
        out.append(x)
    ctx.db.commit()
    return [_out(x) for x in out]


@router.get("/fields/{field_id}/layers")
def list_layers(field_id: uuid.UUID, kind: str | None = None, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    q = select(FieldLayer).where(FieldLayer.field_id == field_id, FieldLayer.org_id == ctx.org.id)
    if kind:
        q = q.where(FieldLayer.kind == kind)
    return [_out(x) for x in ctx.db.scalars(q.order_by(FieldLayer.created_at.desc()))]


@router.get("/field-layers/{layer_id}/image.png")
def image(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    x = get_owned(ctx.db, FieldLayer, layer_id, ctx.org.id, "Layer")
    if not x.image_key:
        raise BadRequest("No image")
    return Response(storage.get(x.image_key), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/field-layers/{layer_id}/export.tif")
def export(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    x = get_owned(ctx.db, FieldLayer, layer_id, ctx.org.id, "Layer")
    grid, t, crs = ym.unpack_grid(storage.get(x.grid_key))
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in x.name)[:60] or "layer"
    return Response(
        ym.geotiff(grid, t, crs, units=x.unit or "", source=f"AgroSyntra {x.kind} layer: {x.attribute}"), media_type="image/tiff", headers={"Content-Disposition": f'attachment; filename="{safe}.tif"'}
    )


class ZonesIn(BaseModel):
    n_zones: int = 3
    method: str = "jenks"
    min_zone_ha: float | None = None
    name: str | None = None


@router.post("/field-layers/{layer_id}/zones", status_code=201)
def classify_zones(layer_id: uuid.UUID, body: ZonesIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Classify a layer into 3, 5 or 7 zones and draw them as vector polygons. The result is an ordinary zone map, so it
    can be exported (Shapefile / GeoJSON) and used for a prescription."""
    from app.api.v1.precision import zone_map_out

    x = get_owned(ctx.db, FieldLayer, layer_id, ctx.org.id, "Layer")
    f = get_owned(ctx.db, Field, x.field_id, ctx.org.id, "Field")
    if body.min_zone_ha is not None and not 0.01 <= body.min_zone_ha <= 20:
        raise BadRequest("Smallest zone must be between 0.01 and 20 ha")
    grid, t, crs = ym.unpack_grid(storage.get(x.grid_key))
    res = fl.zones(grid, t, crs, geo.from_db(f.geom), body.n_zones, body.method, body.min_zone_ha)
    label = (body.name or f"{x.name} · {body.n_zones} zones")[:200]
    zm = ZoneMap(
        org_id=ctx.org.id,
        field_id=f.id,
        name=label,
        source="layer",
        method=body.method,
        n_zones=body.n_zones,
        scenes=[],
        corners=x.corners,
        params={"layer_id": str(x.id), "kind": x.kind, "attribute": x.attribute, "unit": x.unit, "n_zones": body.n_zones, "method": body.method},
        stats=res["stats"],
        algorithm_version=zoning.ALGORITHM_VERSION,
    )
    if x.image_key:
        zm.image_key = storage.put(f"orgs/{ctx.org.id}/zones/{f.id}", storage.get(x.image_key), "png")
    ctx.db.add(zm)
    ctx.db.flush()
    for z in res["zones"]:
        ctx.db.add(Zone(org_id=ctx.org.id, zone_map_id=zm.id, zone_class=z["zone_class"], geom=geo.to_db(z["geom"]), area_ha=z["area_ha"], mean_value=z["mean_value"]))
    audit(ctx.db, "field_layer.zones", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="zone_map", target_id=zm.id, data={"layer_id": str(x.id), "n_zones": body.n_zones, "method": body.method})
    ctx.db.commit()
    ctx.db.refresh(zm)
    return zone_map_out(zm, field=f)


@router.delete("/field-layers/{layer_id}", status_code=204)
def delete(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    x = get_owned(ctx.db, FieldLayer, layer_id, ctx.org.id, "Layer")
    for k in (x.grid_key, x.image_key):
        if k:
            storage.delete(k)
    ctx.db.delete(x)
    ctx.db.commit()

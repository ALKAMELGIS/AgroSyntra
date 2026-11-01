"""Yield maps: upload yield-monitor files, clean them, report yield by zone / rate / strip trial."""
import uuid
from datetime import date

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, FieldSeason, Prescription, Season, YieldMap, ZoneMap
from app.services import geo, storage, yield_store
from app.services import yield_maps as ym
from app.services.audit import audit

router = APIRouter(tags=["yield"])


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read()
    if len(data) > max(get_settings().max_upload_mb, 50) * 1024 * 1024:
        raise BadRequest("File too large")
    if not data:
        raise BadRequest("Empty file")
    return data


def _out(y: YieldMap) -> dict:
    return {"id": str(y.id), "field_id": str(y.field_id), "season_id": str(y.season_id) if y.season_id else None, "name": y.name, "crop": y.crop,
            "harvested_on": y.harvested_on.isoformat() if y.harvested_on else None, "source_file": y.source_file, "yield_column": y.yield_column,
            "unit": y.unit, "stats": y.stats, "range": y.value_range, "corners": y.corners, "created_at": y.created_at.isoformat(),
            "image_url": f"/api/v1/yield-maps/{y.id}/image.png" if y.image_key else None}


@router.post("/fields/{field_id}/yield-maps/preview")
async def preview_yield_file(field_id: uuid.UUID, file: UploadFile = File(...), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Read the file and suggest the yield column, unit and speed column — nothing is stored."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    pts = ym.read_points(file.filename or "", await _read_upload(file))
    d = ym.describe(pts, geo.from_db(f.geom))
    if d["inside_pct"] < 5:
        d["warning"] = "Almost no points fall inside this field — is the file for another field?"
    return d


@router.post("/fields/{field_id}/yield-maps", status_code=201)
async def create_yield_map(
    field_id: uuid.UUID,
    file: UploadFile = File(...),
    yield_column: str = Form(...),
    unit: str = Form("t/ha", pattern="^(t/ha|kg/ha|bu/ac|t/ac)$"),
    speed_column: str | None = Form(None),
    name: str | None = Form(None),
    crop: str = Form(""),
    harvested_on: date | None = Form(None),
    season_id: uuid.UUID | None = Form(None),
    set_season_yield: str = Form("true"),  # multipart booleans arrive as text
    ctx: OrgContext = Depends(require(Perm.fields_write)),
):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if season_id:
        get_owned(ctx.db, Season, season_id, ctx.org.id, "Season")
    data = await _read_upload(file)
    pts = ym.read_points(file.filename or "", data)
    y, res = yield_store.save(ctx.db, ctx.org.id, f, pts, filename=file.filename or "", yield_column=yield_column, unit=unit, crop=crop,
                              speed_column=speed_column, harvested_on=harvested_on, season_id=season_id, name=name,
                              set_season_yield=set_season_yield.lower() not in ("false", "0", "no", ""))
    audit(ctx.db, "yield_map.created", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="yield_map", target_id=y.id,
          data={"points": res["stats"]["points_raw"], "mean_t_ha": res["stats"]["mean_t_ha"]})
    ctx.db.commit()
    return _out(y)


@router.get("/fields/{field_id}/yield-maps")
def list_yield_maps(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    rows = ctx.db.scalars(select(YieldMap).where(YieldMap.org_id == ctx.org.id, YieldMap.field_id == field_id)
                          .order_by(YieldMap.harvested_on.desc().nulls_last(), YieldMap.created_at.desc()))
    return [_out(y) for y in rows]


@router.get("/yield-maps/{ym_id}/image.png")
def yield_image(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    if not y.image_key:
        raise BadRequest("No image")
    return Response(storage.get(y.image_key), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/yield-maps/{ym_id}/export.tif")
def yield_geotiff(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    grid, t, crs = ym.unpack_grid(storage.get(y.grid_key))
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in y.name)[:60] or "yield"
    return Response(ym.geotiff(grid, t, crs), media_type="image/tiff", headers={"Content-Disposition": f'attachment; filename="{safe}.tif"'})


@router.get("/yield-maps/{ym_id}/report")
def yield_report(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)),
                 zone_map_id: uuid.UUID | None = Query(default=None), prescription_id: uuid.UUID | None = Query(default=None)):
    """Yield by productivity zone (latest zone map unless given), by applied rate and trial strips of a prescription."""
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    grid, t, crs = ym.unpack_grid(storage.get(y.grid_key))
    rx = get_owned(ctx.db, Prescription, prescription_id, ctx.org.id, "Prescription") if prescription_id else None
    if rx and rx.field_id != y.field_id:
        raise BadRequest("Prescription belongs to another field")
    zm_id = zone_map_id or (rx.zone_map_id if rx else None)
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map") if zm_id else ctx.db.scalar(
        select(ZoneMap).where(ZoneMap.org_id == ctx.org.id, ZoneMap.field_id == y.field_id).order_by(ZoneMap.created_at.desc()))
    if zm and zm.field_id != y.field_id:
        raise BadRequest("Zone map belongs to another field")
    names = (zm.class_names or []) if zm else []
    zones = [{"zone_class": z.zone_class, "geom": geo.from_db(z.geom), "name": names[z.zone_class - 1] if len(names) >= z.zone_class else None}
             for z in (zm.zones if zm else [])]
    rep = ym.report(grid, t, crs, y.stats.get("mean_t_ha") or 0, zones,
                    {"products": rx.products, "trial_geojson": rx.trial_geojson} if rx else None)
    fs = ctx.db.scalar(select(FieldSeason).where(FieldSeason.field_id == y.field_id, FieldSeason.season_id == y.season_id)) if y.season_id else None
    rep.update({"yield_map": _out(y), "zone_map": {"id": str(zm.id), "name": zm.name, "n_zones": zm.n_zones} if zm else None,
                "prescription": {"id": str(rx.id), "name": rx.name, "kind": rx.kind} if rx else None,
                "expected_t_ha": fs.expected_yield_t_ha if fs else None})
    return rep


@router.get("/yield-maps/{ym_id}/economics")
def yield_economics(ym_id: uuid.UUID, prescription_id: uuid.UUID, crop_price: float = Query(gt=0, le=1_000_000),
                    product: int = Query(default=0, ge=0, le=7), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Revenue, input cost and margin per zone for the applied prescription; rate response from the strip trial and next season's rates."""
    from app.services.rx_economics import economics

    rep = yield_report(ym_id, ctx, None, prescription_id)
    rx = ctx.db.get(Prescription, prescription_id)
    prods = rx.products or []
    if product >= len(prods):
        raise BadRequest("No such product in the prescription")
    out = economics(rep, prods[product], crop_price)
    out["products"] = [p.get("name", "") for p in prods]
    out["prescription"] = rep.get("prescription")
    return out


@router.delete("/yield-maps/{ym_id}", status_code=204)
def delete_yield_map(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    for k in (y.grid_key, y.image_key):
        if k:
            storage.delete(k)
    ctx.db.delete(y)
    ctx.db.commit()

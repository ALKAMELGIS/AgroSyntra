"""OpenLandMap open data: layers for the map, values at a point, and each field's soil / land-cover / terrain profile."""

import asyncio
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, FieldEnvProfile, GisLayer
from app.services import geo
from app.services import openlandmap as olm
from app.services.audit import audit

router = APIRouter(tags=["openlandmap"])


@router.get("/openlandmap/layers")
async def layers(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return {"layers": await asyncio.to_thread(olm.catalog), "attribution": olm.ATTRIBUTION}


@router.get("/openlandmap/point")
async def point(
    lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180), depth: str = "b0cm", year: int = Query(2022, ge=1985, le=2022), ctx: OrgContext = Depends(require(Perm.fields_read))
):
    return await asyncio.to_thread(olm.point, lat, lon, None, depth, year)


def _profile_out(p: FieldEnvProfile | None) -> dict | None:
    if p is None:
        return None
    return {"status": p.status, "error": p.error, "fetched_at": p.fetched_at.isoformat() if p.fetched_at else None, **(p.data or {})}


@router.get("/fields/{field_id}/openlandmap")
def field_profile(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    p = ctx.db.scalar(select(FieldEnvProfile).where(FieldEnvProfile.field_id == f.id, FieldEnvProfile.source == "openlandmap"))
    return {"profile": _profile_out(p), "attribution": olm.ATTRIBUTION}


@router.post("/fields/{field_id}/openlandmap/refresh")
async def refresh(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Read the field's values from OpenLandMap now (about 50 small ranged reads of the official COGs)."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    shape = geo.from_db(f.geom)
    data = await asyncio.to_thread(olm.profile, shape)
    p = ctx.db.scalar(select(FieldEnvProfile).where(FieldEnvProfile.field_id == f.id, FieldEnvProfile.source == "openlandmap"))
    if p is None:
        p = FieldEnvProfile(org_id=ctx.org.id, field_id=f.id, source="openlandmap")
        ctx.db.add(p)
    if data["ok"]:
        p.status, p.error, p.data, p.fetched_at = "ok", None, data, datetime.now(UTC)
    elif not p.data:  # keep the last good profile if this refresh failed
        p.status, p.error, p.data = "error", "; ".join(data["errors"][:3]) or "OpenLandMap could not be reached", data
    else:
        p.error = "; ".join(data["errors"][:3]) or "OpenLandMap could not be reached"
    ctx.db.commit()
    if not data["ok"]:
        raise BadRequest("OpenLandMap could not be reached. Check the internet connection and try again.")
    return {"profile": _profile_out(p), "attribution": olm.ATTRIBUTION}


class AddLayer(BaseModel):
    layer: str
    depth: str | None = PField(default=None, max_length=12)
    year: int | None = PField(default=None, ge=1985, le=2022)
    month: str | None = PField(default=None, max_length=3)


@router.post("/gis/layers/openlandmap", status_code=201)
def add_layer(body: AddLayer, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Add an OpenLandMap layer to the map (drawn by this server from the official COGs)."""
    from app.api.v1.gis import _out  # the map's layer list format

    d = olm.LAYERS.get(body.layer)
    if d is None or body.layer not in olm.MAP_LAYERS:
        raise BadRequest("Unknown OpenLandMap layer")
    depth = body.depth if body.depth in d.get("depths", []) else (d.get("depths") or [None])[0]
    year = body.year if body.year in d.get("years", []) else (d["years"][-1] if d.get("years") else None)
    month = body.month if body.month in d.get("months", []) else ("jan" if d.get("months") else None)
    name = d["title"] + (f" · {olm.depth_label(depth)}" if depth else "") + (f" · {year}" if year else "") + (f" · {month.title()}" if month else "")
    pos = (ctx.db.scalar(select(func.max(GisLayer.position)).where(GisLayer.org_id == ctx.org.id)) or 0) + 1
    ly = GisLayer(
        org_id=ctx.org.id,
        name=name[:200],
        kind="raster",
        source_type="openlandmap",
        source_name="OpenLandMap",
        source_layer=d["collection"],
        geometry_type="",
        schema=[],
        style={"opacity": 0.85},
        filter={},
        visible=True,
        position=pos,
        feature_count=0,
        meta={
            "olm": {"layer": body.layer, "depth": depth, "year": year, "month": month},
            "attribution": olm.ATTRIBUTION,
            "license": d["license"],
            "legend": olm.legend(body.layer),
            "unit": d.get("unit"),
            "resolution": d["res"],
        },
    )
    ctx.db.add(ly)
    audit(ctx.db, "gis.layers_added", actor_id=ctx.user.id, org_id=ctx.org.id, data={"source": "openlandmap", "layers": [name]})
    ctx.db.commit()
    return _out(ly)


async def olm_tile(ly: GisLayer, z: int, x: int, y: int) -> Response:
    o = (ly.meta or {}).get("olm") or {}
    png = await asyncio.to_thread(olm.tile, o.get("layer", ""), z, x, y, o.get("depth"), o.get("year"), o.get("month"))
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})

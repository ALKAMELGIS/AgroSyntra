"""Locations: every field and greenhouse of the organization side by side, keyed by Location ID."""

import uuid

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.api.deps import OrgContext, require
from app.core.permissions import Perm
from app.services import locations

router = APIRouter(tags=["locations"])


@router.get("/locations")
def list_locations(farm_id: uuid.UUID | None = None, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """One row per location: crop, NDVI and its 30-day change, outlook, alerts, sensors, late work, advice, costs, and why
    it needs attention."""
    return locations.overview(ctx.db, ctx.org.id, farm_id)


@router.get("/locations/export")
def export_locations(farm_id: uuid.UUID | None = None, lang: str = Query("en", pattern="^(en|ar)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    data = locations.xlsx(locations.overview(ctx.db, ctx.org.id, farm_id), lang)
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="locations.xlsx"'})

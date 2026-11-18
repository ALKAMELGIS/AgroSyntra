"""Irrigation planning: weekly water need per field, pump/pivot schedule, logging irrigations."""

import uuid
from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, Operation
from app.services import irrigation

router = APIRouter(tags=["irrigation"])


class IrrigationConfigIn(BaseModel):
    system: str | None = PField(default=None, pattern="^(drip|pivot|sprinkler|flood|furrow|bubbler)$")
    efficiency: float | None = PField(default=None, ge=0.3, le=1.0)
    flow_m3h: float | None = PField(default=None, gt=0, le=10000)
    pivot_mm_at_100: float | None = PField(default=None, gt=0, le=50)
    root_depth_m: float | None = PField(default=None, ge=0.1, le=3)
    depletion_p: float | None = PField(default=None, ge=0.1, le=0.9)
    awc_mm_m: float | None = PField(default=None, ge=30, le=250)
    kc_override: float | None = PField(default=None, ge=0.1, le=1.5)


class IrrigationLogIn(BaseModel):
    date: date
    amount: float = PField(gt=0, le=100000)
    unit: str = PField(default="mm", pattern="^(mm|m3|hours)$")
    notes: str = ""


@router.get("/fields/{field_id}/irrigation")
def field_irrigation(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return irrigation.plan(ctx.db, f)


@router.put("/fields/{field_id}/irrigation/config")
def set_irrigation_config(field_id: uuid.UUID, body: IrrigationConfigIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    cfg = dict(f.irrigation_config or {})
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is None:
            cfg.pop(k, None)
        else:
            cfg[k] = v
    f.irrigation_config = cfg
    if body.system:
        f.irrigation = body.system
    ctx.db.commit()
    return irrigation.config_for(f)


@router.post("/fields/{field_id}/irrigation/log", status_code=201)
def log_irrigation(field_id: uuid.UUID, body: IrrigationLogIn, ctx: OrgContext = Depends(require(Perm.operations_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if body.unit == "hours" and not irrigation.config_for(f)["flow_m3h"]:
        raise BadRequest("Set the pump flow (m³/h) in irrigation settings to log hours")
    if body.date > date.today():
        raise BadRequest("Use a past or today's date — plan future irrigations in Operations")
    op = Operation(
        org_id=ctx.org.id,
        field_id=f.id,
        kind="irrigation",
        status="done",
        completed_date=body.date,
        area_ha=f.area_ha,
        inputs=[{"product": "Water", "rate": body.amount, "unit": body.unit}],
        notes=body.notes[:2000],
    )
    ctx.db.add(op)
    ctx.db.commit()
    return {"id": str(op.id)}


@router.get("/irrigation/overview")
def irrigation_overview(ctx: OrgContext = Depends(require(Perm.fields_read))):
    """This week's water need for every active irrigated field (farm table)."""
    out = []
    for f in ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id, Field.status == "active").order_by(Field.name).limit(200)):
        if (f.irrigation or "").lower() == "rainfed":
            continue
        try:
            p = irrigation.plan(ctx.db, f)
        except Exception as e:  # noqa: BLE001 - weather unavailable for this field
            out.append({"field_id": str(f.id), "name": f.name, "error": str(e)[:200]})
            continue
        out.append(
            {
                "field_id": str(f.id),
                "name": f.name,
                "area_ha": f.area_ha,
                "status": p["status"],
                "next_irrigation": p["next_irrigation"],
                "soil_water_pct": p["soil"]["soil_water_pct"],
                "kc": p["kc"],
                **{k: p["week"][k] for k in ("etc_mm", "net_mm", "gross_mm", "volume_m3", "pump_hours")},
            }
        )
    return out

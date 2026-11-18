"""Sensors: connect a FieldClimate account (METOS stations), list stations with their latest readings, station data
series, and the field each station belongs to."""

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, SensorConnection, SensorStation
from app.services.audit import audit
from app.services.fleet.secrets import seal
from app.services.sensors import fieldclimate as fc
from app.services.sensors.sync import keys_of, sync

router = APIRouter(tags=["sensors"])
_CACHE: dict[tuple, tuple[float, dict]] = {}  # (station, period) -> (time, data): FieldClimate rate limits, stations report every 5–60 min


class ConnectIn(BaseModel):
    public_key: str = PField(min_length=8, max_length=200)
    private_key: str = PField(min_length=8, max_length=200)


class StationPatch(BaseModel):
    field_id: uuid.UUID | None = None  # None = back to automatic (nearest field)


def _conn_out(c: SensorConnection) -> dict:
    return {"id": str(c.id), "provider": c.provider, "account": c.account, "key_hint": c.key_hint, "status": c.status, "last_error": c.last_error, "last_sync_at": c.last_sync_at, "created_at": c.created_at}


def _station_out(s: SensorStation, names: dict) -> dict:
    age = (datetime.now(UTC) - s.last_communication).total_seconds() / 3600 if s.last_communication else None
    return {
        "id": str(s.id),
        "connection_id": str(s.connection_id),
        "provider": s.provider,
        "external_id": s.external_id,
        "name": s.name or s.external_id,
        "device": s.device,
        "lat": s.lat,
        "lon": s.lon,
        "altitude_m": s.altitude_m,
        "last_communication": s.last_communication,
        "online": age is not None and age <= 3,
        "hours_since": round(age, 1) if age is not None else None,
        "latest": s.latest or {},
        "field_id": str(s.field_id) if s.field_id else None,
        "field_name": names.get(s.field_id),
        "field_link": s.field_link,
    }


@router.get("/sensors")
def overview(ctx: OrgContext = Depends(require(Perm.fields_read))):
    conns = ctx.db.scalars(select(SensorConnection).where(SensorConnection.org_id == ctx.org.id).order_by(SensorConnection.created_at)).all()
    sts = ctx.db.scalars(select(SensorStation).where(SensorStation.org_id == ctx.org.id).order_by(SensorStation.name)).all()
    names = dict(ctx.db.execute(select(Field.id, Field.name).where(Field.org_id == ctx.org.id)).all())
    return {"connections": [_conn_out(c) for c in conns], "stations": [_station_out(s, names) for s in sts]}


@router.post("/sensors/fieldclimate", status_code=201)
def connect(body: ConnectIn, ctx: OrgContext = Depends(require(Perm.org_manage))):
    keys = {"public_key": body.public_key.strip(), "private_key": body.private_key.strip()}
    try:
        acct = fc.account(keys)  # proves the keys work before anything is stored
    except fc.FieldClimateError as e:
        raise BadRequest(str(e)) from e
    c = ctx.db.scalars(select(SensorConnection).where(SensorConnection.org_id == ctx.org.id, SensorConnection.provider == "fieldclimate", SensorConnection.account == acct)).first()
    if c is None:
        c = SensorConnection(org_id=ctx.org.id, provider="fieldclimate", account=acct, created_by=ctx.user.id)
        ctx.db.add(c)
    c.secret_enc, c.key_hint = seal(keys), keys["public_key"][-4:]
    ctx.db.flush()
    audit(ctx.db, "sensors.connected", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="sensor_connection", target_id=c.id, data={"provider": "fieldclimate", "account": acct})
    ctx.db.commit()
    r = sync(ctx.db, c)
    return {"connection": _conn_out(c), "sync": r}


@router.post("/sensors/connections/{conn_id}/sync")
def sync_now(conn_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = get_owned(ctx.db, SensorConnection, conn_id, ctx.org.id, "Connection")
    r = sync(ctx.db, c)
    if not r["ok"]:
        raise BadRequest(r["error"])
    return r


@router.delete("/sensors/connections/{conn_id}", status_code=204)
def disconnect(conn_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = get_owned(ctx.db, SensorConnection, conn_id, ctx.org.id, "Connection")
    for s in ctx.db.scalars(select(SensorStation).where(SensorStation.connection_id == c.id)):
        ctx.db.delete(s)
    audit(ctx.db, "sensors.disconnected", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="sensor_connection", target_id=c.id, data={"account": c.account})
    ctx.db.delete(c)
    ctx.db.commit()


@router.patch("/sensors/stations/{station_id}")
def set_field(station_id: uuid.UUID, body: StationPatch, ctx: OrgContext = Depends(require(Perm.fields_write))):
    s = get_owned(ctx.db, SensorStation, station_id, ctx.org.id, "Station")
    if body.field_id is None:
        s.field_link = "auto"
        c = ctx.db.get(SensorConnection, s.connection_id)
        ctx.db.commit()
        sync(ctx.db, c)
    else:
        get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
        s.field_id, s.field_link = body.field_id, "manual"
        ctx.db.commit()
    names = dict(ctx.db.execute(select(Field.id, Field.name).where(Field.org_id == ctx.org.id)).all())
    ctx.db.refresh(s)
    return _station_out(s, names)


@router.get("/sensors/stations/{station_id}/data")
def station_data(station_id: uuid.UUID, period: str = "7d", ctx: OrgContext = Depends(require(Perm.fields_read))):
    import time

    if period not in fc.PERIODS:
        raise BadRequest(f"period must be one of {', '.join(fc.PERIODS)}")
    s = get_owned(ctx.db, SensorStation, station_id, ctx.org.id, "Station")
    key = (s.id, period)
    hit = _CACHE.get(key)
    if hit and time.time() - hit[0] < 300:
        return hit[1]
    c = ctx.db.get(SensorConnection, s.connection_id)
    try:
        d = fc.data(keys_of(c), s.external_id, period)
    except fc.FieldClimateError as e:
        raise BadRequest(str(e)) from e
    out = d | {"station_id": str(s.id)}
    _CACHE[key] = (time.time(), out)
    return out


@router.get("/fields/{field_id}/sensors")
def field_sensors(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    sts = ctx.db.scalars(select(SensorStation).where(SensorStation.org_id == ctx.org.id, SensorStation.field_id == f.id)).all()
    return [_station_out(s, {f.id: f.name}) for s in sts]

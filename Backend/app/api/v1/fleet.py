"""Fleet & live tracking API: provider connections, machines, live positions, tracks, push ingest."""

import secrets as pysecrets
import uuid
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound
from app.core.permissions import Perm
from app.db.session import get_db
from app.models import ExternalImport, Field, FleetAsset, FleetConnection, FleetPosition, FleetWorkSession, Operation, Prescription
from app.services.fleet import service as fleet
from app.services.fleet.base import ConnectorError
from app.services.fleet.providers import REGISTRY, SECRET_KEYS, PushConnector, RestConnector, parse_track_file
from app.services.fleet.secrets import seal, unseal

router = APIRouter(tags=["fleet"])
KINDS = "^(tractor|sprayer|combine|truck|pickup|drone|worker|implement|other)$"
MAX_PUSH_BYTES = 2 * 1024 * 1024


def _redirect_uri() -> str:
    return f"{get_settings().public_api_url.rstrip('/')}/api/v1/fleet/oauth/callback"


def conn_out(c: FleetConnection, n_assets: int = 0) -> dict:
    cls = REGISTRY.get(c.provider)
    base = get_settings().public_api_url.rstrip("/")
    sec = unseal(c.secret_enc)
    return {
        "id": str(c.id),
        "provider": c.provider,
        "provider_label": cls.label if cls else c.provider,
        "kind": cls.kind if cls else "",
        "name": c.name,
        "status": c.status,
        "config": {k: v for k, v in (c.config or {}).items() if not k.startswith("oauth")},
        "managed": bool((c.config or {}).get("managed")),
        "secrets_set": sorted(k for k in sec if k in SECRET_KEYS and k not in ("access_token", "refresh_token")),
        "authorized": bool(sec.get("access_token")),
        "last_sync_at": c.last_sync_at.isoformat() if c.last_sync_at else None,
        "last_error": c.last_error,
        "assets": n_assets,
        "can_import_field_data": bool(cls and cls.can_import_field_ops),
        "field_data_at": (c.cursor or {}).get("__field_ops_at"),
        "ingest_url": f"{base}/api/v1/fleet/ingest/{c.ingest_token}" if c.ingest_token else None,
        "osmand_url": f"{base}/api/v1/fleet/osmand/{c.ingest_token}" if c.ingest_token else None,
    }


@router.get("/fleet/providers")
def providers(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return {
        "redirect_uri": _redirect_uri(),
        "providers": [
            {
                "provider": c.provider,
                "label": c.label,
                "kind": c.kind,
                "description": c.description,
                "fields": [{"key": k, "label": lbl, "secret": sec, "required": req, "placeholder": ph} for k, lbl, sec, req, ph in c.fields],
            }
            for c in REGISTRY.values()
        ],
    }


class ConnectionIn(BaseModel):
    provider: str
    name: str = PField(min_length=1, max_length=200)
    values: dict[str, str | None] = {}


class ConnectionPatch(BaseModel):
    name: str | None = PField(default=None, max_length=200)
    values: dict[str, str | None] = {}
    status: str | None = PField(default=None, pattern="^(active|disabled)$")


def _apply_values(c: FleetConnection, values: dict) -> None:
    cls = REGISTRY[c.provider]
    allowed = {k: sec for k, _, sec, _, _ in cls.fields}
    cfg, sec = dict(c.config or {}), unseal(c.secret_enc)
    for k, v in values.items():
        if k not in allowed:
            continue
        target = sec if allowed[k] else cfg
        if v in (None, ""):
            if not allowed[k]:
                target.pop(k, None)  # empty secret = keep the stored one
        else:
            target[k] = str(v).strip()[:2000]
    c.config, c.secret_enc = cfg, seal(sec)


@router.get("/fleet/connections")
def list_connections(ctx: OrgContext = Depends(require(Perm.fields_read))):
    counts = dict(ctx.db.execute(select(FleetAsset.connection_id, func.count()).where(FleetAsset.org_id == ctx.org.id).group_by(FleetAsset.connection_id)).all())
    rows = ctx.db.scalars(select(FleetConnection).where(FleetConnection.org_id == ctx.org.id).order_by(FleetConnection.created_at))
    return [conn_out(c, counts.get(c.id, 0)) for c in rows]


@router.post("/fleet/connections", status_code=201)
def create_connection(body: ConnectionIn, ctx: OrgContext = Depends(require(Perm.org_manage))):
    if body.provider not in REGISTRY:
        raise BadRequest(f"Unknown provider. Use one of {sorted(REGISTRY)}")
    cls = REGISTRY[body.provider]
    c = FleetConnection(org_id=ctx.org.id, provider=body.provider, name=body.name.strip(), config={}, cursor={}, status="needs_auth" if cls.kind == "oauth" else "active")
    _apply_values(c, body.values)
    missing = [lbl for k, lbl, sec, req, _ in cls.fields if req and not ((unseal(c.secret_enc) if sec else c.config).get(k))]
    if missing:
        raise BadRequest(f"Missing: {', '.join(missing)}")
    if cls.kind == "push":
        c.ingest_token = pysecrets.token_urlsafe(24)
    ctx.db.add(c)
    ctx.db.commit()
    return conn_out(c)


@router.patch("/fleet/connections/{cid}")
def update_connection(cid: uuid.UUID, body: ConnectionPatch, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    if body.name:
        c.name = body.name.strip()
    if body.status:
        c.status = body.status
    _apply_values(c, body.values)
    ctx.db.commit()
    return conn_out(c)


@router.post("/fleet/connections/{cid}/rotate-token")
def rotate_token(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    if REGISTRY[c.provider].kind != "push":
        raise BadRequest("Only push connections have an ingest URL")
    c.ingest_token = pysecrets.token_urlsafe(24)
    ctx.db.commit()
    return conn_out(c)


@router.delete("/fleet/connections/{cid}", status_code=204)
def delete_connection(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    if (c.config or {}).get("managed"):
        raise BadRequest("Disconnect this John Deere account in Integrations")
    ctx.db.delete(c)  # machines stay (connection_id → NULL) with their history
    ctx.db.commit()


@router.post("/fleet/connections/{cid}/test")
def test_connection(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    if REGISTRY[c.provider].kind == "push":
        n = ctx.db.scalar(select(func.count()).select_from(FleetAsset).where(FleetAsset.connection_id == c.id)) or 0
        return {"ok": True, "message": f"Waiting for devices — {n} reporting so far"}
    try:
        return {"ok": True, "message": fleet.connector_for(c).test()}
    except ConnectorError as e:
        return {"ok": False, "message": str(e)}


@router.post("/fleet/connections/{cid}/sync")
def sync_now(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    if REGISTRY[c.provider].kind == "push":
        raise BadRequest("Push connections receive data as it is sent")
    return fleet.sync_connection(ctx.db, c)


@router.get("/fleet/connections/{cid}/oauth/start")
def oauth_start(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    if (c.config or {}).get("managed"):
        raise BadRequest("This John Deere account is managed in Integrations — reconnect it there")
    conn = fleet.connector_for(c)
    if not isinstance(conn, RestConnector) or not conn.oauth:
        raise BadRequest("This connection doesn't use sign-in")
    state = pysecrets.token_urlsafe(24)
    c.config = {**(c.config or {}), "oauth_state": state}
    ctx.db.commit()
    try:
        return {"url": conn.authorize_url(_redirect_uri(), state), "redirect_uri": _redirect_uri()}
    except ConnectorError as e:
        raise BadRequest(str(e)) from e


@router.get("/fleet/oauth/callback", include_in_schema=False)
def oauth_callback(state: str, code: str | None = None, error: str | None = None, db=Depends(get_db)):
    web = get_settings().public_web_url.rstrip("/")
    c = db.scalar(select(FleetConnection).where(FleetConnection.config["oauth_state"].as_string() == state))
    if c is None:
        return RedirectResponse(f"{web}/fields?fleet=oauth_invalid")
    cfg = dict(c.config)
    cfg.pop("oauth_state", None)
    c.config = cfg
    if error or not code:
        c.status, c.last_error = "needs_auth", f"Sign-in cancelled: {error or 'no code'}"
        db.commit()
        return RedirectResponse(f"{web}/fields?fleet=oauth_cancelled")
    conn = fleet.connector_for(c)
    try:
        conn.exchange_code(code, _redirect_uri())
        c.secret_enc, c.status, c.last_error = seal(conn.secrets), "active", None
    except ConnectorError as e:
        c.status, c.last_error = "needs_auth", str(e)
    db.commit()
    return RedirectResponse(f"{web}/fields?fleet={'connected' if c.status == 'active' else 'oauth_failed'}")


# ------------------------------------------------------------------ assets
class AssetIn(BaseModel):
    name: str = PField(min_length=1, max_length=200)
    kind: str = PField(default="tractor", pattern=KINDS)
    make: str = ""
    model: str = ""
    color: str = PField(default="#16B364", pattern="^#[0-9A-Fa-f]{6}$")
    implement_width_m: float | None = PField(default=None, gt=0, le=60)
    geofence: bool | None = None
    field_id: uuid.UUID | None = None  # the machine's field


class AssetPatch(BaseModel):
    name: str | None = PField(default=None, max_length=200)
    kind: str | None = PField(default=None, pattern=KINDS)
    make: str | None = None
    model: str | None = None
    color: str | None = PField(default=None, pattern="^#[0-9A-Fa-f]{6}$")
    implement_width_m: float | None = PField(default=None, ge=0, le=60)
    active: bool | None = None
    geofence: bool | None = None
    field_id: uuid.UUID | None = None  # null = no field


def _names(ctx: OrgContext) -> dict:
    return dict(ctx.db.execute(select(FleetConnection.id, FleetConnection.name).where(FleetConnection.org_id == ctx.org.id)).all())


def _fields(ctx: OrgContext) -> dict:
    return dict(ctx.db.execute(select(Field.id, Field.name).where(Field.org_id == ctx.org.id)).all())


@router.get("/fleet/assets")
def list_assets(ctx: OrgContext = Depends(require(Perm.fields_read))):
    names, fnames = _names(ctx), _fields(ctx)
    return [fleet.asset_out(a, names, fnames) for a in ctx.db.scalars(select(FleetAsset).where(FleetAsset.org_id == ctx.org.id).order_by(FleetAsset.name))]


@router.post("/fleet/assets", status_code=201)
def create_asset(body: AssetIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    if body.field_id:
        get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    a = FleetAsset(org_id=ctx.org.id, external_id=f"manual-{uuid.uuid4().hex[:10]}", last={}, **body.model_dump())
    ctx.db.add(a)
    ctx.db.commit()
    return fleet.asset_out(a, _names(ctx), _fields(ctx))


@router.patch("/fleet/assets/{aid}")
def update_asset(aid: uuid.UUID, body: AssetPatch, ctx: OrgContext = Depends(require(Perm.fields_write))):
    a = get_owned(ctx.db, FleetAsset, aid, ctx.org.id, "Machine")
    if body.field_id:
        get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(a, k, (None if v == 0 else v) if k == "implement_width_m" else v)
    ctx.db.commit()
    return fleet.asset_out(a, _names(ctx), _fields(ctx))


@router.delete("/fleet/assets/{aid}", status_code=204)
def delete_asset(aid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    ctx.db.delete(get_owned(ctx.db, FleetAsset, aid, ctx.org.id, "Machine"))
    ctx.db.commit()


@router.get("/fleet/live")
def live(ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Every active machine with its latest position and state (polled by the map every few seconds)."""
    names, fnames = _names(ctx), _fields(ctx)
    assets = [fleet.asset_out(a, names, fnames) for a in ctx.db.scalars(select(FleetAsset).where(FleetAsset.org_id == ctx.org.id, FleetAsset.active.is_(True)))]
    counts: dict[str, int] = {}
    for a in assets:
        counts[a["status"]] = counts.get(a["status"], 0) + 1
    return {"assets": assets, "counts": counts, "server_time": datetime.now(UTC).isoformat()}


@router.get("/fleet/assets/{aid}/track")
def asset_track(aid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), start: datetime | None = Query(default=None, alias="from"), end: datetime | None = Query(default=None, alias="to")):
    a = get_owned(ctx.db, FleetAsset, aid, ctx.org.id, "Machine")
    end = end or datetime.now(UTC)
    start = start or end - timedelta(hours=24)
    if end <= start or end - start > timedelta(days=31):
        raise BadRequest("Choose a period of up to 31 days")
    return fleet.track(ctx.db, a, start if start.tzinfo else start.replace(tzinfo=UTC), end if end.tzinfo else end.replace(tzinfo=UTC))


# ------------------------------------------------------------------ field data imported from platforms
@router.post("/fleet/connections/{cid}/import-field-data")
def import_field_data(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.org_manage))):
    """Import harvests (→ yield maps) and applications/seeding/tillage (→ operations) now (otherwise every 6 h)."""
    from app.services.fleet.base import AuthRequired, ConnectorError
    from app.services.fleet.field_ops import import_connection

    conn = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    try:
        if not fleet.connector_for(conn).can_import_field_ops:
            raise BadRequest("This source has no field data to import")
        return import_connection(ctx.db, conn, force=True)
    except (AuthRequired, ConnectorError) as e:
        raise BadRequest(str(e)) from e


@router.get("/fleet/connections/{cid}/imports")
def list_imports(cid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), limit: int = Query(default=50, le=200)):
    conn = get_owned(ctx.db, FleetConnection, cid, ctx.org.id, "Connection")
    rows = list(ctx.db.scalars(select(ExternalImport).where(ExternalImport.connection_id == conn.id).order_by(ExternalImport.started_at.desc().nulls_last(), ExternalImport.created_at.desc()).limit(limit)))
    names = dict(ctx.db.execute(select(Field.id, Field.name).where(Field.org_id == ctx.org.id)).all())
    return [
        {
            "id": str(r.id),
            "external_id": r.external_id,
            "kind": r.kind,
            "status": r.status,
            "field_id": str(r.field_id) if r.field_id else None,
            "field_name": names.get(r.field_id, ""),
            "operation_id": str(r.operation_id) if r.operation_id else None,
            "yield_map_id": str(r.yield_map_id) if r.yield_map_id else None,
            "started_at": r.started_at.isoformat() if r.started_at else None,
            "info": r.info,
            "error": r.error,
        }
        for r in rows
    ]


# ------------------------------------------------------------------ work sessions → operations
OP_KINDS = "^(tillage|planting|fertilizing|spraying|irrigation|harvest|scouting|other)$"


def _session_out(s: FleetWorkSession, assets: dict, fields: dict) -> dict:
    a = assets.get(s.asset_id)
    return {
        "id": str(s.id),
        "asset_id": str(s.asset_id),
        "asset_name": a.name if a else "",
        "asset_color": a.color if a else "#667085",
        "asset_kind": a.kind if a else "other",
        "field_id": str(s.field_id),
        "field_name": fields.get(s.field_id, ""),
        "started_at": s.started_at.isoformat(),
        "ended_at": s.ended_at.isoformat(),
        "work_min": s.work_min,
        "distance_km": s.distance_km,
        "covered_ha": s.covered_ha,
        "covered_pct": s.covered_pct,
        "status": s.status,
        "operation_kind": s.operation_kind,
        "operation_id": str(s.operation_id) if s.operation_id else None,
        "coverage": s.coverage,
    }


@router.get("/fleet/sessions")
def list_sessions(
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    status: str = Query(default="pending", pattern="^(pending|recorded|dismissed|all)$"),
    field_id: uuid.UUID | None = None,
    limit: int = Query(default=100, le=500),
):
    """Machine work detected in fields. `pending` = still working (open) + finished and waiting to be recorded (suggested)."""
    q = select(FleetWorkSession).where(FleetWorkSession.org_id == ctx.org.id)
    if status == "pending":
        q = q.where(FleetWorkSession.status.in_(["open", "suggested"]))
    elif status != "all":
        q = q.where(FleetWorkSession.status == status)
    if field_id:
        q = q.where(FleetWorkSession.field_id == field_id)
    rows = list(ctx.db.scalars(q.order_by(FleetWorkSession.ended_at.desc()).limit(limit)))
    assets = {a.id: a for a in ctx.db.scalars(select(FleetAsset).where(FleetAsset.org_id == ctx.org.id))}
    fields = dict(ctx.db.execute(select(Field.id, Field.name).where(Field.org_id == ctx.org.id)).all())
    return [_session_out(s, assets, fields) for s in rows]


class SessionRecord(BaseModel):
    kind: str = PField(pattern=OP_KINDS)
    area_ha: float | None = PField(default=None, gt=0)
    notes: str = PField(default="", max_length=2000)


@router.post("/fleet/sessions/{sid}/record")
def record_session(sid: uuid.UUID, body: SessionRecord, ctx: OrgContext = Depends(require(Perm.operations_write))):
    """Turn a detected work session into a done operation on its field (dated in the organisation's time zone)."""
    from app.services.fleet.alerts import org_timezone

    s = get_owned(ctx.db, FleetWorkSession, sid, ctx.org.id, "Work session")
    if s.status == "recorded":
        raise BadRequest("Already recorded")
    a = ctx.db.get(FleetAsset, s.asset_id)
    tz = org_timezone(ctx.db, ctx.org.id)
    t0, t1 = s.started_at.astimezone(tz), s.ended_at.astimezone(tz)
    area = body.area_ha or s.covered_ha
    m = int(round(s.work_min))
    auto = (
        f"Recorded from {a.name if a else 'fleet'} (fleet tracking): {t0:%Y-%m-%d %H:%M}–{t1:%H:%M}, "
        f"{m // 60} h {m % 60} min worked, {s.distance_km:.1f} km" + (f", {s.covered_ha:.2f} ha covered" if s.covered_ha else "") + "."
    )
    op = Operation(org_id=ctx.org.id, field_id=s.field_id, kind=body.kind, status="done", completed_date=t1.date(), area_ha=round(area, 2) if area else None, notes=f"{body.notes}\n\n{auto}".strip())
    ctx.db.add(op)
    ctx.db.flush()
    s.status, s.operation_id, s.operation_kind = "recorded", op.id, body.kind
    if a is not None:
        a.default_operation = body.kind
    ctx.db.commit()
    return {"session_id": str(s.id), "operation_id": str(op.id)}


@router.get("/fleet/sessions/{sid}/quality")
def session_quality(sid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), prescription_id: uuid.UUID | None = None):
    """As-applied check of one session: overlap, gaps, unworked area — and per prescription zone, applied vs planned."""
    from app.services.fleet.quality import quality

    s = get_owned(ctx.db, FleetWorkSession, sid, ctx.org.id, "Work session")
    rx = get_owned(ctx.db, Prescription, prescription_id, ctx.org.id, "Prescription") if prescription_id else None
    if rx is not None and rx.field_id != s.field_id:
        raise BadRequest("That prescription belongs to another field")
    return quality(ctx.db, s, rx)


@router.post("/fleet/sessions/{sid}/dismiss")
def dismiss_session(sid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.operations_write))):
    s = get_owned(ctx.db, FleetWorkSession, sid, ctx.org.id, "Work session")
    if s.status != "recorded":
        s.status = "dismissed"
        ctx.db.commit()
    return {"ok": True}


@router.get("/fleet/report")
def fleet_report(ctx: OrgContext = Depends(require(Perm.fields_read)), start: date = Query(alias="from"), end: date = Query(alias="to"), format: str = Query(default="json", pattern="^(json|xlsx)$")):  # noqa: A002
    """Work per machine, per field and per day (local days of the organisation), up to 31 days; `format=xlsx` for Excel."""
    from app.services.fleet import report
    from app.services.fleet.alerts import org_timezone

    if end < start or (end - start).days > 30:
        raise BadRequest("Choose a period of up to 31 days")
    rep = report.build(ctx.db, ctx.org.id, start, end, org_timezone(ctx.db, ctx.org.id))
    if format == "xlsx":
        return Response(
            report.xlsx(rep, ctx.org.name),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="fleet-report-{start}-{end}.xlsx"'},
        )
    return rep


@router.post("/fleet/assets/{aid}/import")
async def import_track(aid: uuid.UUID, file: UploadFile = File(...), ctx: OrgContext = Depends(require(Perm.fields_write))):
    a = get_owned(ctx.db, FleetAsset, aid, ctx.org.id, "Machine")
    data = await file.read()
    if len(data) > 50 * 1024 * 1024:
        raise BadRequest("File too large")
    try:
        pts = parse_track_file(file.filename or "", data, a.external_id)
    except ConnectorError as e:
        raise BadRequest(str(e)) from e
    return fleet.ingest(ctx.db, ctx.org.id, None, pts, asset=a)


@router.get("/fleet/positions/count")
def position_count(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return {"positions": ctx.db.scalar(select(func.count()).select_from(FleetPosition).where(FleetPosition.org_id == ctx.org.id)) or 0}


# ------------------------------------------------------------------ device push (no user session: the secret URL is the credential)
def _push_conn(db, token: str) -> FleetConnection:
    c = db.scalar(select(FleetConnection).where(FleetConnection.ingest_token == token))
    if c is None or c.status == "disabled":
        raise NotFound("Ingest URL")
    return c


@router.post("/fleet/ingest/{token}")
async def ingest_push(token: str, request: Request, db=Depends(get_db)):
    """JSON from trackers / gateways: one position, a list, {"positions": [...]}, or a GeoJSON FeatureCollection."""
    c = _push_conn(db, token)
    body = await request.body()
    if len(body) > MAX_PUSH_BYTES:
        raise BadRequest("Payload too large")
    try:
        import json

        payload = json.loads(body or b"null")
    except ValueError as e:
        raise BadRequest("Body must be JSON") from e
    pts = PushConnector(c.config, {}).parse(payload)
    if not pts:
        raise BadRequest("No valid positions (need device id, latitude, longitude)")
    r = fleet.ingest(db, c.org_id, c, pts, auto_create=(c.config or {}).get("auto_create", "true") != "false")
    c.last_sync_at = datetime.now(UTC)
    db.commit()
    return r


@router.api_route("/fleet/osmand/{token}", methods=["GET", "POST"])
async def ingest_osmand(token: str, request: Request, db=Depends(get_db)):
    """OsmAnd protocol (Traccar Client, GPSLogger…): ?id=&lat=&lon=&timestamp=&speed=&bearing=&altitude=&batt="""
    c = _push_conn(db, token)
    q = dict(request.query_params)
    if request.method == "POST" and not q.get("lat"):
        form = await request.form()
        q.update({k: str(v) for k, v in form.items()})
    p = PushConnector.parse_osmand(q)
    if p is None:
        raise BadRequest("Need id, lat and lon")
    fleet.ingest(db, c.org_id, c, [p])
    c.last_sync_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}

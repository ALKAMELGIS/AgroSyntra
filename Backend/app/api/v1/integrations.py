"""Integrations: John Deere Operations Center for each organisation.

Roles: everyone with fields:read sees the connection and its data · fields:write maps / imports fields, imports operations and
starts a sync · org:manage (owner, admin) connects, disconnects, chooses organisations, changes the settings and refreshes
the sign-in. Every query is scoped to the caller's organisation (X-Org-Id).
"""

from __future__ import annotations

import hashlib
import logging
import secrets as pysecrets
import threading
import time
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import func, select

from app.api.deps import OrgContext, require
from app.core.config import get_settings
from app.core.errors import BadRequest, Conflict, NotFound
from app.core.permissions import Perm, has_perm
from app.db.session import SessionLocal, get_db
from app.models import DeereField, DeereOperation, DeereOrganization, Farm, Field, FleetAsset, FleetConnection
from app.services.audit import audit
from app.services.deere import app as deere_app
from app.services.deere import client as jd
from app.services.deere import sync as dsync
from app.services.fleet.secrets import seal, unseal

router = APIRouter(prefix="/integrations/john-deere", tags=["integrations"])
log = logging.getLogger("agrosyntra.deere")
STATE_TTL = 15 * 60
RUN_INLINE = False  # tests run syncs in the request instead of a background thread


def _web(q: str) -> str:
    return f"{get_settings().public_web_url.rstrip('/')}/integrations?deere={q}"


def _hash(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def _conn(ctx: OrgContext, required: bool = True) -> FleetConnection | None:
    c = dsync.connection(ctx.db, ctx.org.id)
    if c is None and required:
        raise NotFound("John Deere is not connected")
    return c


def _start_sync(conn_id: uuid.UUID, reason: str, full: bool = False) -> None:
    def work() -> None:
        db = SessionLocal()
        try:
            c = db.get(FleetConnection, conn_id)
            if c is not None:
                dsync.sync_connection(db, c, reason=reason, full=full)
        except Exception:  # noqa: BLE001
            log.exception("background John Deere sync failed")
        finally:
            db.close()

    if RUN_INLINE:
        work()
    else:
        threading.Thread(target=work, name=f"deere-sync-{conn_id}", daemon=True).start()


# ------------------------------------------------------------------ status
def _counts(ctx: OrgContext, c: FleetConnection) -> dict:
    db = ctx.db
    fl = dict(db.execute(select(DeereField.link, func.count()).where(DeereField.connection_id == c.id, DeereField.archived.is_(False)).group_by(DeereField.link)).all())
    suggested = (
        db.scalar(select(func.count()).select_from(DeereField).where(DeereField.connection_id == c.id, DeereField.link == "none", DeereField.suggestion_id.is_not(None), DeereField.archived.is_(False))) or 0
    )
    changed = (
        db.scalar(
            select(func.count())
            .select_from(DeereField)
            .where(DeereField.connection_id == c.id, DeereField.link.in_(["linked", "imported"]), DeereField.boundary_sig != DeereField.linked_sig, DeereField.archived.is_(False))
        )
        or 0
    )
    ops = dict(db.execute(select(DeereOperation.status, func.count()).where(DeereOperation.connection_id == c.id).group_by(DeereOperation.status)).all())
    orgs = db.scalars(select(DeereOrganization).where(DeereOrganization.connection_id == c.id)).all()
    machines = db.scalar(select(func.count()).select_from(FleetAsset).where(FleetAsset.connection_id == c.id)) or 0
    return {
        "organizations": sum(1 for o in orgs if o.access != "removed"),
        "selected": sum(1 for o in orgs if o.selected and o.access == "granted"),
        "needs_access": sum(1 for o in orgs if o.access == "needs_access"),
        "fields": sum(fl.values()),
        "linked": fl.get("linked", 0) + fl.get("imported", 0),
        "unlinked": fl.get("none", 0),
        "ignored": fl.get("ignored", 0),
        "suggested": suggested,
        "boundary_changed": changed,
        "operations": sum(ops.values()),
        "imported": ops.get("imported", 0),
        "waiting": ops.get("new", 0) + ops.get("ready", 0) + ops.get("pending", 0),
        "failed": ops.get("failed", 0),
        "machines": machines,
    }


def _status(ctx: OrgContext) -> dict:
    db = ctx.db
    cfg = deere_app.config(db)
    perms = {"manage": has_perm(ctx.role, Perm.org_manage), "write": has_perm(ctx.role, Perm.fields_write)}
    platform = {"configured": deere_app.configured(db), "environment": cfg["environment"]}
    c = _conn(ctx, required=False)
    if c is None:
        return {"platform": platform, "permissions": perms, "connection": None}
    tok = unseal(c.secret_enc)
    cc = c.config or {}
    st = dsync.state_of(c)
    if dsync.busy(c) is False and st.get("state") == "running":
        st["state"] = "idle"  # a sync that died with its server
    nxt = dsync.next_sync_at(c)
    return {
        "platform": platform,
        "permissions": perms,
        "connection": {
            "id": str(c.id),
            "status": c.status if tok.get("refresh_token") or tok.get("access_token") else "needs_auth",
            "authorized": bool(tok.get("refresh_token")),
            "account": cc.get("deere_user") or {},
            "connected_at": cc.get("connected_at"),
            "connected_by": cc.get("connected_by_name"),
            "environment": cc.get("environment") or cfg["environment"],
            "token": {"expires_at": tok.get("expires_at"), "refreshed_at": cc.get("token_refreshed_at"), "has_refresh": bool(tok.get("refresh_token")), "scope": tok.get("scope") or ""},
            "last_sync_at": c.last_sync_at.isoformat() if c.last_sync_at else None,
            "next_sync_at": nxt.isoformat() if nxt else None,
            "last_error": c.last_error,
            "sync": {"state": st.get("state") or "idle", "step": st.get("step"), "started_at": st.get("started_at"), "finished_at": st.get("finished_at"), "last": st.get("last") or {}},
            "runs": st.get("runs") or [],
            "settings": dsync.settings_of(c),
            "counts": _counts(ctx, c),
            "files_organization_id": cc.get("files_organization_id"),
        },
    }


@router.get("")
def status(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return _status(ctx)


# ------------------------------------------------------------------ connect (OAuth 2.0 + PKCE)
@router.post("/connect")
def connect(ctx: OrgContext = Depends(require(Perm.org_manage))):
    try:
        cfg = deere_app.require(ctx.db)
    except deere_app.DeereNotConfigured as e:
        raise BadRequest(str(e)) from e
    c = _conn(ctx, required=False)
    if c is None:
        c = FleetConnection(
            org_id=ctx.org.id, provider="john_deere", name="John Deere Operations Center", status="needs_auth", config={"managed": True, "environment": cfg["environment"], "settings": dict(dsync.SETTINGS)}
        )
        ctx.db.add(c)
        ctx.db.flush()
    state = pysecrets.token_urlsafe(32)
    verifier, challenge = jd.pkce_pair()
    c.config = {**(c.config or {}), "oauth_state": _hash(state), "oauth_started_at": time.time(), "oauth_user": str(ctx.user.id), "oauth_user_name": ctx.user.full_name or ctx.user.email}
    c.secret_enc = seal({**unseal(c.secret_enc), "pkce": verifier})
    audit(ctx.db, "integration.deere_connect_started", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="connection", target_id=str(c.id))
    ctx.db.commit()
    return {"url": jd.authorize_url(cfg, state, challenge)}


@router.get("/callback", include_in_schema=False)
def callback(state: str = "", code: str | None = None, error: str | None = None, error_description: str | None = None, db=Depends(get_db)):
    if not state:
        return RedirectResponse(_web("invalid"))
    h = _hash(state)
    c = next((x for x in db.scalars(select(FleetConnection).where(FleetConnection.provider == "john_deere")).all() if dsync.managed(x) and (x.config or {}).get("oauth_state") == h), None)
    if c is None:
        return RedirectResponse(_web("invalid"))
    cc = dict(c.config or {})
    started, user_id, user_name = float(cc.pop("oauth_started_at", 0) or 0), cc.pop("oauth_user", None), cc.pop("oauth_user_name", None)
    cc.pop("oauth_state", None)
    c.config = cc
    sec = unseal(c.secret_enc)
    verifier = sec.pop("pkce", None)
    c.secret_enc = seal(sec) if sec else None
    had_tokens = bool(sec.get("refresh_token"))
    if error or not code or not verifier or time.time() - started > STATE_TTL:
        if not had_tokens:
            c.status, c.last_error = "needs_auth", "Sign-in was cancelled" if error == "access_denied" else f"Sign-in did not finish ({error or 'expired'})"
        db.commit()
        return RedirectResponse(_web("cancelled" if error == "access_denied" else "failed"))
    try:
        cfg = deere_app.require(db)
        tokens = jd.exchange_code(cfg, code, verifier)
    except (jd.DeereError, deere_app.DeereNotConfigured) as e:
        c.status, c.last_error = ("needs_auth" if not had_tokens else c.status), str(e)[:300]
        db.commit()
        return RedirectResponse(_web("failed"))
    jd.save_tokens(db, c, tokens)
    who = jd.userinfo(cfg, tokens["access_token"])
    cc = dict(c.config or {})
    cc.update(
        {
            "deere_user": who or cc.get("deere_user") or {},
            "connected_at": datetime.now(UTC).isoformat(),
            "connected_by": user_id,
            "connected_by_name": user_name,
            "environment": cfg["environment"],
            "api_base": cfg["api_base"],
        }
    )
    c.config = cc
    c.status, c.last_error = "active", None
    audit(
        db,
        "integration.deere_connected",
        actor_id=uuid.UUID(user_id) if user_id else None,
        org_id=c.org_id,
        target_type="connection",
        target_id=str(c.id),
        data={"deere_user": who.get("email") or who.get("name") or ""},
    )
    db.commit()
    try:  # organisations right away: the customer may still have to share them with AgroSyntra in John Deere
        orgs = dsync.sync_organizations(db, jd.DeereClient(db, c, cfg), c)
    except jd.DeereError as e:
        c.last_error = str(e)[:300]
        db.commit()
        return RedirectResponse(_web("connected"))
    if not any(o.access == "granted" for o in orgs):
        target = next((o.connections_url for o in orgs if o.connections_url), None) or dsync.connections_url(cfg)
        return RedirectResponse(target)
    _start_sync(c.id, "connected", full=True)
    return RedirectResponse(_web("connected"))


@router.post("/refresh-token")
def refresh_token(ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = _conn(ctx)
    try:
        cfg = deere_app.require(ctx.db)
        jd.refresh_tokens(ctx.db, c, cfg, force=True)
        c.status, c.last_error = "active", None
    except jd.DeereAuthError as e:
        c.status, c.last_error = "needs_auth", str(e)
        ctx.db.commit()
        raise BadRequest(str(e)) from e
    except (jd.DeereError, deere_app.DeereNotConfigured) as e:
        raise BadRequest(str(e)) from e
    audit(ctx.db, "integration.deere_token_refreshed", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="connection", target_id=str(c.id))
    ctx.db.commit()
    return _status(ctx)


@router.delete("")
def disconnect(ctx: OrgContext = Depends(require(Perm.org_manage))):
    """Revoke the sign-in at John Deere and forget the account. Fields, operations and yield maps already imported stay."""
    c = _conn(ctx)
    tok = unseal(c.secret_enc)
    revoked = False
    cfg = deere_app.config(ctx.db)
    if cfg["source"]:
        revoked = jd.revoke(cfg, tok.get("refresh_token"), "refresh_token")
        jd.revoke(cfg, tok.get("access_token"), "access_token")
    who = (c.config or {}).get("deere_user") or {}
    ctx.db.execute(DeereOperation.__table__.delete().where(DeereOperation.connection_id == c.id))
    ctx.db.execute(DeereField.__table__.delete().where(DeereField.connection_id == c.id))
    ctx.db.execute(DeereOrganization.__table__.delete().where(DeereOrganization.connection_id == c.id))
    ctx.db.delete(c)
    audit(
        ctx.db,
        "integration.deere_disconnected",
        actor_id=ctx.user.id,
        org_id=ctx.org.id,
        target_type="connection",
        target_id=str(c.id),
        data={"revoked": revoked, "deere_user": who.get("email") or who.get("name") or ""},
    )
    ctx.db.commit()
    return {"ok": True, "revoked": revoked}


# ------------------------------------------------------------------ settings & sync
class SettingsIn(BaseModel):
    auto_sync: bool | None = None
    interval_h: int | None = None
    import_operations: bool | None = None
    yield_maps: bool | None = None
    auto_link: bool | None = None
    auto_import_fields: bool | None = None
    update_boundaries: bool | None = None
    farms_from_deere: bool | None = None
    history_seasons: int | None = PField(default=None, ge=1, le=10)
    files_organization_id: str | None = None


@router.patch("/settings")
def save_settings(body: SettingsIn, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = _conn(ctx)
    d = body.model_dump(exclude_none=True)
    if "interval_h" in d and d["interval_h"] not in dsync.INTERVALS:
        raise BadRequest(f"Sync every {', '.join(map(str, dsync.INTERVALS))} hours")
    files_org = d.pop("files_organization_id", None)
    cc = dict(c.config or {})
    cc["settings"] = {**dsync.settings_of(c), **d}
    if files_org is not None:
        if files_org and not ctx.db.scalar(select(DeereOrganization).where(DeereOrganization.connection_id == c.id, DeereOrganization.deere_id == files_org)):
            raise BadRequest("Unknown John Deere organisation")
        cc["files_organization_id"] = files_org or None
    c.config = cc
    audit(ctx.db, "integration.deere_settings", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="connection", target_id=str(c.id), data=d)
    ctx.db.commit()
    return _status(ctx)


@router.post("/sync")
def sync_now(ctx: OrgContext = Depends(require(Perm.fields_write)), full: bool = False):
    c = _conn(ctx)
    if not unseal(c.secret_enc).get("refresh_token"):
        raise BadRequest("Connect John Deere first")
    if dsync.busy(c):
        raise Conflict("A sync is already running")
    try:
        deere_app.require(ctx.db)
    except deere_app.DeereNotConfigured as e:
        raise BadRequest(str(e)) from e
    dsync._set_state(ctx.db, c, state="running", step="queued", started_at=datetime.now(UTC).isoformat())
    _start_sync(c.id, "manual", full=full)
    ctx.db.expire_all()
    return _status(ctx)


# ------------------------------------------------------------------ organisations
def _org_out(o: DeereOrganization) -> dict:
    return {
        "id": o.deere_id,
        "name": o.name,
        "type": o.type,
        "access": o.access,
        "connections_url": o.connections_url,
        "selected": o.selected,
        "fields": o.fields_count,
        "last_sync_at": o.last_sync_at.isoformat() if o.last_sync_at else None,
        "error": o.error,
    }


@router.get("/organizations")
def organizations(ctx: OrgContext = Depends(require(Perm.fields_read))):
    c = _conn(ctx)
    rows = ctx.db.scalars(select(DeereOrganization).where(DeereOrganization.connection_id == c.id, DeereOrganization.org_id == ctx.org.id).order_by(DeereOrganization.name)).all()
    cfg = deere_app.config(ctx.db)
    return {"organizations": [_org_out(o) for o in rows if o.access != "removed"], "manage_url": dsync.connections_url(cfg) if cfg["client_id"] else None}


@router.post("/organizations/refresh")
def refresh_organizations(ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    try:
        dsync.sync_organizations(ctx.db, jd.DeereClient(ctx.db, c), c)
    except jd.DeereAuthError as e:
        c.status, c.last_error = "needs_auth", str(e)
        ctx.db.commit()
        raise BadRequest(str(e)) from e
    except (jd.DeereError, deere_app.DeereNotConfigured) as e:
        raise BadRequest(str(e)) from e
    return organizations(ctx)


class SelectionIn(BaseModel):
    ids: list[str]


@router.put("/organizations/selection")
def select_organizations(body: SelectionIn, ctx: OrgContext = Depends(require(Perm.org_manage))):
    c = _conn(ctx)
    want = set(body.ids)
    for o in ctx.db.scalars(select(DeereOrganization).where(DeereOrganization.connection_id == c.id)):
        if o.deere_id in want and o.access != "granted":
            raise BadRequest(f"Share “{o.name}” with AgroSyntra in John Deere first")
        o.selected = o.deere_id in want
    audit(ctx.db, "integration.deere_orgs_selected", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="connection", target_id=str(c.id), data={"count": len(want)})
    ctx.db.commit()
    return organizations(ctx)


# ------------------------------------------------------------------ fields
def _names(ctx: OrgContext, ids: set) -> dict:
    ids = {i for i in ids if i}
    return dict(ctx.db.execute(select(Field.id, Field.name).where(Field.org_id == ctx.org.id, Field.id.in_(ids))).all()) if ids else {}


def _field_out(r: DeereField, names: dict, orgs: dict, ops: dict) -> dict:
    return {
        "id": str(r.id),
        "deere_id": r.deere_id,
        "organization": orgs.get(r.deere_org_id, r.deere_org_id),
        "organization_id": r.deere_org_id,
        "name": r.name,
        "farm": r.farm_name,
        "client": r.client_name,
        "area_ha": r.area_ha,
        "has_boundary": bool(r.boundary),
        "archived": r.archived,
        "link": r.link,
        "field_id": str(r.field_id) if r.field_id else None,
        "field_name": names.get(r.field_id),
        "suggestion_id": str(r.suggestion_id) if r.suggestion_id else None,
        "suggestion_name": names.get(r.suggestion_id),
        "suggestion_score": r.suggestion_score,
        "boundary_changed": bool(r.field_id and r.boundary_sig and r.boundary_sig != r.linked_sig),
        "operations": ops.get(r.id, 0),
        "error": r.error,
        "last_seen_at": r.last_seen_at.isoformat() if r.last_seen_at else None,
    }


@router.get("/fields")
def list_fields(
    ctx: OrgContext = Depends(require(Perm.fields_read)), show: str = Query(default="all", pattern="^(all|unlinked|suggested|linked|ignored|changed|archived)$"), q: str = "", organization: str | None = None
):
    c = _conn(ctx)
    stmt = select(DeereField).where(DeereField.connection_id == c.id, DeereField.org_id == ctx.org.id)
    stmt = stmt.where(DeereField.archived.is_(show == "archived"))
    if show == "unlinked":
        stmt = stmt.where(DeereField.link == "none")
    elif show == "suggested":
        stmt = stmt.where(DeereField.link == "none", DeereField.suggestion_id.is_not(None))
    elif show == "linked":
        stmt = stmt.where(DeereField.link.in_(["linked", "imported"]))
    elif show == "ignored":
        stmt = stmt.where(DeereField.link == "ignored")
    elif show == "changed":
        stmt = stmt.where(DeereField.link.in_(["linked", "imported"]), DeereField.boundary_sig != DeereField.linked_sig)
    if organization:
        stmt = stmt.where(DeereField.deere_org_id == organization)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(DeereField.name.ilike(like) | DeereField.farm_name.ilike(like) | DeereField.client_name.ilike(like))
    rows = ctx.db.scalars(stmt.order_by(DeereField.client_name, DeereField.farm_name, DeereField.name).limit(2000)).all()
    names = _names(ctx, {r.field_id for r in rows} | {r.suggestion_id for r in rows})
    orgs = dict(ctx.db.execute(select(DeereOrganization.deere_id, DeereOrganization.name).where(DeereOrganization.connection_id == c.id)).all())
    ops = dict(ctx.db.execute(select(DeereOperation.deere_field_id, func.count()).where(DeereOperation.connection_id == c.id).group_by(DeereOperation.deere_field_id)).all())
    local = ctx.db.execute(select(Field.id, Field.name, Field.area_ha).where(Field.org_id == ctx.org.id, Field.status != "archived").order_by(Field.name)).all()
    taken = {fid for (fid,) in ctx.db.execute(select(DeereField.field_id).where(DeereField.org_id == ctx.org.id, DeereField.field_id.is_not(None)))}
    return {
        "fields": [_field_out(r, names, orgs, ops) for r in rows],
        "local_fields": [{"id": str(i), "name": n, "area_ha": a, "linked": i in taken} for i, n, a in local],
        "farms": [{"id": str(i), "name": n} for i, n in ctx.db.execute(select(Farm.id, Farm.name).where(Farm.org_id == ctx.org.id).order_by(Farm.name))],
    }


def _rows(ctx: OrgContext, c: FleetConnection, ids: list[str]) -> list[DeereField]:
    try:
        uids = [uuid.UUID(i) for i in ids]
    except ValueError as e:
        raise BadRequest("Unknown field") from e
    rows = ctx.db.scalars(select(DeereField).where(DeereField.connection_id == c.id, DeereField.org_id == ctx.org.id, DeereField.id.in_(uids))).all()
    if len(rows) != len(set(uids)):
        raise NotFound("John Deere field not found")
    return list(rows)


def _after_link(ctx: OrgContext, c: FleetConnection, rows: list[DeereField]) -> None:
    """Fetch and import the operations of newly linked fields right away (in the background)."""
    if not dsync.settings_of(c)["import_operations"] or not rows or dsync.busy(c):
        return
    ids = [r.id for r in rows]

    def work() -> None:
        db = SessionLocal()
        try:
            conn = db.get(FleetConnection, c.id)
            client = jd.DeereClient(db, conn)
            run = dsync._run_counts()
            for r in db.scalars(select(DeereField).where(DeereField.id.in_(ids))):
                dsync.sync_field_operations(db, client, conn, r, run, full=True)
            db.commit()
            dsync.import_operations(db, client, conn, run)
        except Exception:  # noqa: BLE001 - the next sync retries
            db.rollback()
            log.exception("operations of newly linked fields")
        finally:
            db.close()

    if RUN_INLINE:
        work()
    else:
        threading.Thread(target=work, daemon=True).start()


class ImportIn(BaseModel):
    ids: list[str] = PField(min_length=1, max_length=2000)
    farm_id: uuid.UUID | None = None


@router.post("/fields/import")
def import_fields(body: ImportIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    if body.farm_id and not ctx.db.scalar(select(Farm).where(Farm.id == body.farm_id, Farm.org_id == ctx.org.id)):
        raise BadRequest("Farm not found")
    rows = [r for r in _rows(ctx, c, body.ids) if r.link in ("none", "ignored")]
    for r in rows:
        r.link = "none" if r.link == "ignored" else r.link
    made = dsync.import_fields(ctx.db, c, rows, body.farm_id, user=ctx.user)
    audit(ctx.db, "integration.deere_fields_imported", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="connection", target_id=str(c.id), data={"count": len(made)})
    ctx.db.commit()
    _after_link(ctx, c, rows)
    return {"imported": len(made), "fields": [{"id": str(f.id), "name": f.name} for f in made]}


class LinkIn(BaseModel):
    field_id: uuid.UUID


@router.post("/fields/{rid}/link")
def link_field(rid: uuid.UUID, body: LinkIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    r = _rows(ctx, c, [str(rid)])[0]
    dsync.link(ctx.db, c, r, body.field_id)
    audit(ctx.db, "integration.deere_field_linked", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=str(body.field_id), data={"deere_field": r.name})
    ctx.db.commit()
    _after_link(ctx, c, [r])
    return {"ok": True}


class IdsIn(BaseModel):
    ids: list[str] | None = None


@router.post("/fields/accept-suggestions")
def accept_suggestions(body: IdsIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    stmt = select(DeereField).where(DeereField.connection_id == c.id, DeereField.org_id == ctx.org.id, DeereField.link == "none", DeereField.suggestion_id.is_not(None), DeereField.archived.is_(False))
    rows = _rows(ctx, c, body.ids) if body.ids else list(ctx.db.scalars(stmt.order_by(DeereField.suggestion_score.desc())))
    done, skipped = [], 0
    taken = {fid for (fid,) in ctx.db.execute(select(DeereField.field_id).where(DeereField.org_id == ctx.org.id, DeereField.field_id.is_not(None)))}
    for r in rows:
        if r.link != "none" or not r.suggestion_id or r.suggestion_id in taken:
            skipped += 1
            continue
        fid = r.suggestion_id
        dsync.link(ctx.db, c, r, fid)
        taken.add(fid)
        done.append(r)
    ctx.db.commit()
    _after_link(ctx, c, done)
    return {"linked": len(done), "skipped": skipped}


@router.post("/fields/{rid}/unlink")
def unlink_field(rid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    r = _rows(ctx, c, [str(rid)])[0]
    dsync.unlink(ctx.db, r)
    dsync.match_fields(ctx.db, c, [r], auto_link=False)
    ctx.db.commit()
    return {"ok": True}


@router.post("/fields/{rid}/ignore")
def ignore_field(rid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    r = _rows(ctx, c, [str(rid)])[0]
    if r.field_id:
        dsync.unlink(ctx.db, r)
    r.link, r.suggestion_id, r.suggestion_score = "ignored", None, None
    ctx.db.commit()
    return {"ok": True}


@router.post("/fields/{rid}/restore")
def restore_field(rid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    r = _rows(ctx, c, [str(rid)])[0]
    if r.link == "ignored":
        r.link = "none"
        dsync.match_fields(ctx.db, c, [r], auto_link=False)
    ctx.db.commit()
    return {"ok": True}


@router.post("/fields/{rid}/apply-boundary")
def apply_boundary(rid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    c = _conn(ctx)
    r = _rows(ctx, c, [str(rid)])[0]
    try:
        dsync.apply_boundary(ctx.db, c, r)
    except dsync.geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    audit(ctx.db, "integration.deere_boundary_applied", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="field", target_id=str(r.field_id))
    ctx.db.commit()
    return {"ok": True}


@router.get("/fields/{rid}/boundary")
def field_boundary(rid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    c = _conn(ctx)
    r = _rows(ctx, c, [str(rid)])[0]
    local = None
    if r.field_id or r.suggestion_id:
        f = ctx.db.get(Field, r.field_id or r.suggestion_id)
        if f is not None and f.org_id == ctx.org.id:
            from app.services import geo

            local = {"id": str(f.id), "name": f.name, "geometry": geo.geojson_of(f.geom)}
    return {"deere": r.boundary, "local": local}


# ------------------------------------------------------------------ operations
@router.get("/operations")
def list_operations(
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    status: str = Query(default="all", pattern="^(all|imported|waiting|failed)$"),
    type: str | None = Query(default=None, pattern="^(harvest|application|seeding|tillage|other)$"),
    season: str | None = None,
    limit: int = Query(default=200, le=1000),
    offset: int = Query(default=0, ge=0),
):
    c = _conn(ctx)
    stmt = select(DeereOperation).where(DeereOperation.connection_id == c.id, DeereOperation.org_id == ctx.org.id)
    if status == "imported":
        stmt = stmt.where(DeereOperation.status == "imported")
    elif status == "waiting":
        stmt = stmt.where(DeereOperation.status.in_(["new", "ready", "pending"]))
    elif status == "failed":
        stmt = stmt.where(DeereOperation.status.in_(["failed", "skipped"]))
    if type:
        stmt = stmt.where(DeereOperation.type == type)
    if season:
        stmt = stmt.where(DeereOperation.season == season)
    total = ctx.db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = ctx.db.scalars(stmt.order_by(DeereOperation.start_at.desc().nulls_last()).offset(offset).limit(limit)).all()
    dfs = {r.id: r for r in ctx.db.scalars(select(DeereField).where(DeereField.id.in_({o.deere_field_id for o in rows if o.deere_field_id})))} if rows else {}
    names = _names(ctx, {o.field_id for o in rows})
    seasons = sorted({s for (s,) in ctx.db.execute(select(DeereOperation.season).where(DeereOperation.connection_id == c.id).distinct()) if s}, reverse=True)
    return {
        "total": total,
        "seasons": seasons,
        "operations": [
            {
                "id": str(o.id),
                "deere_id": o.deere_id,
                "type": o.type,
                "crop": o.crop,
                "season": o.season,
                "start": o.start_at.isoformat() if o.start_at else None,
                "end": o.end_at.isoformat() if o.end_at else None,
                "deere_field": dfs[o.deere_field_id].name if o.deere_field_id in dfs else "",
                "field_id": str(o.field_id) if o.field_id else None,
                "field_name": names.get(o.field_id),
                "area_ha": o.area_ha,
                "products": o.products,
                "varieties": o.varieties,
                "machines": o.machines,
                "summary": o.summary,
                "status": o.status,
                "error": o.error,
                "operation_id": str(o.operation_id) if o.operation_id else None,
                "yield_map_id": str(o.yield_map_id) if o.yield_map_id else None,
            }
            for o in rows
        ],
    }


@router.post("/operations/{oid}/import")
def import_operation(oid: uuid.UUID, ctx: OrgContext = Depends(require(Perm.operations_write))):
    c = _conn(ctx)
    rec = ctx.db.scalar(select(DeereOperation).where(DeereOperation.id == oid, DeereOperation.connection_id == c.id, DeereOperation.org_id == ctx.org.id))
    if rec is None:
        raise NotFound("Operation not found")
    if rec.status in ("failed", "skipped"):
        rec.status, rec.attempts = "ready", 0
    try:
        st = dsync.import_operation(ctx.db, jd.DeereClient(ctx.db, c), c, rec)
    except jd.DeereAuthError as e:
        c.status, c.last_error = "needs_auth", str(e)
        ctx.db.commit()
        raise BadRequest(str(e)) from e
    except (jd.DeereError, deere_app.DeereNotConfigured) as e:
        raise BadRequest(str(e)) from e
    ctx.db.commit()
    return {"status": st, "error": rec.error}

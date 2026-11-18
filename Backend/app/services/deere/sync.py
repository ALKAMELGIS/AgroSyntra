"""Synchronise a connected John Deere account with one AgroSyntra organisation.

  organisations  every organisation the account belongs to; the ones AgroSyntra may read are "granted", the others carry the
                 John Deere page where the customer shares them ("needs access"). Only selected organisations are synced.
  fields         each field with its active boundary, farm and client. A field is mapped to an AgroSyntra field by the user
                 (link / import as new / ignore) or automatically when the boundaries clearly overlap (auto-link). The
                 mapping is kept: re-syncs update names and boundaries and flag a changed boundary instead of overwriting.
  operations     harvest / application / seeding / tillage of linked fields with their measurement totals; each one becomes
                 a done operation in AgroSyntra (and a yield map for harvests), exactly once.

Every row is written with the connection's org_id; nothing here reads or writes another organisation's data.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta

from shapely.geometry import shape
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, BadRequest
from app.models import DeereField, DeereOperation, DeereOrganization, ExternalImport, Farm, Field, FleetConnection, Operation
from app.services import billing, geo, yield_store
from app.services import yield_maps as ym
from app.services.deere import app as deere_app
from app.services.deere.client import DeereAccessError, DeereAuthError, DeereClient, DeereError
from app.services.fleet.base import parse_ts

log = logging.getLogger("agrosyntra.deere")
SETTINGS = {
    "auto_sync": True,
    "interval_h": 6,
    "import_operations": True,
    "yield_maps": True,
    "auto_link": True,
    "auto_import_fields": False,
    "update_boundaries": False,
    "farms_from_deere": True,
    "history_seasons": 2,
}
INTERVALS = (1, 3, 6, 12, 24)
AUTO_LINK_IOU = 0.85
SUGGEST_IOU = 0.4
MAX_ATTEMPTS = 24
STALE = timedelta(minutes=45)
FERT = re.compile(r"fert|urea|nitro|\buan\b|npk|ammon|\bdap\b|\bmap\b|potash|sulphate|sulfate|kcl", re.I)
_running: set[str] = set()
_mx = threading.Lock()


# ------------------------------------------------------------------ connection helpers
def connection(db: Session, org_id: uuid.UUID) -> FleetConnection | None:
    rows = db.scalars(select(FleetConnection).where(FleetConnection.org_id == org_id, FleetConnection.provider == "john_deere").order_by(FleetConnection.created_at)).all()
    return next((c for c in rows if managed(c)), None)


def managed(conn: FleetConnection) -> bool:
    return bool((conn.config or {}).get("managed"))


def settings_of(conn: FleetConnection) -> dict:
    return {**SETTINGS, **((conn.config or {}).get("settings") or {})}


def state_of(conn: FleetConnection) -> dict:
    return dict((conn.cursor or {}).get("__deere") or {})


def _set_state(db: Session, conn: FleetConnection, **kw) -> None:
    cur = dict(conn.cursor or {})
    st = {**(cur.get("__deere") or {}), **kw}
    cur["__deere"] = st
    conn.cursor = cur
    db.commit()


def next_sync_at(conn: FleetConnection) -> datetime | None:
    s = settings_of(conn)
    if not s["auto_sync"] or conn.status == "needs_auth":
        return None
    last = state_of(conn).get("finished_at")
    if not last:
        return datetime.now(UTC)
    return datetime.fromisoformat(last) + timedelta(hours=float(s["interval_h"]))


# ------------------------------------------------------------------ parsing
def _embedded(obj: dict, key: str) -> list[dict]:
    v = obj.get(key)
    if isinstance(v, dict):
        v = v.get("values") if isinstance(v.get("values"), list) else [v]
    return [x for x in (v or []) if isinstance(x, dict)]


def _link(obj: dict, rel: str) -> str | None:
    return next((ln.get("uri") for ln in obj.get("links") or [] if isinstance(ln, dict) and ln.get("rel") == rel), None)


def boundary_geojson(b: dict) -> dict | None:
    """John Deere boundary (multipolygons → rings → points{lat, lon}, exterior / interior) → GeoJSON MultiPolygon."""
    polys: list[list] = []
    for mp in b.get("multipolygons") or []:
        ext: list[list] = []
        holes: list[list] = []
        for ring in mp.get("rings") or []:
            pts = []
            for p in ring.get("points") or []:
                try:
                    pts.append([round(float(p["lon"]), 8), round(float(p["lat"]), 8)])
                except (KeyError, TypeError, ValueError):
                    continue
            if len(pts) < 3:
                continue
            if pts[0] != pts[-1]:
                pts.append(pts[0])
            (holes if str(ring.get("type") or "exterior").lower() == "interior" else ext).append(pts)
        for e in ext:
            poly = shape({"type": "Polygon", "coordinates": [e]})
            mine = [h for h in holes if poly.contains(shape({"type": "Polygon", "coordinates": [h]}).representative_point())]
            polys.append([e, *mine])
    return {"type": "MultiPolygon", "coordinates": polys} if polys else None


def _pick_boundary(bs: list[dict]) -> dict | None:
    live = [b for b in bs if not b.get("archived")]
    return next((b for b in live if b.get("active") is True), None) or (live[0] if live else None)


def _area(b: dict) -> float | None:
    a = b.get("area") or {}
    v = a.get("valueAsDouble", a.get("value"))
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    unit = str(a.get("unit") or a.get("unitId") or "ha").lower()
    return round(v * 0.4046856, 4) if unit.startswith("ac") else round(v, 4)


def _sig(g: dict | None) -> str:
    return hashlib.sha1(json.dumps(g, sort_keys=True).encode()).hexdigest() if g else ""


def _kind(t: str) -> str:
    t = (t or "").lower()
    return "harvest" if "harvest" in t else "seeding" if "seed" in t or "plant" in t else "application" if "appl" in t else "tillage" if "till" in t else "other"


LABELS = {
    "averageYield": "Average yield",
    "yield": "Total yield",
    "averageMoisture": "Average moisture",
    "wetMass": "Wet mass",
    "area": "Area",
    "averageMaterial": "Average rate",
    "totalMaterial": "Total applied",
    "averageSpeed": "Average speed",
    "averageDepth": "Average depth",
    "averageSeedingRate": "Average seeding rate",
    "totalSeeds": "Total seeds",
    "averageTargetRate": "Target rate",
}


UNITS = {"prcnt": "%", "ha": "ha", "ac": "ac", "kg": "kg", "t": "t", "l": "L", "gal": "gal", "bu": "bu", "lb": "lb", "seeds": "seeds", "mi1hr-1": "mph", "km1hr-1": "km/h"}


def unit(u: str) -> str:
    """John Deere unit ids (t1ha-1, kg1ha-1, bu1ac-1, seeds1ac-1, prcnt) → readable (t/ha, kg/ha, bu/ac, seeds/ac, %)."""
    if u in UNITS:
        return UNITS[u]
    m = re.fullmatch(r"([a-zA-Z]+)1([a-zA-Z]+)-1", u)
    return f"{UNITS.get(m.group(1), m.group(1))}/{UNITS.get(m.group(2), m.group(2))}" if m else u


def summarise(ms: list[dict]) -> tuple[dict, float | None, list[str]]:
    """Readable totals / averages of an operation's measurement types, the worked area in ha, and product / variety names."""
    out: dict[str, str] = {}
    area = None
    names: list[str] = []
    for m in ms:
        for k, v in m.items():
            if isinstance(v, dict) and isinstance(v.get("value"), (int, float)):
                raw = str(v.get("unitId") or "")
                u = unit(raw)
                label = LABELS.get(k) or re.sub(r"(?<!^)([A-Z])", r" \1", k).capitalize()
                out.setdefault(label, f"{float(v['value']):,.2f}".rstrip("0").rstrip(".") + ((u if u == "%" else f" {u}") if u else ""))
                if k == "area" and area is None:
                    area = float(v["value"]) * (0.4046856 if raw.lower() in ("ac", "acre", "acres") else 1.0)
        for p in (m.get("productTotals") or []) + (m.get("varietyTotals") or []):
            if isinstance(p, dict) and p.get("name") and p["name"] not in names:
                names.append(str(p["name"]))
    return out, (round(area, 2) if area else None), names


# ------------------------------------------------------------------ organisations
def sync_organizations(db: Session, client: DeereClient, conn: FleetConnection) -> list[DeereOrganization]:
    now = datetime.now(UTC)
    rows = {r.deere_id: r for r in db.scalars(select(DeereOrganization).where(DeereOrganization.connection_id == conn.id))}
    first = not rows
    seen = set()
    back = f"{get_settings().public_web_url.rstrip('/')}/integrations?deere=organizations"
    for o in client.organizations():
        oid = str(o.get("id") or "")
        if not oid:
            continue
        seen.add(oid)
        r = rows.get(oid)
        if r is None:
            r = DeereOrganization(org_id=conn.org_id, connection_id=conn.id, deere_id=oid)
            db.add(r)
            rows[oid] = r
        r.name, r.type = str(o.get("name") or oid)[:300], str(o.get("type") or "")[:40]
        need = _link(o, "connections")
        r.access = "needs_access" if need else "granted"
        r.connections_url = f"{need}{'&' if '?' in need else '?'}redirect_uri={back}" if need else None
        r.last_sync_at = now
        if first and r.access == "granted":
            r.selected = True  # first connection: every organisation already shared is synced; the user can deselect
    for oid, r in rows.items():
        if oid not in seen:
            r.access, r.selected, r.error = "removed", False, "No longer in this John Deere account"
    db.commit()
    return list(rows.values())


def connections_url(cfg: dict) -> str:
    back = f"{get_settings().public_web_url.rstrip('/')}/integrations?deere=organizations"
    return f"{deere_app.CONNECTIONS.format(client_id=cfg['client_id'])}?redirect_uri={back}"


# ------------------------------------------------------------------ fields
def _local_index(db: Session, org_id: uuid.UUID) -> list[tuple[uuid.UUID, object]]:
    return [(fid, geo.from_db(g)) for fid, g in db.execute(select(Field.id, Field.geom).where(Field.org_id == org_id, Field.status != "archived"))]


def _best_match(g, index: list, taken: set) -> tuple[uuid.UUID | None, float]:
    best, score = None, 0.0
    for fid, lg in index:
        if not g.envelope.intersects(lg.envelope):
            continue
        try:
            inter = g.intersection(lg).area
            if not inter:
                continue
            iou = inter / g.union(lg).area
        except Exception:  # noqa: BLE001 - invalid geometry on one side
            continue
        if fid in taken:
            iou *= 0.5  # already mapped to another John Deere field: only suggest when nothing better
        if iou > score:
            best, score = fid, iou
    return best, round(score, 3)


def sync_fields(db: Session, client: DeereClient, conn: FleetConnection, org: DeereOrganization, run: dict) -> None:
    now = datetime.now(UTC)
    s = settings_of(conn)
    rows = {r.deere_id: r for r in db.scalars(select(DeereField).where(DeereField.connection_id == conn.id, DeereField.deere_org_id == org.deere_id))}
    seen = set()
    for f in client.fields(org.deere_id):
        fid = str(f.get("id") or "")
        if not fid:
            continue
        seen.add(fid)
        bs = _embedded(f, "boundaries") or _embedded(f, "activeBoundary")
        if not bs:
            bs = client.boundaries(org.deere_id, fid)
        b = _pick_boundary(bs)
        g = boundary_geojson(b) if b else None
        r = rows.get(fid)
        if r is None:
            r = DeereField(org_id=conn.org_id, connection_id=conn.id, deere_org_id=org.deere_id, deere_id=fid)
            db.add(r)
            rows[fid] = r
            run["fields_new"] += 1
        farms, clients = _embedded(f, "farms"), _embedded(f, "clients")
        r.name = str(f.get("name") or fid)[:300]
        r.farm_name = str(farms[0].get("name") or "")[:300] if farms else ""
        r.client_name = str(clients[0].get("name") or "")[:300] if clients else ""
        r.archived = bool(f.get("archived"))
        r.boundary, r.boundary_sig = g, _sig(g)
        r.area_ha = _area(b) if b else None
        if g and r.area_ha is None:
            try:
                r.area_ha = round(geo.area_ha(shape(g)), 4)
            except Exception:  # noqa: BLE001
                r.area_ha = None
        r.error = None if g else "No boundary in John Deere yet"
        r.last_seen_at = now
    for fid, r in rows.items():
        if fid not in seen and not r.archived:
            r.archived, r.error = True, "Removed from John Deere"
    org.fields_count = len(seen)
    db.flush()
    match_fields(db, conn, list(rows.values()), auto_link=s["auto_link"], run=run)
    if s["update_boundaries"]:
        for r in rows.values():
            if r.link in ("linked", "imported") and r.field_id and r.boundary and r.boundary_sig != r.linked_sig:
                try:
                    apply_boundary(db, conn, r)
                    run["boundaries_updated"] += 1
                except (AppError, geo.GeometryError) as e:
                    r.error = str(e)[:300]
    if s["auto_import_fields"]:
        todo = [r for r in rows.values() if r.link == "none" and r.boundary and not r.archived and not r.suggestion_id]
        if todo:
            try:
                run["fields_imported"] += len(import_fields(db, conn, todo, None))
            except AppError as e:
                run["warnings"].append(f"New fields not imported: {e}")
    db.commit()


def match_fields(db: Session, conn: FleetConnection, rows: list[DeereField], auto_link: bool, run: dict | None = None) -> None:
    """Suggest the AgroSyntra field each unmapped John Deere field overlaps most; link it at once when they are clearly the same."""
    index = _local_index(db, conn.org_id)
    taken = {r.field_id for r in db.scalars(select(DeereField).where(DeereField.org_id == conn.org_id, DeereField.field_id.is_not(None)))}
    for r in rows:
        if r.link != "none" or not r.boundary or r.archived:
            if r.link != "none":
                r.suggestion_id, r.suggestion_score = None, None
            continue
        try:
            g = shape(r.boundary)
        except Exception:  # noqa: BLE001
            continue
        fid, score = _best_match(g, index, taken)
        r.suggestion_id, r.suggestion_score = (fid, score) if fid and score >= SUGGEST_IOU else (None, None)
        if auto_link and fid and score >= AUTO_LINK_IOU and fid not in taken:
            link(db, conn, r, fid, mode="linked")
            taken.add(fid)
            if run is not None:
                run["fields_linked"] += 1


def link(db: Session, conn: FleetConnection, r: DeereField, field_id: uuid.UUID, mode: str = "linked") -> None:
    f = db.get(Field, field_id)
    if f is None or f.org_id != conn.org_id:
        raise BadRequest("Field not found")
    other = db.scalar(select(DeereField).where(DeereField.org_id == conn.org_id, DeereField.field_id == field_id, DeereField.id != r.id))
    if other is not None:
        raise BadRequest(f"“{f.name}” is already linked to the John Deere field “{other.name}” — unlink it first")
    r.link, r.field_id, r.linked_sig = mode, field_id, r.boundary_sig
    r.suggestion_id, r.suggestion_score, r.error = None, None, None
    for op in db.scalars(select(DeereOperation).where(DeereOperation.deere_field_id == r.id, DeereOperation.status.in_(["new", "skipped"]))):
        op.status, op.field_id = "ready", field_id


def unlink(db: Session, r: DeereField) -> None:
    r.link, r.field_id, r.linked_sig = "none", None, ""
    for op in db.scalars(select(DeereOperation).where(DeereOperation.deere_field_id == r.id, DeereOperation.status.in_(["ready", "pending", "failed"]))):
        op.status, op.field_id = "new", None


def _farm_for(db: Session, org_id: uuid.UUID, name: str, cache: dict) -> uuid.UUID | None:
    key = name.strip().lower()
    if not key:
        return None
    if key not in cache:
        farm = db.scalar(select(Farm).where(Farm.org_id == org_id, Farm.name.ilike(name.strip())))
        if farm is None:
            farm = Farm(org_id=org_id, name=name.strip()[:200], description="From John Deere Operations Center")
            db.add(farm)
            db.flush()
        cache[key] = farm.id
    return cache[key]


def import_fields(db: Session, conn: FleetConnection, rows: list[DeereField], farm_id: uuid.UUID | None, user=None) -> list[Field]:
    """Create an AgroSyntra field from each John Deere field (its active boundary) and keep them linked."""
    s = settings_of(conn)
    parsed = []
    for r in rows:
        if r.link != "none" and r.field_id:
            continue
        if not r.boundary:
            raise BadRequest(f"“{r.name}” has no boundary in John Deere — draw it there or link it to an existing field")
        try:
            mp, ha = geo.validate_field_geometry(r.boundary)
        except geo.GeometryError as e:
            raise BadRequest(f"“{r.name}”: {e}") from e
        parsed.append((r, mp, ha))
    if not parsed:
        return []
    billing.check_field_limits(db, conn.org_id, sum(p[2] for p in parsed), len(parsed), user=user)
    cache: dict = {}
    made = []
    now = datetime.now(UTC)
    for r, mp, ha in parsed:
        farm = farm_id or (_farm_for(db, conn.org_id, r.farm_name, cache) if s["farms_from_deere"] else None)
        f = Field(
            org_id=conn.org_id,
            farm_id=farm,
            name=(r.name or "John Deere field")[:200],
            geom=geo.to_db(mp),
            area_ha=ha,
            geom_updated_at=now,
            notes=f"From John Deere Operations Center{' · ' + r.client_name if r.client_name else ''}{' · ' + r.farm_name if r.farm_name else ''}",
        )
        db.add(f)
        db.flush()
        link(db, conn, r, f.id, mode="imported")
        made.append(f)
    return made


def apply_boundary(db: Session, conn: FleetConnection, r: DeereField) -> None:
    """Replace the linked field's boundary with the one in John Deere."""
    f = db.get(Field, r.field_id) if r.field_id else None
    if f is None or f.org_id != conn.org_id or not r.boundary:
        raise BadRequest("Nothing to update")
    mp, ha = geo.validate_field_geometry(r.boundary)
    if ha > f.area_ha:
        billing.check_field_limits(db, conn.org_id, ha - f.area_ha, 0)
    f.geom, f.area_ha, f.geom_updated_at = geo.to_db(mp), ha, datetime.now(UTC)
    r.linked_sig, r.error = r.boundary_sig, None


# ------------------------------------------------------------------ operations
def _seasons(conn: FleetConnection, full: bool) -> list[str]:
    y = datetime.now(UTC).year
    n = max(1, min(10, int(settings_of(conn)["history_seasons"]))) if full else 2
    return [str(y - i) for i in range(n)]


def sync_field_operations(db: Session, client: DeereClient, conn: FleetConnection, r: DeereField, run: dict, full: bool = False) -> None:
    if r.link not in ("linked", "imported") or not r.field_id:
        return
    have = {o.deere_id: o for o in db.scalars(select(DeereOperation).where(DeereOperation.deere_field_id == r.id))}
    for season in _seasons(conn, full or not have):
        for op in client.field_operations(r.deere_org_id, r.deere_id, season):
            oid = str(op.get("id") or "")
            if not oid:
                continue
            rec = have.get(oid) or db.scalar(select(DeereOperation).where(DeereOperation.connection_id == conn.id, DeereOperation.deere_id == oid))
            changed = rec is None or rec.modified_at != str(op.get("modifiedTime") or "")
            if rec is None:
                rec = DeereOperation(org_id=conn.org_id, connection_id=conn.id, deere_id=oid[:80], status="ready")
                db.add(rec)
                have[oid] = rec
                run["operations_new"] += 1
            rec.deere_field_id, rec.field_id = r.id, rec.field_id or r.field_id
            if rec.status == "new":
                rec.status = "ready"
            rec.type = _kind(str(op.get("fieldOperationType") or ""))
            rec.crop = str(op.get("cropName") or (op.get("crop") or {}).get("name") or "")[:120]
            rec.season = str(op.get("cropSeason") or season)[:10]
            rec.start_at, rec.end_at = parse_ts(op.get("startDate")), parse_ts(op.get("endDate"))
            rec.products = [str(p.get("name")) for p in _embedded(op, "products") if p.get("name")][:30]
            rec.varieties = [str(p.get("name")) for p in _embedded(op, "varieties") if p.get("name")][:30]
            rec.machines = [str(m.get("name") or m.get("vin")) for m in _embedded(op, "fieldOperationMachines") if m.get("name") or m.get("vin")][:20]
            if changed:
                rec.modified_at = str(op.get("modifiedTime") or "")[:40]
                summary, area, names = summarise(client.measurements(oid))
                rec.summary, rec.area_ha = summary, area
                for n in names:
                    if n not in rec.products and n not in rec.varieties:
                        rec.products = [*rec.products, n][:30]
    db.flush()


def _season_ops(db: Session, conn: FleetConnection) -> list[DeereOperation]:
    return list(db.scalars(select(DeereOperation).where(DeereOperation.connection_id == conn.id, DeereOperation.status.in_(["ready", "pending"]), DeereOperation.field_id.is_not(None))))


def import_operation(db: Session, client: DeereClient | None, conn: FleetConnection, rec: DeereOperation) -> str:
    """Turn one John Deere operation into a done AgroSyntra operation (+ yield map for a harvest). Idempotent."""
    s = settings_of(conn)
    f = db.get(Field, rec.field_id) if rec.field_id else None
    if f is None or f.org_id != conn.org_id:
        rec.status, rec.error = "new", "Link the John Deere field to one of your fields first"
        return rec.status
    if rec.operation_id is None:  # imported earlier by the machine-data import of the same connection?
        old = db.scalar(select(ExternalImport).where(ExternalImport.connection_id == conn.id, ExternalImport.external_id == rec.deere_id))
        if old is not None and old.status == "imported":
            rec.operation_id, rec.yield_map_id, rec.status, rec.error = old.operation_id, old.yield_map_id, "imported", None
            return rec.status
    when = (rec.end_at or rec.start_at or datetime.now(UTC)).date()
    crop = rec.crop.replace("_", " ").title() if rec.crop else ""
    if rec.type == "harvest" and s["yield_maps"] and rec.yield_map_id is None and client is not None:
        rec.attempts += 1
        try:
            data = client.operation_shapefile(rec.deere_id)
            if data is None:
                if rec.attempts < MAX_ATTEMPTS:
                    rec.status, rec.error = "pending", "John Deere is preparing the harvest data"
                    return rec.status
                rec.error = "John Deere never finished preparing the harvest data — imported without a yield map"
            else:
                pts = ym.read_points(f"{rec.deere_id}.zip", data)
                d = ym.describe(pts, geo.from_db(f.geom))
                if d.get("yield_column"):
                    y, res = yield_store.save(
                        db,
                        conn.org_id,
                        f,
                        pts,
                        filename=f"john-deere-{rec.deere_id}.zip",
                        yield_column=d["yield_column"],
                        unit=d["unit"],
                        crop=crop,
                        speed_column=d.get("speed_column"),
                        harvested_on=when,
                        name=f"{crop or 'Harvest'} · John Deere {when.isoformat()}",
                    )
                    rec.yield_map_id = y.id
                    rec.area_ha = rec.area_ha or res["stats"].get("area_ha")
                else:
                    rec.error = "No yield values in the harvest data — imported without a yield map"
        except (DeereAuthError, DeereAccessError):
            raise
        except (DeereError, ValueError, AppError) as e:
            rec.error = f"Yield map not made: {str(e)[:200]}"
    if rec.operation_id is None:
        summary = "; ".join(f"{k}: {v}" for k, v in rec.summary.items())
        prods = [*rec.products, *rec.varieties]
        kind = {"harvest": "harvest", "seeding": "planting", "tillage": "tillage", "other": "other"}.get(rec.type) or (
            "fertilizing" if any(FERT.search(p) for p in prods) or FERT.search(summary) else "spraying"
        )
        notes = ". ".join(
            x for x in ("From John Deere Operations Center", crop, ("Products: " + ", ".join(prods)) if prods else "", ("Machines: " + ", ".join(rec.machines)) if rec.machines else "", summary) if x
        )
        opn = Operation(
            org_id=conn.org_id,
            field_id=f.id,
            kind=kind,
            status="done",
            completed_date=when,
            planned_date=rec.start_at.date() if rec.start_at else when,
            area_ha=rec.area_ha,
            notes=notes[:4000],
            inputs=[{"product": p, "rate": None, "unit": ""} for p in rec.products[:10]],
        )
        db.add(opn)
        db.flush()
        rec.operation_id = opn.id
    rec.status = "imported"
    if rec.error and not rec.error.startswith(("Yield map", "No yield", "John Deere never")):
        rec.error = None
    return rec.status


def import_operations(db: Session, client: DeereClient | None, conn: FleetConnection, run: dict) -> None:
    for rec in _season_ops(db, conn):
        try:
            st = import_operation(db, client, conn, rec)
            run["operations_imported" if st == "imported" else "operations_pending"] += 1
        except (DeereAuthError, DeereAccessError):
            raise
        except Exception as e:  # noqa: BLE001 - one operation never stops the others
            db.rollback()
            rec = db.get(DeereOperation, rec.id)
            if rec is not None:
                rec.status, rec.error = "failed", str(e)[:400]
                run["operations_failed"] += 1
        db.commit()


# ------------------------------------------------------------------ the whole sync
def _run_counts() -> dict:
    return {
        "organizations": 0,
        "fields": 0,
        "fields_new": 0,
        "fields_linked": 0,
        "fields_imported": 0,
        "boundaries_updated": 0,
        "operations_new": 0,
        "operations_imported": 0,
        "operations_pending": 0,
        "operations_failed": 0,
        "warnings": [],
    }


def busy(conn: FleetConnection) -> bool:
    st = state_of(conn)
    if st.get("state") != "running":
        return False
    started = st.get("started_at")
    return bool(started and datetime.now(UTC) - datetime.fromisoformat(started) < STALE)


def sync_connection(db: Session, conn: FleetConnection, reason: str = "manual", full: bool = False) -> dict:
    """Everything, in order: token → organisations → fields of selected organisations → operations of linked fields → import."""
    key = str(conn.id)
    with _mx:
        if key in _running:
            return {"skipped": "already running"}
        _running.add(key)
    t0 = time.monotonic()
    run = _run_counts()
    started = datetime.now(UTC)
    ok, err = True, None
    try:
        _set_state(db, conn, state="running", step="organizations", started_at=started.isoformat(), reason=reason)
        client = DeereClient(db, conn)
        orgs = sync_organizations(db, client, conn)
        run["organizations"] = sum(1 for o in orgs if o.access == "granted")
        chosen = [o for o in orgs if o.selected and o.access == "granted"]
        if not chosen:
            run["warnings"].append("No John Deere organisation is shared and selected — choose one in Organisations")
        _set_state(db, conn, step="fields")
        for o in chosen:
            try:
                sync_fields(db, client, conn, o, run)
                o.error = None
            except DeereAccessError as e:
                db.rollback()
                o = db.get(DeereOrganization, o.id)
                o.access, o.error = "needs_access", str(e)[:300]
                o.connections_url = o.connections_url or connections_url(client.cfg)
                run["warnings"].append(f"{o.name}: access was withdrawn in John Deere")
            db.commit()
        run["fields"] = db.query(DeereField).filter(DeereField.connection_id == conn.id, DeereField.archived.is_(False)).count()
        if settings_of(conn)["import_operations"]:
            _set_state(db, conn, step="operations")
            ids = {o.deere_id for o in chosen}
            for r in db.scalars(select(DeereField).where(DeereField.connection_id == conn.id, DeereField.link.in_(["linked", "imported"]), DeereField.archived.is_(False))).all():
                if r.deere_org_id not in ids:
                    continue
                try:
                    sync_field_operations(db, client, conn, r, run, full=full)
                except DeereAccessError as e:
                    run["warnings"].append(f"{r.name}: {e}")
                db.commit()
            _set_state(db, conn, step="importing")
            import_operations(db, client, conn, run)
        conn.status, conn.last_error = "active", None
    except DeereAuthError as e:
        db.rollback()
        ok, err = False, str(e)
        conn = db.get(FleetConnection, conn.id)
        conn.status, conn.last_error = "needs_auth", err
    except (DeereError, deere_app.DeereNotConfigured) as e:
        db.rollback()
        ok, err = False, str(e)
        conn = db.get(FleetConnection, conn.id)
        conn.status, conn.last_error = "error", err
    except Exception:  # noqa: BLE001 - recorded on the connection, never crashes the scheduler
        db.rollback()
        log.exception("John Deere sync failed for %s", conn.id)
        ok, err = False, "Unexpected problem during the sync — it will be retried"
        conn = db.get(FleetConnection, conn.id)
        conn.status, conn.last_error = "error", err
    finally:
        with _mx:
            _running.discard(key)
    finished = datetime.now(UTC)
    conn.last_sync_at = finished
    st = state_of(conn)
    runs = [{"at": started.isoformat(), "reason": reason, "ok": ok, "error": err, "ms": int(1000 * (time.monotonic() - t0)), **{k: v for k, v in run.items() if v}}, *(st.get("runs") or [])][:20]
    _set_state(db, conn, state="idle", step=None, finished_at=finished.isoformat(), runs=runs, last=run)
    return {"ok": ok, "error": err, **run}


def sync_due(db: Session) -> dict:
    """Scheduler: every connected account whose automatic sync is due (default every 6 h)."""
    n = 0
    now = datetime.now(UTC)
    if not deere_app.configured(db):
        return {"synced": 0}
    for conn in db.scalars(select(FleetConnection).where(FleetConnection.provider == "john_deere", FleetConnection.status.in_(["active", "error"]))).all():
        if not managed(conn) or busy(conn):
            continue
        nxt = next_sync_at(conn)
        if nxt is None or nxt > now:
            continue
        try:
            sync_connection(db, conn, reason="automatic")
            n += 1
        except Exception:  # noqa: BLE001
            db.rollback()
            log.exception("scheduled John Deere sync failed for %s", conn.id)
    return {"synced": n}

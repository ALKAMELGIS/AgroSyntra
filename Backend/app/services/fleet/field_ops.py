"""Import field operations from a machine-data platform (John Deere Operations Center).

harvest      → a yield map (same cleaning/gridding as an uploaded yield file) + a done "harvest" operation
application  → a done "spraying"/"fertilizing" operation; seeding → "planting"; tillage → "tillage"

The field is found from the operation's own data points (the field holding most of them), not from names, so it
works even when fields are named differently in both systems. Each provider operation is imported once
(external_imports, unique per connection); exports still being prepared by the provider are retried later.
"""

from __future__ import annotations

import logging
import re
import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import BadRequest
from app.models import ExternalImport, Field, FleetConnection, Operation
from app.services import geo, yield_store
from app.services import yield_maps as ym
from app.services.fleet.base import AuthRequired, ConnectorError
from app.services.fleet.secrets import seal, unseal
from app.services.fleet.service import connector_for, field_at, field_index

log = logging.getLogger("agrosyntra.fleet")
FIRST_LOOKBACK = timedelta(days=60)
OVERLAP = timedelta(days=3)  # re-list a few days back: operations can appear after they ended
EVERY = timedelta(hours=6)
MAX_ATTEMPTS = 24
FERT = re.compile(r"fert|urea|nitro|\buan\b|npk|ammon|\bdap\b|\bmap\b|potash|sulphate|sulfate|kcl", re.I)


def _kind(t: str) -> str:
    t = t.lower()
    return "harvest" if "harvest" in t else "seeding" if "seed" in t or "plant" in t else "application" if "appl" in t else "tillage" if "till" in t else "other"


def _measures(ms: list[dict]) -> tuple[dict, float | None]:
    """Readable summary of the provider's measurement results + the worked area in ha."""
    out: dict = {}
    area = None
    for m in ms:
        name = str(m.get("@type") or m.get("measurementName") or "Result")
        for k, v in m.items():
            if isinstance(v, dict) and isinstance(v.get("value"), (int, float)):
                unit = str(v.get("unitId") or "")
                out[f"{name}.{k}"] = f"{v['value']:g} {unit}".strip()
                if k == "area" and area is None:
                    area = float(v["value"]) * (0.4046856 if unit.lower() in ("ac", "acre", "acres") else 1.0)
        for p in m.get("productTotals") or m.get("varietyTotals") or []:
            if isinstance(p, dict) and p.get("name"):
                out.setdefault("products", []).append(str(p["name"]))
    return out, area


def _match_field(db: Session, org_id: uuid.UUID, pts: ym.Points) -> tuple[uuid.UUID | None, float]:
    idx = field_index(db, org_id)
    n = pts.lon.size
    if not n or not idx:
        return None, 0.0
    take = np.linspace(0, n - 1, min(n, 1500)).astype(int)
    hits = Counter(fid for fid in (field_at(idx, float(pts.lon[i]), float(pts.lat[i]))[0] for i in take) if fid)
    if not hits:
        return None, 0.0
    fid, k = hits.most_common(1)[0]
    return fid, k / take.size


def import_connection(db: Session, conn: FleetConnection, now: datetime | None = None, force: bool = False) -> dict:
    now = now or datetime.now(UTC)
    c = connector_for(conn)
    out = {"listed": 0, "imported": 0, "pending": 0, "skipped": 0, "failed": 0}
    if not c.can_import_field_ops:
        return out
    cur = dict(conn.cursor or {})
    if not force and cur.get("__field_ops_at") and now - datetime.fromisoformat(cur["__field_ops_at"]) < EVERY:
        return out
    since = datetime.fromisoformat(cur["__field_ops_since"]) if cur.get("__field_ops_since") else now - FIRST_LOOKBACK
    try:
        ops = c.list_field_operations(since, now)
    except AuthRequired as e:
        conn.status, conn.last_error = "needs_auth", str(e)
        db.commit()
        raise
    out["listed"] = len(ops)
    names = dict(db.execute(select(Field.id, Field.name).where(Field.org_id == conn.org_id)).all())
    for op in ops:
        rec = db.scalar(select(ExternalImport).where(ExternalImport.connection_id == conn.id, ExternalImport.external_id == op["id"]))
        if rec is None:
            rec = ExternalImport(
                org_id=conn.org_id,
                connection_id=conn.id,
                external_id=op["id"][:120],
                kind=_kind(op["type"]),
                started_at=op["start"],
                info={"crop": op["crop"], "provider_field": op["provider_field"], "type": op["type"]},
            )
            db.add(rec)
            db.flush()
        if rec.status in ("imported", "skipped") or (rec.status == "failed" and rec.attempts >= MAX_ATTEMPTS):
            continue
        rec.attempts += 1
        try:
            data = c.field_operation_file(op["id"])
            if data is None:
                rec.status, rec.error = ("failed", "The provider never finished preparing the data") if rec.attempts >= MAX_ATTEMPTS else ("pending", None)
                out["pending" if rec.status == "pending" else "failed"] += 1
                continue
            pts = ym.read_points(f"{op['id']}.zip", data)
            fid, share = _match_field(db, conn.org_id, pts)
            if fid is None or share < 0.3:
                rec.status, rec.error = "skipped", "None of your fields contains this operation — draw the field, then import again"
                out["skipped"] += 1
                continue
            f = db.get(Field, fid)
            info, area = _measures(c.field_operation_measurements(op["id"]))
            when = (op["end"] or op["start"] or now).date()
            crop = op["crop"].replace("_", " ").title() if op["crop"] else ""
            rec.field_id = fid
            rec.info = {**rec.info, **info, "field_share_pct": round(100 * share, 1), "points": int(pts.lon.size), **({"area_ha": round(area, 2)} if area else {})}
            src = f"Imported from John Deere Operations Center ({op['provider_field']})"
            summary = "; ".join(f"{k.split('.', 1)[-1]}: {v}" for k, v in info.items() if k != "products")
            prods = info.get("products") or []
            if rec.kind == "harvest":
                d = ym.describe(pts, geo.from_db(f.geom))
                if not d.get("yield_column"):
                    raise ValueError("No yield column in the harvest data")
                y, res = yield_store.save(
                    db,
                    conn.org_id,
                    f,
                    pts,
                    filename=f"john-deere-{op['id']}.zip",
                    yield_column=d["yield_column"],
                    unit=d["unit"],
                    crop=crop,
                    speed_column=d.get("speed_column"),
                    harvested_on=when,
                    name=f"{crop or 'Harvest'} · John Deere {when.isoformat()}",
                )
                rec.yield_map_id = y.id
                kind = "harvest"
                area = area or res["stats"].get("area_ha")
            else:
                kind = {"seeding": "planting", "tillage": "tillage", "other": "other"}.get(rec.kind) or ("fertilizing" if any(FERT.search(p) for p in prods) or FERT.search(summary) else "spraying")
            opn = Operation(
                org_id=conn.org_id,
                field_id=fid,
                kind=kind,
                status="done",
                completed_date=when,
                area_ha=round(area, 2) if area else None,
                notes=f"{src}. {crop + '. ' if crop else ''}{'Products: ' + ', '.join(prods) + '. ' if prods else ''}{summary}".strip(),
            )
            db.add(opn)
            db.flush()
            rec.operation_id, rec.status, rec.error = opn.id, "imported", None
            out["imported"] += 1
            log.info("imported %s %s → %s", rec.kind, op["id"], names.get(fid))
        except AuthRequired:
            raise
        except (ConnectorError, ValueError, BadRequest) as e:
            rec.status, rec.error = "failed", str(e)[:500]
            out["failed"] += 1
    cur["__field_ops_at"] = now.isoformat()
    cur["__field_ops_since"] = (now - OVERLAP).isoformat()
    conn.cursor = cur
    if c.secrets != unseal(conn.secret_enc):
        conn.secret_enc = seal(c.secrets)
    db.commit()
    return out


def import_all(db: Session) -> dict:
    n = 0
    for conn in db.scalars(select(FleetConnection).where(FleetConnection.provider == "john_deere", FleetConnection.status.in_(["active", "error"]))):
        if (conn.config or {}).get("managed"):
            continue  # accounts connected in Integrations import operations through the field mapping (services/deere/sync.py)
        try:
            n += import_connection(db, conn)["imported"]
        except Exception:  # noqa: BLE001 - one connection never stops the others
            db.rollback()
            log.exception("field-operation import failed for %s", conn.id)
    return {"imported": n}

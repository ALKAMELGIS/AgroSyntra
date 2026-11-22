"""Spray record: every application of the season with product, rate, area, the weather when it was applied, and the
dates when people may go back in and when the crop may be harvested — what buyers and inspectors ask for."""

from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import select

from app.models import Field, FieldSeason, Operation, Organization, User


def collect(ctx, field_id) -> dict:
    from app.services.fleet.alerts import org_timezone

    db = ctx.db
    f = db.get(Field, field_id)
    now = datetime.now(org_timezone(db, ctx.org.id))
    today = now.date()
    fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == ctx.org.id).order_by(FieldSeason.created_at.desc())).first()
    start = fs.sowing_date - timedelta(days=60) if fs and fs.sowing_date else today - timedelta(days=365)
    rows = []
    for op in db.scalars(
        select(Operation)
        .where(Operation.field_id == f.id, Operation.kind.in_(("spraying", "fertilizing")), Operation.status == "done", Operation.completed_date >= start)
        .order_by(Operation.completed_date.desc())
    ):
        who = db.get(User, op.assignee_id) if op.assignee_id else None
        for it in op.inputs or [{}]:
            phi = it.get("phi_days")
            rei = it.get("reentry_h")
            w = it.get("weather") or {}
            rows.append(
                {
                    "date": op.completed_date.isoformat(),
                    "kind": op.kind,
                    "product": it.get("product") or "",
                    "target": it.get("target") or "",
                    "rate": it.get("rate"),
                    "unit": it.get("unit") or "",
                    "area_ha": op.area_ha or f.area_ha,
                    "operator": (who.full_name or who.email) if who else "",
                    "wind_kmh": w.get("wind_kmh"),
                    "temp_c": w.get("temp_c"),
                    "humidity_pct": w.get("humidity_pct"),
                    "phi_days": phi,
                    "harvest_from": (op.completed_date + timedelta(days=int(phi))).isoformat() if phi is not None else None,
                    "reentry_h": rei,
                    "notes": op.notes,
                }
            )
    open_phi = [r for r in rows if r["harvest_from"] and r["harvest_from"] > today.isoformat()]
    org = db.get(Organization, ctx.org.id)
    return {
        "org": org.name if org else "",
        "field": {"name": f.name, "area_ha": f.area_ha},
        "crop": {"crop": fs.crop} if fs else None,
        "today": today.isoformat(),
        "rows": rows,
        "harvest_from": max((r["harvest_from"] for r in open_phi), default=None),
    }


def wind_ok(kmh) -> bool | None:
    """Spraying is fine in 3–15 km/h (no drift, no inversion); None when the wind was not recorded."""
    if kmh is None:
        return None
    return 3 <= float(kmh) <= 15

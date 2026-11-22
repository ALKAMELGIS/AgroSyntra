"""Farm month — every field of the organisation in one month: vegetation change, water status, alerts and work done,
ranked by how much each field needs the owner, plus the month's weather against the 5-year normal."""

from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta

from sqlalchemy import func, select

from app.models import Alert, Field, FieldSeason, IndexObservation, Operation, Organization
from app.services import geo, irrigation, weather

WATER_SCORE = {"stress": 4, "irrigate_now": 3, "irrigate_soon": 1}


def month_bounds(month: str | None, today: date) -> tuple[date, date]:
    if month:
        y, m = (int(x) for x in month.split("-"))
    else:  # the month that just ended on the 1st, the current month otherwise
        prev = today.replace(day=1) - timedelta(days=1)
        y, m = (prev.year, prev.month) if today.day <= 3 else (today.year, today.month)
    first = date(y, m, 1)
    last = date(y, m, calendar.monthrange(y, m)[1])
    return first, min(last, today)


def _ndvi(db, fid, first: date, last: date) -> tuple[dict | None, dict | None]:
    rows = list(
        db.scalars(
            select(IndexObservation)
            .where(IndexObservation.field_id == fid, IndexObservation.index == "ndvi", IndexObservation.valid_fraction >= 0.5, IndexObservation.mean.is_not(None))
            .where(IndexObservation.acquired_on.between(first - timedelta(days=20), last))
            .order_by(IndexObservation.acquired_on)
        )
    )
    end = next((o for o in reversed(rows) if o.acquired_on >= first), None)
    start = next((o for o in reversed(rows) if o.acquired_on < first), None) or next((o for o in rows if end and o.acquired_on < end.acquired_on), None)
    pack = lambda o: {"date": o.acquired_on.isoformat(), "mean": o.mean} if o else None  # noqa: E731
    e = pack(end)
    if e:
        from app.services.report_maps import _get

        # the field's NDVI picture closest to the month's end, for the map page
        pic = next((o for o in reversed(rows) if o.acquired_on <= end.acquired_on and o.image_key), None)
        e["png"] = _get(pic.image_key) if pic else None
        e["map_id"] = str(pic.id) if pic else None
        e["map_date"] = pic.acquired_on.isoformat() if pic else None
    return pack(start), e


def collect(ctx, month: str | None = None) -> dict:
    from app.services.fleet.alerts import org_timezone

    db, org_id = ctx.db, ctx.org.id
    org = db.get(Organization, org_id)
    today = datetime.now(org_timezone(db, org_id)).date()
    first, last = month_bounds(month, today)
    fields = list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active").order_by(Field.name)))
    rows = []
    for f in fields:
        fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == org_id).order_by(FieldSeason.created_at.desc())).first()
        n0, n1 = _ndvi(db, f.id, first, last)
        sev = dict(
            db.execute(
                select(Alert.severity, func.count())
                .where(Alert.org_id == org_id, Alert.field_id == f.id, Alert.kind.in_(("vegetation_drop", "moisture_drop", "irrigation")))
                .where(Alert.created_at >= datetime.combine(first, datetime.min.time()), Alert.created_at < datetime.combine(last + timedelta(days=1), datetime.min.time()))
                .group_by(Alert.severity)
            ).all()
        )
        ops = db.scalars(select(Operation).where(Operation.field_id == f.id, Operation.org_id == org_id)).all()
        done = [o for o in ops if o.status == "done" and o.completed_date and first <= o.completed_date <= last]
        planned = [o for o in ops if o.status in ("planned", "in_progress") and o.planned_date and today <= o.planned_date <= today + timedelta(days=30)]
        water = None
        if last >= today - timedelta(days=1):  # the soil-water status means "now": only for the current month
            try:
                p = irrigation.plan(db, f, today)
                water = {"status": p["status"], "soil_water_pct": p["soil"]["soil_water_pct"], "next": p.get("next_irrigation")}
            except Exception:  # noqa: BLE001 - the field still has its images and alerts
                water = None
        try:
            applied_mm = sum(irrigation._irrigations(db, f, first).get(d.isoformat(), 0.0) for d in (first + timedelta(days=i) for i in range((last - first).days + 1)))
        except Exception:  # noqa: BLE001
            applied_mm = 0.0
        rows.append(
            {
                "id": str(f.id),
                "name": f.name,
                "area_ha": round(f.area_ha, 1),
                "crop": fs.crop if fs else None,
                "ndvi_start": n0,
                "ndvi_end": n1,
                "alerts": {"critical": sev.get("critical", 0), "warning": sev.get("warning", 0)},
                "ops_done": len(done),
                "ops_planned": len(planned),
                "water": water,
                "applied_m3": round(applied_mm * f.area_ha * 10),
            }
        )

    # the month's weather on the farm (first field) against the same month of the last 5 years
    wx = None
    if fields:
        c = geo.from_db(fields[0].geom).centroid
        try:
            s = weather.season_summary(db, c.y, c.x, first)
            days = [d for d in s["days"] if d["date"] <= last.isoformat()]
            if days:
                wx = {
                    "rain_mm": round(sum(d["precipitation"] or 0 for d in days), 1),
                    "tmax_c": round(sum(d["tmax"] for d in days) / len(days), 1),
                    "tmin_c": round(sum(d["tmin"] for d in days) / len(days), 1),
                    "hot_days": sum(1 for d in days if d["tmax"] >= 40),
                    "days": len(days),
                }
                norm = next((m for m in weather.climate_normals(db, c.y, c.x)["months"] if m["month"] == first.month), None)
                if norm:
                    wx["normal"] = {"rain_mm": norm["rain_mm"], "tmax_c": norm["tmax_c"], "tmin_c": norm["tmin_c"]}
        except Exception:  # noqa: BLE001 - the month without its weather line
            wx = wx or None
    return {"org": org.name if org else "", "today": today.isoformat(), "month": {"first": first.isoformat(), "last": last.isoformat()}, "fields": rows, "weather": wx}

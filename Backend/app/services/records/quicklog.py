"""One-tap farm records: irrigation, spraying, a forage cut and a harvest, each saved as a finished operation with the
numbers the reports need. Spraying keeps the weather of the moment (wind, temperature, humidity) as its record."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import select

from app.models import Field, FieldSeason, Operation
from app.services import geo, weather

KINDS = {"irrigation": "irrigation", "spraying": "spraying", "cut": "harvest", "harvest": "harvest", "fertilizing": "fertilizing"}
UNITS = {
    "irrigation": ("mm", "m3", "h"),
    "spraying": ("l/ha", "kg/ha", "ml/ha", "g/ha"),
    "fertilizing": ("kg/ha", "l/ha", "t/ha"),
    "cut": ("bales", "t", "t DM"),
    "harvest": ("t", "t/ha", "bales"),
}


def _weather_now(db, f: Field) -> dict | None:
    try:
        c = geo.from_db(f.geom).centroid
        cur = (weather.forecast(db, c.y, c.x) or {}).get("current") or {}
        return {
            "time": cur.get("time"),
            "wind_kmh": cur.get("wind_speed_10m"),
            "gust_kmh": cur.get("wind_gusts_10m"),
            "temp_c": cur.get("temperature_2m"),
            "humidity_pct": cur.get("relative_humidity_2m"),
            "rain_mm": cur.get("precipitation"),
        }
    except Exception:  # noqa: BLE001 - the record is kept without the weather
        return None


def log(ctx, f: Field, body: dict) -> Operation:
    kind = body["kind"]
    day = date.fromisoformat(body.get("date") or datetime.now().date().isoformat())
    unit = body.get("unit") or UNITS[kind][0]
    item: dict = {"product": body.get("product") or {"irrigation": "Water", "cut": "Cut", "harvest": "Harvest"}.get(kind, ""), "rate": body.get("amount"), "unit": unit}
    if kind == "spraying":
        if body.get("phi_days") is not None:
            item["phi_days"] = int(body["phi_days"])
        if body.get("reentry_h") is not None:
            item["reentry_h"] = int(body["reentry_h"])
        if body.get("target"):
            item["target"] = body["target"]
        if day == datetime.now().date():
            w = _weather_now(ctx.db, f)
            if w:
                item["weather"] = w
    if kind == "cut":
        item["cut"] = True
    fs = ctx.db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == ctx.org.id).order_by(FieldSeason.created_at.desc())).first()
    op = Operation(
        org_id=ctx.org.id,
        field_id=f.id,
        season_id=fs.season_id if fs else None,
        kind=KINDS[kind],
        status="done",
        planned_date=day,
        completed_date=day,
        area_ha=body.get("area_ha") or f.area_ha,
        inputs=[item],
        notes=body.get("notes") or "",
        assignee_id=ctx.user.id,
    )
    ctx.db.add(op)
    ctx.db.commit()
    return op

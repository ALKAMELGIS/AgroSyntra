"""Field report data — the same numbers the field page shows (index series, zones, soil, weather, operations, advice)."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

import numpy as np
from sqlalchemy import select

from app.models import Field, FieldSeason, IndexObservation, Operation, Organization, SamplingPlan, Season, ZoneMap
from app.services import geo, insights, sampling, storage, weather


def _img(key: str | None) -> bytes | None:
    if not key:
        return None
    try:
        return storage.get(key)
    except Exception:  # noqa: BLE001 - a missing picture never blocks the report
        return None


def collect(ctx, field_id: uuid.UUID, season_id: uuid.UUID | None = None, with_weather: bool = True) -> dict:
    from app.services.fleet.alerts import org_timezone

    db, org_id = ctx.db, ctx.org.id
    f = db.get(Field, field_id)
    org = db.get(Organization, org_id)
    tz = org_timezone(db, org_id)
    season = db.get(Season, season_id) if season_id else None
    if season is not None and season.org_id != org_id:
        season = None
    fq = select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == org_id)
    if season:
        fq = fq.where(FieldSeason.season_id == season.id)
    fs = db.scalars(fq.order_by(FieldSeason.created_at.desc())).first()
    today = datetime.now(tz).date()
    start = season.start_date if season else (fs.sowing_date if fs and fs.sowing_date and fs.sowing_date > today - timedelta(days=365) else today - timedelta(days=365))
    end = min(season.end_date, today) if season else today

    def series(index: str) -> tuple[list[dict], dict[str, str | None]]:
        rows = list(
            db.scalars(
                select(IndexObservation)
                .where(
                    IndexObservation.org_id == org_id,
                    IndexObservation.field_id == f.id,
                    IndexObservation.index == index,
                    IndexObservation.valid_fraction >= 0.5,
                    IndexObservation.acquired_on.between(start, end),
                )
                .order_by(IndexObservation.acquired_on)
            )
        )
        return (
            [{"date": o.acquired_on.isoformat(), "mean": o.mean, "median": o.median, "std": o.std, "p10": o.p10, "p90": o.p90, "valid_fraction": o.valid_fraction} for o in rows],
            {o.acquired_on.isoformat(): o.image_key for o in rows},
        )

    ndvi, ndvi_imgs = series("ndvi")
    ndmi, _ = series("ndmi")
    latest = next((s for s in reversed(ndvi) if s.get("mean") is not None), None)
    latest_img = None
    for s in reversed(ndvi):  # the newest observation that has a picture
        latest_img = _img(ndvi_imgs.get(s["date"]))
        if latest_img:
            latest_img = {"date": s["date"], "png": latest_img}
            break

    zm = db.scalars(select(ZoneMap).where(ZoneMap.org_id == org_id, ZoneMap.field_id == f.id).order_by(ZoneMap.created_at.desc())).first()
    zones = [{"zone_class": z.zone_class, "area_ha": z.area_ha, "mean_value": z.mean_value, "homogeneity_pct": z.homogeneity_pct} for z in sorted(zm.zones, key=lambda z: z.zone_class)] if zm else []

    plan = db.scalars(select(SamplingPlan).where(SamplingPlan.org_id == org_id, SamplingPlan.field_id == f.id).order_by(SamplingPlan.created_at.desc())).first()
    results = [p.results for p in plan.points if p.results] if plan else []
    soil = None
    if results:
        soil = {"samples": len(results), "means": {}}
        for k in ("ph", "om", "p", "k", "n"):
            vals = [r[k] for r in results if isinstance(r.get(k), (int, float))]
            if vals:
                soil["means"][k] = round(float(np.mean(vals)), 1)
    recs = insights.field_insights(ndvi, ndmi, zones, sampling.recommendations(results) if results else [])
    order = {"critical": 0, "warning": 1, "info": 2}
    recs.sort(key=lambda r: order.get(r.get("severity"), 3))

    wx = None
    if with_weather:
        try:
            c = geo.from_db(f.geom).centroid
            wx = weather.season_summary(db, c.y, c.x, start)
            wx = {k: wx.get(k) for k in ("start", "end", "base_temp", "precipitation_mm", "gdd")}
        except Exception:  # noqa: BLE001 - the report is still useful without weather
            wx = None

    oq = select(Operation).where(Operation.org_id == org_id, Operation.field_id == f.id)
    if season:
        oq = oq.where((Operation.season_id == season.id) | Operation.planned_date.between(season.start_date, season.end_date) | Operation.completed_date.between(season.start_date, season.end_date))
    ops = [
        {
            "kind": o.kind,
            "status": o.status,
            "date": (o.completed_date or o.planned_date).isoformat() if (o.completed_date or o.planned_date) else None,
            "area_ha": o.area_ha,
            "inputs": o.inputs or [],
            "cost": o.cost,
            "currency": o.currency,
        }
        for o in db.scalars(oq.order_by(Operation.planned_date.nulls_last(), Operation.completed_date))
    ]

    return {
        "org": org.name if org else "",
        "generated": today.isoformat(),
        "season": season.name if season else None,
        "period": {"start": start.isoformat(), "end": end.isoformat()},
        "field": {"id": str(f.id), "name": f.name, "area_ha": round(f.area_ha, 2)},
        "crop": {"crop": fs.crop, "variety": fs.variety, "sowing_date": fs.sowing_date.isoformat() if fs.sowing_date else None} if fs else None,
        "ndvi": ndvi,
        "ndmi": ndmi,
        "anomalies": insights.ndvi_anomalies(ndvi),
        "trend": insights.growth_trend(ndvi),
        "latest": latest,
        "latest_ndmi": next((s for s in reversed(ndmi) if s.get("mean") is not None), None),
        "latest_image": latest_img,
        "zones": zones,
        "zone_image": _img(zm.image_key) if zm else None,
        "soil": soil,
        "weather": wx,
        "operations": ops,
        "advice": recs,
    }

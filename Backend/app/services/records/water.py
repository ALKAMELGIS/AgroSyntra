"""Irrigation and water use over the season: what the crop needed (ETc − effective rain, FAO-56, Kc from the field's
own NDVI), what was applied (logged irrigations), week by week, and the plan for the next 7 days."""

from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import select

from app.models import Field, FieldSeason, IndexObservation, Operation
from app.services import geo, irrigation, weather


def _kc_by_day(db, f: Field, start: date, end: date, cfg: dict) -> tuple[dict[str, float], str]:
    obs = list(
        db.scalars(
            select(IndexObservation)
            .where(IndexObservation.field_id == f.id, IndexObservation.index == "ndvi", IndexObservation.valid_fraction >= 0.55, IndexObservation.mean.is_not(None))
            .where(IndexObservation.acquired_on.between(start - timedelta(days=30), end))
            .order_by(IndexObservation.acquired_on)
        )
    )
    if cfg["kc_override"]:
        return {}, "manual"
    if len(obs) < 2:
        return {}, "fao"
    pts = [(o.acquired_on, irrigation.kc_from_ndvi(o.mean)) for o in obs]
    out: dict[str, float] = {}
    d = start
    while d <= end:
        prev = max((p for p in pts if p[0] <= d), default=pts[0], key=lambda p: p[0])
        nxt = min((p for p in pts if p[0] >= d), default=pts[-1], key=lambda p: p[0])
        if prev[0] == nxt[0]:
            out[d.isoformat()] = prev[1]
        else:
            w = (d - prev[0]).days / (nxt[0] - prev[0]).days
            out[d.isoformat()] = round(prev[1] + w * (nxt[1] - prev[1]), 3)
        d += timedelta(days=1)
    return out, "ndvi"


def collect(ctx, field_id) -> dict:
    from app.models import Organization
    from app.services.fleet.alerts import org_timezone

    db = ctx.db
    f = db.get(Field, field_id)
    today = datetime.now(org_timezone(db, ctx.org.id)).date()
    fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == ctx.org.id).order_by(FieldSeason.created_at.desc())).first()
    crop = {"crop": fs.crop, "sowing_date": fs.sowing_date.isoformat() if fs.sowing_date else None} if fs else None
    start = date.fromisoformat(crop["sowing_date"]) if crop and crop.get("sowing_date") else today - timedelta(days=90)
    start = max(start, today - timedelta(days=365))
    end = today - timedelta(days=1)
    cfg = irrigation.config_for(f)
    kc_map, kc_src = _kc_by_day(db, f, start, end, cfg)
    kc_default = float(cfg["kc_override"] or round(0.9 * float(cfg["kc_mid"]), 2))
    irr = irrigation._irrigations(db, f, start)  # net mm per day
    c = geo.from_db(f.geom).centroid
    days = []
    try:
        s = weather.season_summary(db, c.y, c.x, start)
        for row in s["days"]:
            d = date.fromisoformat(row["date"])
            if d > end:
                continue
            et0 = weather.et0_hargreaves(row["tmin"], row["tmax"], c.y, d)
            kc = kc_map.get(row["date"], kc_default)
            etc = kc * et0
            rain = row["precipitation"] or 0.0
            days.append(
                {"date": row["date"], "et0": round(et0, 2), "kc": round(kc, 2), "etc": round(etc, 2), "rain": rain, "eff_rain": irrigation._eff_rain(rain), "applied": round(irr.get(row["date"], 0.0), 1)}
            )
    except Exception:  # noqa: BLE001 - archive unreachable
        days = []
    events = [
        {"date": op.completed_date.isoformat(), "inputs": op.inputs, "notes": op.notes}
        for op in db.scalars(
            select(Operation).where(Operation.field_id == f.id, Operation.kind == "irrigation", Operation.status == "done", Operation.completed_date >= start).order_by(Operation.completed_date)
        )
    ]
    harvest_t = 0.0
    for op in db.scalars(select(Operation).where(Operation.field_id == f.id, Operation.kind == "harvest", Operation.status == "done", Operation.completed_date >= start)):
        for it in op.inputs or []:
            try:
                v = float(it.get("rate") or 0)
            except (TypeError, ValueError):
                continue
            u = str(it.get("unit") or "")
            harvest_t += v * (f.area_ha if u == "t/ha" else 1) if u in ("t", "t/ha", "t DM") else 0
    try:
        plan = irrigation.plan(db, f, today)
    except Exception:  # noqa: BLE001
        plan = None
    org = db.get(Organization, ctx.org.id)
    from app.services import report_maps

    try:
        maps = report_maps.collect(db, f)
    except Exception:  # noqa: BLE001
        maps = {"index": {}, "zones": None}
    return {
        "maps": maps,
        "org": getattr(org, "name", ""),
        "field": {"name": f.name, "area_ha": f.area_ha},
        "crop": crop,
        "today": today.isoformat(),
        "start": start.isoformat(),
        "days": days,
        "events": events,
        "efficiency": float(cfg["efficiency"]),
        "kc_source": kc_src,
        "kc_default": kc_default,
        "plan": plan,
        "harvest_t": round(harvest_t, 1) if harvest_t else None,
    }


def summarise(d: dict) -> dict:
    """Totals and weekly rows: need = ETc − effective rain (never below 0 a day), applied = logged net irrigation."""
    need = sum(max(0.0, x["etc"] - x["eff_rain"]) for x in d["days"])
    etc = sum(x["etc"] for x in d["days"])
    rain = sum(x["eff_rain"] for x in d["days"])
    applied = sum(x["applied"] for x in d["days"])
    area = d["field"]["area_ha"]
    gross_m3 = applied / max(d["efficiency"], 0.01) * area * 10
    weeks: dict[str, dict] = {}
    for x in d["days"]:
        y, w, _ = date.fromisoformat(x["date"]).isocalendar()
        k = f"{y}-W{w:02d}"
        r = weeks.setdefault(k, {"week": k, "start": x["date"], "need": 0.0, "applied": 0.0, "etc": 0.0, "rain": 0.0})
        r["need"] += max(0.0, x["etc"] - x["eff_rain"])
        r["applied"] += x["applied"]
        r["etc"] += x["etc"]
        r["rain"] += x["eff_rain"]
    rows = [{k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items()} for r in weeks.values()]
    ratio = applied / need if need > 0 else None
    return {
        "need_mm": round(need, 0),
        "etc_mm": round(etc, 0),
        "eff_rain_mm": round(rain, 0),
        "applied_mm": round(applied, 0),
        "ratio": round(ratio, 2) if ratio is not None else None,
        "gross_m3": round(gross_m3, -1),
        "irrigations": len(d["events"]),
        "kg_per_m3": round(d["harvest_t"] * 1000 / gross_m3, 2) if d.get("harvest_t") and gross_m3 > 0 else None,
        "weeks": rows,
        "days": len(d["days"]),
    }

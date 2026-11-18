"""Irrigation planning — FAO-56 daily soil-water balance driven by ET0 and a satellite crop coefficient.

  ETc = Kc × ET0             Kc from the latest clear NDVI (Kc ≈ 1.44·NDVI − 0.05, clipped 0.20–1.25),
                             or the crop's mid-season FAO-56 Kc when there is no recent clear image
  Dr(t) = Dr(t−1) + ETc − effective rain − net irrigation          (root-zone depletion, 0 … TAW)
  TAW = available water (mm/m, from the soil type) × root depth;  RAW = p × TAW  (irrigate before Dr reaches RAW)

The past runs from the last logged irrigation (the field is assumed refilled then) or 10 days back; the next 7 days
use the forecast. The weekly need refills the root zone now and covers the forecast crop use minus effective rain.
Gross water = net ÷ system efficiency; volume = gross mm × area × 10; pump hours = volume ÷ flow. For centre pivots
with a known depth at 100 % speed, the speed setting for one pass is also given.
"""

from __future__ import annotations

import math
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Field, IndexObservation, Operation
from app.services import geo, weather

# available water capacity, mm of water per m of soil (FAO-56 table 19, mid values)
SOIL_AWC = [("sand", 60), ("loamy sand", 80), ("sandy loam", 110), ("silt loam", 170), ("clay loam", 170), ("silty clay", 180), ("loam", 150), ("silt", 180), ("clay", 180)]
# crop: (Kc mid, root depth m, depletion fraction p)
CROPS = [
    ("date palm", (0.95, 1.2, 0.65)),
    ("palm", (0.95, 1.2, 0.65)),
    ("alfalfa", (0.95, 1.2, 0.55)),
    ("rhodes", (1.0, 0.8, 0.55)),
    ("grass", (1.0, 0.6, 0.5)),
    ("wheat", (1.15, 1.0, 0.55)),
    ("barley", (1.15, 1.0, 0.55)),
    ("maize", (1.2, 1.0, 0.55)),
    ("corn", (1.2, 1.0, 0.55)),
    ("sorghum", (1.0, 1.0, 0.55)),
    ("potato", (1.15, 0.5, 0.35)),
    ("tomato", (1.15, 0.8, 0.4)),
    ("cucumber", (1.0, 0.6, 0.5)),
    ("onion", (1.05, 0.4, 0.3)),
    ("citrus", (0.7, 1.1, 0.5)),
    ("vegetable", (1.05, 0.5, 0.4)),
]
EFFICIENCY = {"drip": 0.90, "pivot": 0.85, "center pivot": 0.85, "sprinkler": 0.75, "flood": 0.60, "furrow": 0.60, "bubbler": 0.85}
DEFAULT_CROP = (1.0, 0.8, 0.5)


def soil_awc(soil: str) -> int:
    s = (soil or "").lower()
    for k, v in sorted(SOIL_AWC, key=lambda kv: -len(kv[0])):  # "sandy loam" before "sand"
        if k in s:
            return v
    return 100


def crop_params(crop: str) -> tuple[float, float, float]:
    c = (crop or "").lower()
    for k, v in sorted(CROPS, key=lambda kv: -len(kv[0])):
        if k in c:
            return v
    return DEFAULT_CROP


def kc_from_ndvi(ndvi: float) -> float:
    return round(min(1.25, max(0.20, 1.44 * ndvi - 0.05)), 2)


def config_for(f: Field) -> dict:
    """Effective configuration: field settings over defaults derived from crop, soil and irrigation type.
    The crop is the one growing today according to the field's crop rotation (also the second crop of a season)."""
    from sqlalchemy.orm import object_session

    from app.services.rotation import current_planting

    db = object_session(f)
    now = current_planting(db, f) if db is not None else None
    crop = now["crop"] if now else (f.crops[0].crop if f.crops else "")
    kc_mid, root, p = crop_params(crop)
    system = (f.irrigation_config or {}).get("system") or (f.irrigation or "").lower() or "drip"
    base = {
        "system": system,
        "efficiency": EFFICIENCY.get(system, 0.8),
        "flow_m3h": None,
        "pivot_mm_at_100": None,
        "root_depth_m": root,
        "depletion_p": p,
        "awc_mm_m": soil_awc(f.soil_type),
        "kc_override": None,
        "crop": crop,
        "kc_mid": kc_mid,
    }
    for k, v in (f.irrigation_config or {}).items():
        if k in base and v not in (None, ""):
            base[k] = v
    return base


def _irrigations(db: Session, f: Field, since: date) -> dict[str, float]:
    """Net mm applied per day from logged irrigation operations (inputs in mm, m³ or hours of pumping)."""
    out: dict[str, float] = {}
    cfg = config_for(f)
    for op in db.scalars(select(Operation).where(Operation.field_id == f.id, Operation.kind == "irrigation", Operation.status == "done", Operation.completed_date >= since)):
        mm = 0.0
        for it in op.inputs or []:
            try:
                rate = float(it.get("rate") or 0)
            except (TypeError, ValueError):
                continue
            unit = str(it.get("unit") or "").lower()
            if unit == "mm":
                mm += rate
            elif unit in ("m3", "m³"):
                mm += rate / (max(f.area_ha, 0.01) * 10)
            elif unit in ("h", "hours") and cfg["flow_m3h"]:
                mm += rate * float(cfg["flow_m3h"]) / (max(f.area_ha, 0.01) * 10)
        if mm > 0:
            k = op.completed_date.isoformat()
            out[k] = out.get(k, 0.0) + mm * float(cfg["efficiency"])
    return out


def _eff_rain(p: float | None) -> float:
    p = p or 0.0
    return 0.0 if p < 2 else round(0.75 * p, 1)  # light showers evaporate; FAO-style 75 % of the rest


def plan(db: Session, f: Field, today: date | None = None) -> dict:
    today = today or date.today()
    cfg = config_for(f)
    taw = float(cfg["awc_mm_m"]) * float(cfg["root_depth_m"])
    raw = float(cfg["depletion_p"]) * taw
    # crop coefficient
    obs = db.scalars(
        select(IndexObservation)
        .where(IndexObservation.field_id == f.id, IndexObservation.index == "ndvi", IndexObservation.valid_fraction >= 0.55, IndexObservation.mean.is_not(None))
        .order_by(IndexObservation.acquired_on.desc())
    ).first()
    if cfg["kc_override"]:
        kc, kc_src = float(cfg["kc_override"]), "manual"
    elif obs is not None and (today - obs.acquired_on).days <= 30:
        kc, kc_src = kc_from_ndvi(obs.mean), f"NDVI {obs.mean:.2f} ({obs.acquired_on:%b %d})"
    else:
        kc, kc_src = round(0.9 * float(cfg["kc_mid"]), 2), f"FAO-56 {cfg['crop'] or 'default crop'} (no recent clear image)"
    c = geo.from_db(f.geom).centroid
    fc = weather.forecast(db, c.y, c.x)
    d = fc.get("daily") or {}
    # history: from the last irrigation (refilled) or 10 days back
    # always 14 days of history (the chart shows the last 7); before the first logged irrigation the root zone is
    # assumed half-way to the irrigation point, and every logged irrigation refills it by its net depth
    start = today - timedelta(days=14)
    irr = _irrigations(db, f, start)
    n_logged = sum(1 for k in irr if k < today.isoformat())
    assumed = (
        f"half of the readily available water used 14 days ago; {n_logged} irrigation{'s' if n_logged != 1 else ''} logged since"
        if n_logged
        else "half of the readily available water used 14 days ago (no irrigation logged — log them for accuracy)"
    )
    past: list[dict] = []
    if start < today:
        try:
            hist = weather.season_summary(db, c.y, c.x, start)
            for row in hist["days"]:
                day = date.fromisoformat(row["date"])
                if day >= today:
                    continue
                et0 = weather.et0_hargreaves(row["tmin"], row["tmax"], c.y, day)
                past.append({"date": row["date"], "et0": round(et0, 2), "rain": row["precipitation"] or 0.0})
        except Exception:  # noqa: BLE001 - archive unreachable: use the forecast's mean ET0 for the gap
            pass
    if not past and start < today:
        mean_et0 = (sum(x for x in (d.get("et0_fao_evapotranspiration") or []) if x) / max(1, len([x for x in (d.get("et0_fao_evapotranspiration") or []) if x]))) or 6.0
        past = [{"date": (start + timedelta(days=i)).isoformat(), "et0": round(mean_et0, 2), "rain": 0.0, "estimated": True} for i in range((today - start).days)]
    dr = 0.5 * raw
    series = []
    for row in past:
        etc = round(kc * row["et0"], 2)
        er = _eff_rain(row["rain"])
        ni = irr.get(row["date"], 0.0)
        dr = min(taw, max(0.0, dr + etc - er - ni))
        series.append(
            {
                "date": row["date"],
                "et0": row["et0"],
                "etc": etc,
                "rain": row["rain"],
                "eff_rain": er,
                "irrigation": round(ni, 1),
                "depletion": round(dr, 1),
                "soil_water_pct": round(100 * (1 - dr / taw), 0),
                "forecast": False,
                "estimated": bool(row.get("estimated")),
            }
        )
    dr_now = max(0.0, dr - irr.get(today.isoformat(), 0.0))  # irrigation already logged today
    # forecast week
    fut = []
    cum_need = 0.0
    proj = dr_now
    next_day = None
    for i, day in enumerate(d.get("time") or []):
        if day < today.isoformat():
            continue
        et0 = (d.get("et0_fao_evapotranspiration") or [None] * 99)[i]
        if et0 is None:
            et0 = weather.et0_hargreaves(d["temperature_2m_min"][i], d["temperature_2m_max"][i], c.y, date.fromisoformat(day))
        rain = (d.get("precipitation_sum") or [0] * 99)[i] or 0.0
        etc = round(kc * float(et0), 2)
        er = _eff_rain(rain)
        cum_need += etc - er
        ni = irr.get(day, 0.0)  # shown on today's bar; already in dr_now
        proj = min(taw, max(0.0, proj + etc - er))
        if next_day is None and proj >= raw:
            next_day = day
        fut.append(
            {
                "date": day,
                "et0": round(float(et0), 2),
                "etc": etc,
                "rain": rain,
                "eff_rain": er,
                "irrigation": round(ni, 1),
                "depletion": round(proj, 1),
                "soil_water_pct": round(100 * (1 - proj / taw), 0),
                "forecast": True,
            }
        )
        if len(fut) == 7:
            break
    eff = float(cfg["efficiency"])
    net = max(0.0, dr_now + cum_need)
    gross = net / eff if eff else net
    m3 = gross * f.area_ha * 10
    flow = float(cfg["flow_m3h"]) if cfg["flow_m3h"] else None
    status = "ok"
    if dr_now >= 0.85 * taw:
        status = "stress"
    elif dr_now >= raw:
        status = "irrigate_now"
    elif next_day and (date.fromisoformat(next_day) - today).days <= 2:
        status = "irrigate_soon"
    sched: dict = {}
    days_n = max(1, len(fut))
    sys_ = str(cfg["system"]).lower()
    if "pivot" in sys_:
        per_pass = min(raw, 12.0)  # light, frequent passes on sandy soils
        passes = max(1, math.ceil(net / per_pass)) if net > 0 else 0
        depth = net / passes if passes else 0
        sched = {"type": "pivot", "passes": passes, "net_mm_per_pass": round(depth, 1), "gross_mm_per_pass": round(depth / eff, 1) if eff else None}
        if cfg["pivot_mm_at_100"] and passes:
            sched["speed_pct"] = round(min(100.0, 100.0 * float(cfg["pivot_mm_at_100"]) / (depth / eff)), 0)
        if flow and passes:
            sched["hours_per_pass"] = round(depth / eff * f.area_ha * 10 / flow, 1)
    else:
        daily_gross = gross / days_n
        sched = {"type": "daily", "gross_mm_per_day": round(daily_gross, 1), "m3_per_day": round(daily_gross * f.area_ha * 10, 0)}
        if flow:
            sched["hours_per_day"] = round(daily_gross * f.area_ha * 10 / flow, 2)
    return {
        "field_id": str(f.id),
        "today": today.isoformat(),
        "config": cfg,
        "kc": kc,
        "kc_source": kc_src,
        "soil": {"taw_mm": round(taw, 1), "raw_mm": round(raw, 1), "depletion_mm": round(dr_now, 1), "soil_water_pct": round(100 * (1 - dr_now / taw), 0) if taw else None, "start_assumption": assumed},
        "status": status,
        "next_irrigation": next_day if status in ("ok", "irrigate_soon") else today.isoformat(),
        "week": {
            "etc_mm": round(sum(x["etc"] for x in fut), 1),
            "eff_rain_mm": round(sum(x["eff_rain"] for x in fut), 1),
            "refill_mm": round(dr_now, 1),
            "net_mm": round(net, 1),
            "gross_mm": round(gross, 1),
            "volume_m3": round(m3, 0),
            "pump_hours": round(m3 / flow, 1) if flow else None,
            "days": days_n,
        },
        "schedule": sched,
        "history": series,
        "forecast": fut,
    }

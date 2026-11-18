"""Weather report data: hourly weather at the field from Open-Meteo, folded into days, with the farm figures the report
needs (degree days, water balance, wet-leaf hours) and what is known about the field's crop and soil.

Past days come from the Open-Meteo archive (ERA5 reanalysis, final about five days later); the last days and the days
ahead (up to 16) come from the forecast API. Days are kept in the field's local time.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from statistics import mean

from sqlalchemy import select

from app.core.config import get_settings
from app.core.errors import BadRequest, UpstreamError
from app.models import Field, FieldSeason, Organization, SamplePoint, SamplingPlan
from app.services import crops, geo, irrigation, weather
from app.services.weather_report.catalog import ELEMENTS, MAX_DAYS

CORE = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "precipitation", "wind_speed_10m", "wind_gusts_10m", "shortwave_radiation", "et0_fao_evapotranspiration", "vapour_pressure_deficit"]
# the soil levels differ between the two sources; both are the layer nearest the surface
EXTRA = {
    "archive": {"sunshine_duration": "sunshine", "soil_temperature_0_to_7cm": "soil_t", "soil_moisture_0_to_7cm": "soil_m"},
    "forecast": {"sunshine_duration": "sunshine", "soil_temperature_6cm": "soil_t", "soil_moisture_3_to_9cm": "soil_m"},
}
ARCHIVE_LAG = 6  # days before the archive's data is final
AHEAD = 15  # forecast days after today
DAY_KEYS = ["tmax", "tmin", "tmean", "rh_max", "rh_min", "rh_mean", "dew_mean", "rain", "wind_max", "gust_max", "radiation", "et0", "vpd_max", "sunshine", "soil_t", "soil_m", "wet_hours", "frost_hours"]
COOL_SEASON = {"wheat", "barley", "faba bean", "berseem", "potato", "onion", "alfalfa"}  # base 5 °C, others 10 °C


def _r(v, d=1):
    return None if v is None else round(v, d)


def fold_days(h: dict, names: dict[str, str]) -> list[dict]:
    """Hourly values (Open-Meteo shape, local times) to one row per day."""
    times = h.get("time") or []
    col = {k: h.get(k) or [None] * len(times) for k in CORE}
    extra = {short: h.get(k) or [None] * len(times) for k, short in names.items()}
    by: dict[str, list[int]] = {}
    for i, t in enumerate(times):
        by.setdefault(t[:10], []).append(i)
    days = []
    for d, idx in by.items():

        def vals(arr, idx=idx):
            return [arr[i] for i in idx if arr[i] is not None]

        t, rh, dew, p = vals(col["temperature_2m"]), vals(col["relative_humidity_2m"]), vals(col["dew_point_2m"]), vals(col["precipitation"])
        ws, wg, sw, et, vpd = vals(col["wind_speed_10m"]), vals(col["wind_gusts_10m"]), vals(col["shortwave_radiation"]), vals(col["et0_fao_evapotranspiration"]), vals(col["vapour_pressure_deficit"])
        sun, st, sm = (vals(extra[k]) if k in extra else [] for k in ("sunshine", "soil_t", "soil_m"))
        if len(t) < 18:  # a day without most of its hours (the first or last of a request) says little
            continue
        days.append(
            {
                "date": d,
                "tmax": _r(max(t)),
                "tmin": _r(min(t)),
                "tmean": _r(mean(t)),
                "rh_max": _r(max(rh), 0) if rh else None,
                "rh_min": _r(min(rh), 0) if rh else None,
                "rh_mean": _r(mean(rh), 0) if rh else None,
                "dew_mean": _r(mean(dew)) if dew else None,
                "rain": _r(sum(p)) if p else None,
                "wind_max": _r(max(ws)) if ws else None,
                "gust_max": _r(max(wg)) if wg else None,
                "radiation": _r(sum(sw) * 3600 / 1e6) if sw else None,  # W/m² each hour -> MJ/m² per day
                "et0": _r(sum(et), 2) if et else None,
                "vpd_max": _r(max(vpd), 2) if vpd else None,
                "sunshine": _r(sum(sun) / 3600) if sun else None,
                "soil_t": _r(mean(st)) if st else None,
                "soil_m": _r(mean(sm), 3) if sm else None,
                "wet_hours": sum(1 for x in rh if x >= 90) if rh else None,
                "frost_hours": sum(1 for x in t if x <= 0),
            }
        )
    return days


def _fetch(source: str, lat: float, lon: float, start: date, end: date) -> list[dict]:
    s = get_settings()
    url = f"{s.open_meteo_archive_url}/archive" if source == "archive" else f"{s.open_meteo_url}/forecast"
    names = EXTRA[source]
    params = {"latitude": lat, "longitude": lon, "timezone": "auto", "start_date": start.isoformat(), "end_date": end.isoformat(), "wind_speed_unit": "kmh"}
    try:
        h = weather._get(url, {**params, "hourly": ",".join(CORE + list(names))}, "Open-Meteo").get("hourly") or {}
    except UpstreamError as e:  # a variable this source or place doesn't have: the core set still makes the report
        if " 400" not in str(e):
            raise
        names = {}
        h = weather._get(url, {**params, "hourly": ",".join(CORE)}, "Open-Meteo").get("hourly") or {}
    return fold_days(h, names)


def daily(db, lat: float, lon: float, start: date, end: date, today: date | None = None) -> list[dict]:
    """One row per day from ``start`` to ``end``; days after the archive's last final day come from the forecast and
    are marked ``forecast`` when they are after today."""
    today = today or datetime.now(UTC).date()
    lat, lon = round(lat, 3), round(lon, 3)
    last_final = today - timedelta(days=ARCHIVE_LAG)
    rows: list[dict] = []
    # the archive, a year per request (each kept a month: these days don't change any more)
    a = start
    while a <= min(end, last_final):
        b = min(date(a.year, 12, 31), end, last_final)
        key = f"wr:a:{lat}:{lon}:{a}:{b}"
        rows += weather._cached(db, key, timedelta(days=30), lambda a=a, b=b: {"days": _fetch("archive", lat, lon, a, b)})["days"]
        a = b + timedelta(days=1)
    # the last days and the forecast, kept an hour
    f0 = max(start, last_final + timedelta(days=1))
    f1 = min(end, today + timedelta(days=AHEAD))
    if f0 <= f1:
        key = f"wr:f:{lat}:{lon}:{f0}:{f1}"
        rows += weather._cached(db, key, timedelta(hours=1), lambda: {"days": _fetch("forecast", lat, lon, f0, f1)})["days"]
    seen, out = set(), []
    for r in rows:
        if r["date"] not in seen and start.isoformat() <= r["date"] <= end.isoformat():
            seen.add(r["date"])
            out.append({**r, "forecast": r["date"] > today.isoformat()})
    out.sort(key=lambda r: r["date"])
    return out


def derive(days: list[dict], base: float, kc: float) -> None:
    """Adds the running degree days and water balance, and the crop's water use per day, in place."""
    gdd = bal = 0.0
    for d in days:
        if d["tmax"] is not None and d["tmin"] is not None:
            gdd += max(0.0, (d["tmax"] + d["tmin"]) / 2 - base)
        etc = kc * (d["et0"] or 0)
        d["etc"] = round(etc, 2)
        d["eff_rain"] = irrigation._eff_rain(d["rain"])
        bal += d["eff_rain"] - etc
        d["gdd"], d["balance"] = round(gdd, 1), round(bal, 1)


def stats(days: list[dict], key: str) -> dict | None:
    pts = [(d[key], d["date"]) for d in days if d.get(key) is not None]
    if not pts:
        return None
    lo, hi = min(pts), max(pts)
    return {"min": lo[0], "min_date": lo[1], "max": hi[0], "max_date": hi[1], "mean": round(mean(v for v, _ in pts), 2), "sum": round(sum(v for v, _ in pts), 1), "n": len(pts)}


def events(days: list[dict]) -> dict:
    """Counts of the days that matter for farm work."""

    def n(cond):
        return sum(1 for d in days if cond(d))

    def g(d, k, default=0):
        return d.get(k) if d.get(k) is not None else default

    return {
        "days": len(days),
        "forecast_days": n(lambda d: d["forecast"]),
        "hot40": n(lambda d: g(d, "tmax", -99) >= 40),
        "hot35": n(lambda d: g(d, "tmax", -99) >= 35),
        "frost": n(lambda d: g(d, "tmin", 99) <= 0),
        "rain_days": n(lambda d: g(d, "rain") >= 1),
        "heavy_rain": n(lambda d: g(d, "rain") >= 20),
        "windy": n(lambda d: g(d, "gust_max") >= 50),
        # wind under 15 km/h at its strongest, no rain, not hot: the whole day suits spraying
        "spray_ok": n(lambda d: g(d, "wind_max", 99) < 15 and g(d, "rain") < 0.2 and g(d, "tmax", 99) <= 30),
        # long wet leaves in mild weather: the classic condition for fungal leaf diseases (rule of thumb)
        "disease": n(lambda d: g(d, "wet_hours") >= 10 and 15 <= g(d, "tmean", -99) <= 30),
        "high_vpd": n(lambda d: g(d, "vpd_max") >= 2.5),
    }


def monthly(days: list[dict]) -> list[dict]:
    by: dict[str, list[dict]] = {}
    for d in days:
        by.setdefault(d["date"][:7], []).append(d)
    out, gdd_before = [], 0.0
    for m, ds in by.items():

        def avg(k, ds=ds):
            v = [d[k] for d in ds if d.get(k) is not None]
            return round(mean(v), 1) if v else None

        def tot(k, ds=ds):
            v = [d[k] for d in ds if d.get(k) is not None]
            return round(sum(v), 1) if v else None

        gdd_end = ds[-1].get("gdd") or 0.0
        out.append({"month": m, "days": len(ds), "tmax": avg("tmax"), "tmin": avg("tmin"), "rain": tot("rain"), "et0": tot("et0"), "rh": avg("rh_mean"), "gdd": round(gdd_end - gdd_before, 1)})
        gdd_before = gdd_end
    return out


def collect(ctx, field_id: uuid.UUID, start: date, end: date, elements: list[str], today: date | None = None) -> dict:
    db, org_id = ctx.db, ctx.org.id
    if end < start:
        raise BadRequest("The period ends before it starts")
    today = today or datetime.now(UTC).date()
    if end > today + timedelta(days=AHEAD):
        raise BadRequest(f"The forecast reaches {AHEAD} days ahead; pick an end on or before {(today + timedelta(days=AHEAD)).isoformat()}")
    if (end - start).days + 1 > MAX_DAYS:
        raise BadRequest("A report covers up to five years; pick a shorter period")
    if start < date(1950, 1, 1):
        raise BadRequest("Weather history starts in 1950")
    f = db.get(Field, field_id)
    org = db.get(Organization, org_id)
    c = geo.from_db(f.geom).centroid
    lat, lon = c.y, c.x
    fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == org_id).order_by(FieldSeason.created_at.desc())).first()
    crop_text = fs.crop if fs and fs.crop else ""
    crop_key = crops.find(crop_text) if crop_text else None
    facts = crops.table()["crops"].get(crop_key) if crop_key else None
    kc_mid, root_m, p_frac = irrigation.crop_params(crop_text)
    base = 5.0 if crop_key in COOL_SEASON else 10.0
    kc = kc_mid if crop_text else 1.0

    days = daily(db, lat, lon, start, end, today)
    derive(days, base, kc)

    # what the lab says about the soil (latest sampling plan)
    plan = db.scalars(select(SamplingPlan).where(SamplingPlan.org_id == org_id, SamplingPlan.field_id == f.id).order_by(SamplingPlan.created_at.desc())).first()
    lab: dict[str, float] = {}
    if plan:
        res = [p.results for p in db.scalars(select(SamplePoint).where(SamplePoint.plan_id == plan.id)) if p.results]
        for k in ("ec", "ece", "ph", "om"):
            v = [r[k] for r in res if isinstance(r.get(k), (int, float)) and not isinstance(r.get(k), bool)]
            if v:
                lab[k] = round(mean(v), 2)

    from app.services.advisor_agent import region_of

    region = region_of(lat, lon)
    return {
        "org": org.name if org else "",
        "generated": today.isoformat(),
        "start": start.isoformat(),
        "end": end.isoformat(),
        "field": {"id": str(f.id), "name": f.name, "area_ha": round(f.area_ha or 0, 2), "lat": round(lat, 4), "lon": round(lon, 4), "soil_type": f.soil_type or ""},
        "crop": {"text": crop_text, "key": crop_key, "facts": facts, "variety": fs.variety if fs else None, "sowing_date": fs.sowing_date.isoformat() if fs and fs.sowing_date else None},
        "region": region,
        "base_temp": base,
        "kc": kc,
        "root_m": root_m,
        "p_frac": p_frac,
        "awc": irrigation.soil_awc(f.soil_type or ""),
        "lab": lab,
        "elements": [e for e in elements if e in ELEMENTS],
        "days": days,
        "events": events(days),
        "stats": {k: stats(days, k) for k in [*DAY_KEYS, "gdd", "balance", "etc", "eff_rain"]},
        "months": monthly(days),
    }

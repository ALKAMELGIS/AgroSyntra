"""Weather for fields.

Forecast / current conditions: OpenWeatherMap (current weather + 5-day/3-hour forecast, available on every OWM key)
or Open-Meteo. Both are normalized to one shape so web and mobile clients don't care which provider is active.
Season history (rain, GDD): Open-Meteo archive — OWM history requires a separate paid subscription.
Responses are cached in PostgreSQL.
"""

import math
from collections import OrderedDict
from datetime import UTC, date, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import BadRequest, UpstreamError
from app.models import WeatherCache

FORECAST_TTL = timedelta(minutes=30)


def _cached(db: Session, key: str, ttl: timedelta, fetch) -> dict:
    now = datetime.now(UTC)
    row = db.scalars(select(WeatherCache).where(WeatherCache.key == key)).first()
    if row and row.expires_at > now:
        row.hits += 1
        db.commit()
        return row.payload
    payload = fetch()
    if row:
        row.payload, row.expires_at = payload, now + ttl
    else:
        db.add(WeatherCache(key=key, payload=payload, expires_at=now + ttl))
    db.commit()
    return payload


def _get(url: str, params: dict, provider: str) -> dict:
    try:
        r = httpx.get(url, params=params, timeout=20)
    except httpx.HTTPError as e:
        raise UpstreamError(f"{provider} unavailable: {e}") from e
    if r.status_code == 401:
        raise UpstreamError(f"{provider} rejected the API key (401). Check OPENWEATHER_API_KEY.")
    if r.status_code == 429:
        raise UpstreamError(f"{provider} rate limit reached; try again later")
    if r.status_code >= 400:
        raise UpstreamError(f"{provider} error {r.status_code}: {r.text[:200]}")
    return r.json()


# ------------------------------------------------------------------ agronomic helpers


def extraterrestrial_radiation(lat: float, day: date) -> float:
    """Ra in MJ m-2 day-1 (FAO-56 eq. 21)."""
    j = day.timetuple().tm_yday
    phi = math.radians(lat)
    dr = 1 + 0.033 * math.cos(2 * math.pi * j / 365)
    delta = 0.409 * math.sin(2 * math.pi * j / 365 - 1.39)
    ws = math.acos(max(-1.0, min(1.0, -math.tan(phi) * math.tan(delta))))
    return 24 * 60 / math.pi * 0.0820 * dr * (ws * math.sin(phi) * math.sin(delta) + math.cos(phi) * math.cos(delta) * math.sin(ws))


def et0_hargreaves(tmin: float, tmax: float, lat: float, day: date) -> float:
    """Reference evapotranspiration, mm/day (Hargreaves–Samani, FAO-56 eq. 52)."""
    ra_mm = 0.408 * extraterrestrial_radiation(lat, day)
    return round(max(0.0, 0.0023 * ra_mm * ((tmax + tmin) / 2 + 17.8) * math.sqrt(max(tmax - tmin, 0.0))), 2)


# ------------------------------------------------------------------ OpenWeatherMap


def normalize_openweathermap(current: dict, forecast: dict, lat: float) -> dict:
    """Map OWM /weather + /forecast (units=metric) to the AgroSyntra weather shape."""
    tz = timedelta(seconds=int(forecast.get("city", {}).get("timezone") or current.get("timezone") or 0))
    hourly = {"time": [], "temperature_2m": [], "precipitation_probability": [], "precipitation": [], "wind_speed_10m": [], "relative_humidity_2m": [], "cloud_cover": [], "wind_direction_10m": []}
    days: OrderedDict[str, dict] = OrderedDict()
    for s in forecast.get("list", []):
        local = datetime.fromtimestamp(s["dt"], UTC) + tz
        rain = float((s.get("rain") or {}).get("3h", 0)) + float((s.get("snow") or {}).get("3h", 0))
        wind = round(float(s["wind"]["speed"]) * 3.6, 1)
        pop = round(float(s.get("pop", 0)) * 100)
        hourly["time"].append(local.strftime("%Y-%m-%dT%H:%M"))
        hourly["temperature_2m"].append(s["main"]["temp"])
        hourly["precipitation_probability"].append(pop)
        hourly["precipitation"].append(round(rain, 2))
        hourly["wind_speed_10m"].append(wind)
        hourly["relative_humidity_2m"].append(s["main"].get("humidity"))
        hourly["cloud_cover"].append((s.get("clouds") or {}).get("all"))
        hourly["wind_direction_10m"].append(s["wind"].get("deg"))
        d = days.setdefault(local.date().isoformat(), {"tmax": -99.0, "tmin": 99.0, "rain": 0.0, "pop": 0, "wind": 0.0, "slots": 0})
        d["tmax"] = max(d["tmax"], s["main"].get("temp_max", s["main"]["temp"]))
        d["tmin"] = min(d["tmin"], s["main"].get("temp_min", s["main"]["temp"]))
        d["rain"] += rain
        d["pop"] = max(d["pop"], pop)
        d["wind"] = max(d["wind"], wind)
        d["slots"] += 1
    daily = {
        "time": [],
        "temperature_2m_max": [],
        "temperature_2m_min": [],
        "precipitation_sum": [],
        "precipitation_probability_max": [],
        "wind_speed_10m_max": [],
        "et0_fao_evapotranspiration": [],
        "hours_covered": [],
    }
    for day, d in days.items():
        daily["time"].append(day)
        daily["temperature_2m_max"].append(round(d["tmax"], 1))
        daily["temperature_2m_min"].append(round(d["tmin"], 1))
        daily["precipitation_sum"].append(round(d["rain"], 1))
        daily["precipitation_probability_max"].append(d["pop"])
        daily["wind_speed_10m_max"].append(round(d["wind"], 1))
        daily["et0_fao_evapotranspiration"].append(et0_hargreaves(d["tmin"], d["tmax"], lat, date.fromisoformat(day)))
        daily["hours_covered"].append(d["slots"] * 3)
    cur = None
    if current:
        cur = {
            "time": (datetime.fromtimestamp(current["dt"], UTC) + tz).strftime("%Y-%m-%dT%H:%M"),
            "temperature_2m": current["main"]["temp"],
            "relative_humidity_2m": current["main"]["humidity"],
            "precipitation": float((current.get("rain") or {}).get("1h", 0)),
            "wind_speed_10m": round(float(current["wind"]["speed"]) * 3.6, 1),
            "wind_direction_10m": current["wind"].get("deg"),
            "cloud_cover": (current.get("clouds") or {}).get("all"),
            "weather_code": current["weather"][0]["id"] if current.get("weather") else None,
            "description": current["weather"][0]["description"] if current.get("weather") else "",
        }
    return {
        "provider": "openweathermap",
        "step_hours": 3,
        "current": cur,
        "current_units": {"temperature_2m": "°C", "relative_humidity_2m": "%", "precipitation": "mm", "wind_speed_10m": "km/h", "cloud_cover": "%"},
        "hourly": hourly,
        "daily": daily,
        "daily_units": {"temperature_2m_max": "°C", "precipitation_sum": "mm", "wind_speed_10m_max": "km/h", "et0_fao_evapotranspiration": "mm"},
    }


def _openweathermap(lat: float, lon: float) -> dict:
    s = get_settings()
    params = {"lat": lat, "lon": lon, "appid": s.openweather_api_key, "units": "metric"}
    current = _get(f"{s.openweather_url}/weather", params, "OpenWeatherMap")
    forecast = _get(f"{s.openweather_url}/forecast", params, "OpenWeatherMap")
    return normalize_openweathermap(current, forecast, lat)


# ------------------------------------------------------------------ Open-Meteo


# Everything the field page shows comes from one Open-Meteo call (hourly steps, 16 days — the most it gives, the field's own time zone).
FORECAST_DAYS = 16
OM_CURRENT = (
    "temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,weather_code,is_day,cloud_cover,"
    "pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index,visibility"
)
OM_HOURLY = (
    "temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,weather_code,"
    "cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index,et0_fao_evapotranspiration,"
    "vapour_pressure_deficit,soil_temperature_0cm,soil_temperature_6cm,soil_moisture_0_to_1cm,soil_moisture_3_to_9cm,is_day"
)
OM_DAILY = (
    "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,precipitation_hours,"
    "precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,"
    "et0_fao_evapotranspiration,relative_humidity_2m_mean,shortwave_radiation_sum,sunshine_duration,uv_index_max"
)


def _open_meteo(lat: float, lon: float) -> dict:
    s = get_settings()
    data = _get(
        f"{s.open_meteo_url}/forecast",
        {"latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": FORECAST_DAYS, "current": OM_CURRENT, "hourly": OM_HOURLY, "daily": OM_DAILY},
        "Open-Meteo",
    )
    keep = ("current", "current_units", "hourly", "hourly_units", "daily", "daily_units", "timezone", "utc_offset_seconds", "elevation")
    return {"provider": "open-meteo", "step_hours": 1, **{k: data.get(k) for k in keep}}


def forecast(db: Session, lat: float, lon: float) -> dict:
    s = get_settings()
    provider = s.active_weather_provider
    if provider == "openweathermap" and not s.openweather_api_key:
        raise BadRequest("Weather is not configured: set OPENWEATHER_API_KEY")
    lat, lon = round(lat, 3), round(lon, 3)
    fetch = (lambda: _openweathermap(lat, lon)) if provider == "openweathermap" else (lambda: _open_meteo(lat, lon))
    return _cached(db, f"fc:{provider}:{lat}:{lon}", FORECAST_TTL, fetch)


def spray_windows(fc: dict, horizon_hours: int = 72) -> list[dict]:
    """Periods suitable for spraying: daylight (05:00–20:00 local — night brings inversions and dew), wind < 15 km/h,
    no rain, rain probability < 30%, 8–28 °C."""
    h = fc.get("hourly") or {}
    step = int(fc.get("step_hours") or 1)
    times = h.get("time", [])
    # Open-Meteo's hours start at local midnight: begin at the current hour, not hours already gone
    now = ((fc.get("current") or {}).get("time") or "")[:13]
    start = next((i for i, t in enumerate(times) if t[:13] >= now), 0) if now else 0
    out = []
    for i in range(start, min(len(times), start + max(1, horizon_hours // step))):
        t = times[i]
        hour = int(t[11:13]) if len(t) >= 13 and t[11:13].isdigit() else 12
        ok = (
            5 <= hour < 20
            and (h["wind_speed_10m"][i] if h["wind_speed_10m"][i] is not None else 99) < 15
            and (h["precipitation"][i] or 0) == 0
            and (h["precipitation_probability"][i] or 0) < 30
            and 8 <= (h["temperature_2m"][i] if h["temperature_2m"][i] is not None else -99) <= 28
        )
        out.append({"time": t, "suitable": bool(ok), "hours": step})
    return out


# ------------------------------------------------------------------ season history (Open-Meteo archive)


def season_summary(db: Session, lat: float, lon: float, start: date, base_temp: float = 10.0) -> dict:
    """Accumulated precipitation and growing degree days from `start` to yesterday."""
    lat, lon = round(lat, 3), round(lon, 3)
    end = date.today() - timedelta(days=1)
    if start > end:
        return {"start": start.isoformat(), "end": end.isoformat(), "base_temp": base_temp, "precipitation_mm": 0, "gdd": 0, "days": [], "provider": "open-meteo-archive"}
    s = get_settings()

    def fetch():
        return _get(
            f"{s.open_meteo_archive_url}/archive",
            {
                "latitude": lat,
                "longitude": lon,
                "timezone": "auto",
                "start_date": start.isoformat(),
                "end_date": end.isoformat(),
                "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum",
            },
            "Open-Meteo archive",
        )

    data = _cached(db, f"arch:{lat}:{lon}:{start}:{end}", timedelta(hours=12), fetch)
    d = data.get("daily", {})
    days, gdd, rain = [], 0.0, 0.0
    for i, day in enumerate(d.get("time", [])):
        tmax, tmin, p = d["temperature_2m_max"][i], d["temperature_2m_min"][i], d["precipitation_sum"][i]
        if tmax is None or tmin is None:
            continue
        gdd += max(0.0, (tmax + tmin) / 2 - base_temp)
        rain += p or 0
        days.append({"date": day, "tmax": tmax, "tmin": tmin, "precipitation": p, "gdd_cum": round(gdd, 1), "rain_cum": round(rain, 1)})
    return {"start": start.isoformat(), "end": end.isoformat(), "base_temp": base_temp, "precipitation_mm": round(rain, 1), "gdd": round(gdd, 1), "days": days, "provider": "open-meteo-archive"}


# ------------------------------------------------------------------ climate normals (Open-Meteo archive)


def climate_normals(db: Session, lat: float, lon: float, years: int = 5) -> dict:
    """Month-by-month averages over the last ``years`` full years: max/min temperature, rainfall and reference
    evapotranspiration (Hargreaves), the base for sowing dates and season water plans."""
    lat, lon = round(lat, 2), round(lon, 2)
    end = date(date.today().year - 1, 12, 31)
    start = date(end.year - years + 1, 1, 1)
    s = get_settings()

    def fetch():
        return _get(
            f"{s.open_meteo_archive_url}/archive",
            {
                "latitude": lat,
                "longitude": lon,
                "timezone": "auto",
                "start_date": start.isoformat(),
                "end_date": end.isoformat(),
                "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum",
            },
            "Open-Meteo archive",
        )

    data = _cached(db, f"normals:{lat}:{lon}:{start}:{end}", timedelta(days=30), fetch)
    d = data.get("daily", {})
    acc: dict[int, dict] = {m: {"tmax": [], "tmin": [], "rain": 0.0, "et0": 0.0, "days": 0} for m in range(1, 13)}
    for i, day in enumerate(d.get("time", [])):
        tmax, tmin, p = d["temperature_2m_max"][i], d["temperature_2m_min"][i], d["precipitation_sum"][i]
        if tmax is None or tmin is None:
            continue
        dd = date.fromisoformat(day)
        a = acc[dd.month]
        a["tmax"].append(tmax)
        a["tmin"].append(tmin)
        a["rain"] += p or 0
        a["et0"] += et0_hargreaves(tmin, tmax, lat, dd)
        a["days"] += 1
    months = []
    for m, a in acc.items():
        if not a["days"]:
            continue
        n_years = max(1, round(a["days"] / 30.4))
        months.append(
            {
                "month": m,
                "tmax_c": round(sum(a["tmax"]) / len(a["tmax"]), 1),
                "tmin_c": round(sum(a["tmin"]) / len(a["tmin"]), 1),
                "rain_mm": round(a["rain"] / n_years, 1),
                "et0_mm": round(a["et0"] / n_years, 0),
                "hot_days_over_40c": round(sum(1 for t in a["tmax"] if t >= 40) / n_years, 1),
            }
        )
    return {"years": f"{start.year}-{end.year}", "lat": lat, "lon": lon, "months": months, "provider": "open-meteo-archive (ERA5)"}


def _shift_year(d: date, years: int) -> date:
    try:
        return d.replace(year=d.year - years)
    except ValueError:  # 29 Feb in a year without it
        return d.replace(year=d.year - years, day=28)


def cumulative_normals(db: Session, lat: float, lon: float, start: date, end: date, base_temp: float = 10.0, years: int = 5) -> dict:
    """Rain and growing degree-days accumulated over the same calendar days as ``start``..``end`` in each of the last
    ``years`` full years: per day the average of those years and their range (lowest and highest year). The same ERA5
    archive as :func:`climate_normals`, so one download serves both."""
    lat2, lon2 = round(lat, 2), round(lon, 2)
    last = date(date.today().year - 1, 12, 31)
    first = date(last.year - years + 1, 1, 1)
    s = get_settings()

    def fetch():
        return _get(
            f"{s.open_meteo_archive_url}/archive",
            {"latitude": lat2, "longitude": lon2, "timezone": "auto", "start_date": first.isoformat(), "end_date": last.isoformat(),
             "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum"},
            "Open-Meteo archive",
        )

    data = _cached(db, f"normals:{lat2}:{lon2}:{first}:{last}", timedelta(days=30), fetch)
    d = data.get("daily", {})
    by_day: dict[date, tuple[float, float]] = {}
    for i, day in enumerate(d.get("time", [])):
        tmax, tmin, p = d["temperature_2m_max"][i], d["temperature_2m_min"][i], d["precipitation_sum"][i]
        if tmax is None or tmin is None:
            continue
        by_day[date.fromisoformat(day)] = (p or 0.0, max(0.0, (tmax + tmin) / 2 - base_temp))
    n = (end - start).days + 1
    curves = []  # one per past year that covers the whole window
    for k in range(1, years + 2):
        s0 = _shift_year(start, k)
        vals = [by_day.get(s0 + timedelta(days=j)) for j in range(n)]
        if any(v is None for v in vals):
            continue
        r = g = 0.0
        cur = []
        for v in vals:
            r += v[0]
            g += v[1]
            cur.append((r, g))
        curves.append((s0.year, cur))
        if len(curves) == years:
            break
    out = []
    if curves:
        for j in range(n):
            rs = [c[j][0] for _, c in curves]
            gs = [c[j][1] for _, c in curves]
            out.append({"date": (start + timedelta(days=j)).isoformat(),
                        "rain_mean": round(sum(rs) / len(rs), 1), "rain_lo": round(min(rs), 1), "rain_hi": round(max(rs), 1),
                        "gdd_mean": round(sum(gs) / len(gs), 1), "gdd_lo": round(min(gs), 1), "gdd_hi": round(max(gs), 1)})
    return {"start": start.isoformat(), "end": end.isoformat(), "base_temp": base_temp, "years": sorted(y for y, _ in curves),
            "days": out, "provider": "open-meteo-archive (ERA5)"}


def day_conditions(fc: dict, i: int) -> dict:
    """Day ``i`` of a forecast in plain numbers: temperature, humidity, wind, sun, rain, ET0 (whatever the provider gives)."""
    d = fc.get("daily") or {}

    def at(k):
        v = d.get(k) or []
        return v[i] if i < len(v) else None

    day = (d.get("time") or [None] * (i + 1))[i]
    hum = at("relative_humidity_2m_mean")
    if hum is None and day:  # from the hourly values of that day
        h = fc.get("hourly") or {}
        vals = [v for t, v in zip(h.get("time") or [], h.get("relative_humidity_2m") or [], strict=False) if t and t.startswith(day) and v is not None]
        hum = round(sum(vals) / len(vals)) if vals else None
    rad = at("shortwave_radiation_sum")  # MJ/m2
    sun = at("sunshine_duration")  # seconds
    return {
        "date": day,
        "tmax": at("temperature_2m_max"),
        "tmin": at("temperature_2m_min"),
        "humidity_pct": round(hum) if hum is not None else None,
        "wind_max_kmh": at("wind_speed_10m_max"),
        "rain_mm": at("precipitation_sum"),
        "rain_prob": at("precipitation_probability_max"),
        "sun_kwh_m2": round(rad / 3.6, 1) if rad is not None else None,
        "sunshine_h": round(sun / 3600, 1) if sun is not None else None,
        "uv_max": at("uv_index_max"),
        "et0_mm": at("et0_fao_evapotranspiration"),
    }

"""Open-Meteo hourly answers made up from a formula (a hot Gulf summer, a mild winter, a little rain), so weather
reports can be built and checked without the network."""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta


def hourly(params: dict) -> dict:
    a, b = date.fromisoformat(params["start_date"]), date.fromisoformat(params["end_date"])
    names = params["hourly"].split(",")
    t0 = datetime(a.year, a.month, a.day)
    n = ((b - a).days + 1) * 24
    out: dict[str, list] = {"time": []}
    for k in names:
        out[k] = []
    for i in range(n):
        t = t0 + timedelta(hours=i)
        doy = t.timetuple().tm_yday
        season = -math.cos(2 * math.pi * (doy - 15) / 365)  # -1 mid-January, +1 mid-July
        diurnal = -math.cos(2 * math.pi * (t.hour - 3) / 24)  # coolest ~03:00, warmest ~15:00
        temp = 27 + 9 * season + 7 * diurnal + 2 * math.sin(doy * 0.7)
        rh = max(8.0, min(100.0, 55 - 25 * season - 20 * diurnal + 6 * math.sin(doy * 1.3)))
        rain = 3.0 if (doy % 23 == 0 and 4 <= t.hour < 8 and season < 0) else 0.0
        wind = max(0.0, 12 + 6 * diurnal + 9 * math.sin(doy * 0.37))
        sw = max(0.0, (650 + 250 * season) * math.sin(math.pi * (t.hour - 6) / 13)) if 6 <= t.hour <= 19 else 0.0
        vals = {
            "temperature_2m": round(temp, 1),
            "relative_humidity_2m": round(rh),
            "dew_point_2m": round(temp - (100 - rh) / 5, 1),
            "precipitation": rain,
            "wind_speed_10m": round(wind, 1),
            "wind_gusts_10m": round(wind * 1.6 + (25 if doy % 31 == 0 else 0), 1),
            "shortwave_radiation": round(sw),
            "et0_fao_evapotranspiration": round(sw / 650 * 0.55 * (1 + max(0, temp - 20) / 25), 3),
            "vapour_pressure_deficit": round(max(0.0, 0.6108 * math.exp(17.27 * temp / (temp + 237.3)) * (1 - rh / 100)), 2),
            "sunshine_duration": 3600.0 if sw > 120 else 0.0,
        }
        out["time"].append(t.strftime("%Y-%m-%dT%H:%M"))
        for k in names:
            if k.startswith("soil_temperature"):
                out[k].append(round(temp + 3 * season + 2, 1))
            elif k.startswith("soil_moisture"):
                out[k].append(round(0.12 + 0.05 * (rain > 0) - 0.02 * season, 3))
            else:
                out[k].append(vals.get(k))
    return {"hourly": out}


WMO_CYCLE = (0, 0, 1, 2, 3, 0, 61)  # a clear week with one cloudy day and one light rain


def forecast(params: dict) -> dict:
    """An Open-Meteo /forecast answer for every variable asked: the days asked of hours from local midnight, the days, and now."""
    today = date.today()
    nd = int(params.get("forecast_days", 7))
    t0 = datetime(today.year, today.month, today.day)
    names = params["hourly"].split(",")
    raw = hourly({"start_date": today.isoformat(), "end_date": (today + timedelta(days=nd - 1)).isoformat(), "hourly": ",".join(names)})["hourly"]
    for i, ts in enumerate(raw["time"]):
        t = datetime.fromisoformat(ts)
        day = (t - t0).days
        code = WMO_CYCLE[day % 7]
        cloud = {0: 4, 1: 20, 2: 45, 3: 85, 61: 90}[code]
        extra = {
            "apparent_temperature": round(raw.get("temperature_2m", [25])[i] + 1.5, 1) if "temperature_2m" in raw else 26.0,
            "precipitation_probability": 70 if code == 61 and 4 <= t.hour < 10 else (10 if code == 3 else 0),
            "weather_code": code if 6 <= t.hour < 19 else (0 if code < 3 else code),
            "cloud_cover": cloud,
            "pressure_msl": round(1012 + 3 * math.sin(i / 20), 1),
            "wind_direction_10m": (300 + 7 * i) % 360,
            "uv_index": round(max(0.0, 9 * math.sin(math.pi * (t.hour - 6) / 13)) if 6 <= t.hour <= 19 else 0.0, 1),
            "is_day": 1 if 6 <= t.hour < 18 else 0,
            "visibility": 24000.0,
        }
        for k, v in extra.items():
            if k in raw:
                raw[k][i] = v
        if "precipitation" in raw and code == 61 and 4 <= t.hour < 8:
            raw["precipitation"][i] = 1.2
    now = datetime.now().replace(minute=0, second=0, microsecond=0)
    j = min(len(raw["time"]) - 1, int((now - t0).total_seconds() // 3600))
    current = {"time": raw["time"][j], "interval": 900}
    for k in filter(None, params.get("current", "").split(",")):
        if k in raw:
            current[k] = raw[k][j]
    days = [(today + timedelta(days=d)).isoformat() for d in range(nd)]
    by_day = lambda k: [raw[k][d * 24:(d + 1) * 24] for d in range(nd)]  # noqa: E731
    daily: dict[str, list] = {"time": days}
    for k in filter(None, params.get("daily", "").split(",")):
        if k == "weather_code":
            daily[k] = [WMO_CYCLE[d % 7] for d in range(nd)]
        elif k == "temperature_2m_max":
            daily[k] = [max(v) for v in by_day("temperature_2m")]
        elif k == "temperature_2m_min":
            daily[k] = [min(v) for v in by_day("temperature_2m")]
        elif k in ("sunrise", "sunset"):
            daily[k] = [f"{d}T{'06:21' if k == 'sunrise' else '17:34'}" for d in days]
        elif k == "precipitation_sum":
            daily[k] = [round(sum(v), 1) for v in by_day("precipitation")]
        elif k == "precipitation_hours":
            daily[k] = [float(sum(1 for x in v if x > 0)) for v in by_day("precipitation")]
        elif k == "precipitation_probability_max":
            daily[k] = [max(v) for v in by_day("precipitation_probability")]
        elif k == "wind_speed_10m_max":
            daily[k] = [max(v) for v in by_day("wind_speed_10m")]
        elif k == "wind_gusts_10m_max":
            daily[k] = [max(v) for v in by_day("wind_gusts_10m")]
        elif k == "wind_direction_10m_dominant":
            daily[k] = [raw["wind_direction_10m"][d * 24 + 12] for d in range(nd)]
        elif k == "et0_fao_evapotranspiration":
            daily[k] = [round(sum(v), 2) for v in by_day("et0_fao_evapotranspiration")]
        elif k == "relative_humidity_2m_mean":
            daily[k] = [round(sum(v) / 24) for v in by_day("relative_humidity_2m")]
        elif k == "shortwave_radiation_sum":
            daily[k] = [17.5] * nd
        elif k == "sunshine_duration":
            daily[k] = [36000.0] * nd
        elif k == "uv_index_max":
            daily[k] = [max(v) for v in by_day("uv_index")]
    return {"timezone": "Asia/Dubai", "utc_offset_seconds": 14400, "elevation": 560.0, "current": current, "hourly": raw, "daily": daily,
            "current_units": {}, "hourly_units": {}, "daily_units": {}}

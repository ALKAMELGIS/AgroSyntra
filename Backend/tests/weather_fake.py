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

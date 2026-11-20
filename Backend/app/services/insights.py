"""Decision support. Statistical + rule-based (transparent, explainable) — not a black-box model."""

from datetime import date

import numpy as np


def ndvi_anomalies(series: list[dict], z_threshold: float = 2.0, window: int = 5) -> list[dict]:
    """Flags observations whose drop vs. the trailing window exceeds z_threshold sigmas.
    series: [{date, mean}] ascending by date."""
    out = []
    vals = [s for s in series if s.get("mean") is not None]
    for i in range(window, len(vals)):
        hist = np.array([v["mean"] for v in vals[i - window : i]])
        mu, sd = hist.mean(), max(hist.std(), 0.02)
        z = (vals[i]["mean"] - mu) / sd
        if z <= -z_threshold and not (out and out[-1]["date"] == vals[i]["date"]):  # one finding per date (two tiles, same day)
            out.append({"date": vals[i]["date"], "value": vals[i]["mean"], "expected": round(float(mu), 3), "z": round(float(z), 2)})
    return out


def growth_trend(series: list[dict], last_n: int = 4) -> float | None:
    """NDVI change per 10 days over the last n observations (least squares)."""
    vals = [s for s in series if s.get("mean") is not None][-last_n:]
    if len(vals) < 3:
        return None
    x = np.array([(date.fromisoformat(v["date"]) - date.fromisoformat(vals[0]["date"])).days for v in vals], dtype=float)
    if x[-1] == 0:
        return None
    y = np.array([v["mean"] for v in vals])
    slope = np.polyfit(x, y, 1)[0]
    return round(float(slope * 10), 4)


def field_insights(ndvi: list[dict], ndmi: list[dict], zones: list[dict] | None, soil_recs: list[dict] | None) -> list[dict]:
    recs: list[dict] = []
    for a in ndvi_anomalies(ndvi):
        recs.append(
            {
                "severity": "critical",
                "topic": "vegetation_drop",
                "date": a["date"],
                "params": {"value": round(a["value"], 2), "expected": a["expected"], "date": a["date"]},
                "message": f"Vegetation dropped to NDVI {a['value']:.2f}, from about {a['expected']:.2f} in the weeks before ({(a['value'] - a['expected']) / a['expected']:+.0%}). Walk the field: water stress, pests, disease or lodging.",
            }
        )
    trend = growth_trend(ndvi)
    if trend is not None:
        if trend < -0.03:
            recs.append(
                {"severity": "warning", "topic": "declining_vigor", "params": {"trend": trend}, "message": f"Vegetation is going down ({trend:+.2f} NDVI every 10 days). Normal close to harvest; otherwise check water and nutrition."}
            )
        elif trend > 0.03:
            recs.append({"severity": "info", "topic": "active_growth", "params": {"trend": trend}, "message": f"The crop is growing well ({trend:+.2f} NDVI every 10 days)."})
    latest_ndmi = next((s["mean"] for s in reversed(ndmi) if s.get("mean") is not None), None)
    if latest_ndmi is not None and latest_ndmi < 0.0:
        recs.append({"severity": "warning", "topic": "moisture_stress", "params": {"ndmi": round(latest_ndmi, 2)}, "message": f"Low canopy moisture (NDMI {latest_ndmi:.2f}). Check irrigation / soil moisture."})
    latest = next((s for s in reversed(ndvi) if s.get("mean") is not None), None)
    if latest and latest.get("std") and latest["mean"] > 0.2:
        cv = latest["std"] / latest["mean"]
        if cv > 0.25:
            recs.append(
                {
                    "severity": "info",
                    "topic": "heterogeneity",
                    "params": {"cv": round(cv * 100)},
                    "message": f"Parts of the field grow very differently ({cv:.0%} spread). Variable-rate fertiliser or seed is likely to pay off: build productivity zones.",
                }
            )
    if zones:
        total = sum(z["area_ha"] for z in zones)
        low = sum(z["area_ha"] for z in zones if z["zone_class"] == 1)
        if total and low / total > 0.3:
            recs.append(
                {
                    "severity": "info",
                    "topic": "low_zone_share",
                    "params": {"share": round(low / total * 100)},
                    "message": f"{low / total:.0%} of the field is in the lowest productivity zone — target soil sampling there.",
                }
            )
    recs.extend(soil_recs or [])
    return recs

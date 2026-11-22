"""Weekly field brief — the numbers behind one week of work on one field: crop stage, vegetation against last week and
last year, the irrigation plan, the 7-day forecast with spray windows, and what the images flag."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import select

from app.models import Field, IndexObservation
from app.services import geo, irrigation, weather
from app.services.field_report import data as fdata
from app.services.weekly_brief import stages


def _near(rows: list[IndexObservation], target: date, days: int) -> IndexObservation | None:
    best = None
    for o in rows:
        gap = abs((o.acquired_on - target).days)
        if gap <= days and (best is None or gap < abs((best.acquired_on - target).days)):
            best = o
    return best


def _spray_by_day(fc: dict) -> dict[str, dict]:
    """Per day: how many hours suit spraying, and the first stretch of at least 3 such hours (start, end)."""
    step = int(fc.get("step_hours") or 1)
    out: dict[str, dict] = {}
    run: list[str] = []

    def close():
        if run and len(run) * step >= 3:
            d = out[run[0][:10]]
            if d["start"] is None:
                d["start"], d["end"] = run[0][11:16], f"{(int(run[-1][11:13]) + step) % 24:02d}:00"

    for w in weather.spray_windows(fc, horizon_hours=24 * 8):
        day = w["time"][:10]
        out.setdefault(day, {"hours": 0, "start": None, "end": None})
        if w["suitable"]:
            if run and run[-1][:10] != day:
                close()
                run.clear()
            out[day]["hours"] += w["hours"]
            run.append(w["time"])
        else:
            close()
            run.clear()
    close()
    return out


def collect(ctx, field_id: uuid.UUID) -> dict:
    from app.services.fleet.alerts import org_timezone

    db = ctx.db
    f = db.get(Field, field_id)
    base = fdata.collect(ctx, field_id, None, with_weather=False)
    today = datetime.now(org_timezone(db, ctx.org.id)).date()
    c = geo.from_db(f.geom).centroid

    # vegetation: the latest clear image, the one about a week before it, and the same weeks last year
    rows = list(
        db.scalars(
            select(IndexObservation)
            .where(IndexObservation.field_id == f.id, IndexObservation.index == "ndvi", IndexObservation.valid_fraction >= 0.5, IndexObservation.mean.is_not(None))
            .where(IndexObservation.acquired_on >= today - timedelta(days=400))
            .order_by(IndexObservation.acquired_on)
        )
    )
    latest = rows[-1] if rows else None
    prev = _near([o for o in rows if latest and o.acquired_on <= latest.acquired_on - timedelta(days=4)], latest.acquired_on - timedelta(days=7), 10) if latest else None
    last_year = _near(rows, latest.acquired_on - timedelta(days=365), 12) if latest else None
    ndvi = {
        "latest": {"date": latest.acquired_on.isoformat(), "mean": latest.mean, "p10": latest.p10, "p90": latest.p90} if latest else None,
        "prev": {"date": prev.acquired_on.isoformat(), "mean": prev.mean} if prev else None,
        "last_year": {"date": last_year.acquired_on.isoformat(), "mean": last_year.mean} if last_year else None,
        "age_days": (today - latest.acquired_on).days if latest else None,
    }

    # crop stage from degree-days since sowing
    crop = base["crop"]
    table = stages.for_crop(crop["crop"] if crop else None)
    stage = None
    fc = None
    try:
        fc = weather.forecast(db, c.y, c.x)
    except Exception:  # noqa: BLE001 - the brief still says what the images and the soil model say
        fc = None
    if crop and crop.get("sowing_date"):
        sown = date.fromisoformat(crop["sowing_date"])
        stage = {"sown": sown.isoformat(), "days": (today - sown).days, "table": None}
        if table and sown <= today:
            try:
                s = weather.season_summary(db, c.y, c.x, sown, base_temp=table["base"])
                gdd = float(s["gdd"])
                done, ahead = stages.where(table, gdd)
                # the next stage's date from the forecast's warmth (or the last 14 days' when there is no forecast)
                rate = None
                dd = (fc or {}).get("daily") or {}
                temps = [((a or 0) + (b or 0)) / 2 for a, b in zip(dd.get("temperature_2m_max") or [], dd.get("temperature_2m_min") or [], strict=False)]
                if temps:
                    rate = sum(max(0.0, t - table["base"]) for t in temps) / len(temps)
                elif len(s["days"]) >= 14:
                    rate = (s["days"][-1]["gdd_cum"] - s["days"][-15]["gdd_cum"]) / 14
                eta = None
                if ahead and rate and rate > 0.2:
                    eta = (today + timedelta(days=round((ahead[3] - gdd) / rate))).isoformat()
                stage.update(
                    table={"base": table["base"], "source": table["source"]},
                    gdd=round(gdd),
                    rate=round(rate, 1) if rate else None,
                    done=list(done) if done else None,
                    next=list(ahead) if ahead else None,
                    next_eta=eta,
                )
            except Exception:  # noqa: BLE001 - archive unreachable
                pass

    # water: the soil-water model and its 7-day plan
    try:
        water = irrigation.plan(db, f, today)
    except Exception:  # noqa: BLE001
        water = None

    # the next 7 days
    days = []
    if fc:
        spray = _spray_by_day(fc)
        times = (fc.get("daily") or {}).get("time") or []
        for i, day in enumerate(times):
            if day < today.isoformat():
                continue
            row = weather.day_conditions(fc, i)
            row["spray"] = spray.get(day) or {"hours": 0, "start": None, "end": None}
            if water:
                w = next((x for x in water.get("forecast") or [] if x["date"] == day), None)
                row["soil_water_pct"] = w["soil_water_pct"] if w else None
            days.append(row)
            if len(days) == 7:
                break

    from app.services import report_maps

    try:
        maps = report_maps.collect(db, f)
    except Exception:  # noqa: BLE001 - the brief without its maps page
        maps = {"index": {}, "zones": None}
    return {
        "maps": maps,
        **{k: base[k] for k in ("org", "field", "crop", "advice", "anomalies", "trend", "latest_image")},
        "today": today.isoformat(),
        "week": {"start": today.isoformat(), "end": (today + timedelta(days=6)).isoformat(), "iso": today.isocalendar().week},
        "ndvi": ndvi,
        "ndvi_series": base["ndvi"],
        "stage": stage,
        "water": water,
        "days": days,
        "weather_provider": (fc or {}).get("provider"),
    }

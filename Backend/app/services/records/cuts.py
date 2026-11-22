"""Cut planner for forage (alfalfa, Rhodes grass): when to cut next and whether the hay will dry.

- Past cuts come from the farm's own records (a "cut" logged in one tap: date and bales, tonnes or t DM).
- Regrowth is read two ways: degree-days since the last cut (daily archive temperatures) and the NDVI recovery since
  the cut against the level the crop had before it.
- The next cut: the field's own median regrowth (degree-days, else days) once it has two intervals; before that the
  crop's usual interval from the agronomy notes (alfalfa 25–35 days at early bloom, Rhodes grass 30–40 days in summer).
- The dry window: the first three days in a row with under 0.5 mm of rain forecast and a chance of rain under 40 %.
- Yield per cut from the field's own cuts (t/ha, t DM/ha, or bales/ha when no weight is given)."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from statistics import median

from sqlalchemy import select

from app.models import Field, FieldSeason, IndexObservation, Operation, Organization
from app.services import geo, weather

# base temperature and usual interval (days) by crop; the source is the agronomy notes of the advisor
FORAGE = {
    "alfalfa": {"base": 5.0, "days": (25, 35), "source": "Cut every 25–35 days at early bloom (10 % flowers)"},
    "rhodes grass": {"base": 10.0, "days": (30, 40), "source": "Cut every 30–40 days in summer, slower in winter"},
}
ALIASES = {"lucerne": "alfalfa", "rhodes": "rhodes grass", "rhodesgrass": "rhodes grass", "chloris gayana": "rhodes grass", "medicago sativa": "alfalfa"}
DRY_DAYS, DRY_RAIN_MM, DRY_PROB = 3, 0.5, 40


def forage_kind(crop: str | None) -> str | None:
    c = (crop or "").strip().lower().replace("_", " ")
    c = ALIASES.get(c, c)
    return c if c in FORAGE else next((k for k in FORAGE if k in c), None)


def _per_ha(amount, unit: str, area: float) -> tuple[float | None, str]:
    if amount is None or not area:
        return None, ""
    u = (unit or "").lower()
    if u in ("t dm", "tdm"):
        return round(amount / area, 2), "t DM/ha"
    if u in ("t", "tonnes"):
        return round(amount / area, 2), "t/ha"
    if u in ("t/ha",):
        return round(float(amount), 2), "t/ha"
    if u == "bales":
        return round(amount / area, 1), "bales/ha"
    return None, ""


def _cumulate(days: list[dict], base: float) -> list[dict]:
    """Days with a cumulative degree-day count (computed from tmax / tmin when the source did not give one)."""
    if all("gdd_cum" in d for d in days):
        return days
    out, cum = [], 0.0
    for d in days:
        if d.get("tmax") is None or d.get("tmin") is None:
            continue
        cum += max(0.0, (d["tmax"] + d["tmin"]) / 2 - base)
        out.append({"date": d["date"], "gdd_cum": round(cum, 1)})
    return out


def _gdd_between(days: list[dict], a: date, b: date) -> float | None:
    """Degree-days accumulated after day a up to day b, from the archive's cumulative curve."""
    by = {d["date"]: d["gdd_cum"] for d in days}
    ka, kb = a.isoformat(), b.isoformat()
    if ka not in by or kb not in by:
        return None
    return round(by[kb] - by[ka], 1)


def plan(cuts: list[dict], gdd_days: list[dict], ndvi: list[dict], fc_days: list[dict], kind: str, today: date, base_rate: float | None = None) -> dict:
    """The pure part: intervals, the target, the suggested date, the regrowth and the dry window.
    cuts: [{date, per_ha, unit_ha}] oldest first; gdd_days: archive days with gdd_cum; ndvi: [{date, mean}] oldest first;
    fc_days: forecast days {date, tmax, tmin, rain_mm, rain_prob}."""
    spec = FORAGE[kind]
    for i, c in enumerate(cuts):
        if i:
            a, b = date.fromisoformat(cuts[i - 1]["date"]), date.fromisoformat(c["date"])
            c["interval_days"] = (b - a).days
            c["interval_gdd"] = _gdd_between(gdd_days, a, b)
        # NDVI before the cut: the highest clear value in the 20 days before it
        d = date.fromisoformat(c["date"])
        before = [x["mean"] for x in ndvi if d - timedelta(days=20) <= date.fromisoformat(x["date"]) <= d]
        c["ndvi_before"] = round(max(before), 2) if before else None
    out: dict = {"kind": kind, "base": spec["base"], "usual_days": list(spec["days"]), "usual_source": spec["source"], "cuts": cuts}
    last = date.fromisoformat(cuts[-1]["date"]) if cuts else None
    out["last_cut"] = last.isoformat() if last else None
    if not last:
        out.update(target=None, eta=None, since_days=None, since_gdd=None, regrowth=None, dry=_dry_window(fc_days, today))
        return out
    since_days = (today - last).days
    yesterday = today - timedelta(days=1)
    since_gdd = _gdd_between(gdd_days, last, yesterday) if yesterday > last else 0.0
    out.update(since_days=since_days, since_gdd=since_gdd)

    # the target: the field's own median regrowth once it has two intervals, else the crop's usual interval
    own_gdd = [c["interval_gdd"] for c in cuts if c.get("interval_gdd")]
    own_days = [c["interval_days"] for c in cuts if c.get("interval_days")]
    rate = base_rate
    if rate is None:
        temps = [((d.get("tmax") or 0) + (d.get("tmin") or 0)) / 2 for d in fc_days if d.get("tmax") is not None]
        rate = sum(max(0.0, t - spec["base"]) for t in temps) / len(temps) if temps else None
    if rate is None and len(gdd_days) >= 8:
        rate = (gdd_days[-1]["gdd_cum"] - gdd_days[-8]["gdd_cum"]) / 7
    if len(own_gdd) >= 2 and since_gdd is not None and rate and rate > 0.5:
        target = {"by": "own_gdd", "gdd": round(median(own_gdd)), "days": round(median(own_days)) if own_days else None, "n": len(own_gdd)}
        left = max(0.0, target["gdd"] - since_gdd)
        eta = today + timedelta(days=round(left / rate))
    elif len(own_days) >= 2:
        target = {"by": "own_days", "gdd": None, "days": round(median(own_days)), "n": len(own_days)}
        eta = max(today, last + timedelta(days=target["days"]))
    else:
        lo, hi = spec["days"]
        target = {"by": "usual", "gdd": None, "days": round((lo + hi) / 2), "n": 0}
        eta = max(today, last + timedelta(days=target["days"]))
    out["target"] = target
    out["rate"] = round(rate, 1) if rate else None
    out["eta"] = eta.isoformat()
    out["progress"] = (
        round(min(1.5, since_gdd / target["gdd"]), 2) if target["gdd"] and since_gdd is not None else round(min(1.5, since_days / target["days"]), 2) if target["days"] else None
    )

    # regrowth seen from space: NDVI now against the level before the last cut
    after = [x for x in ndvi if date.fromisoformat(x["date"]) > last]
    pre = cuts[-1].get("ndvi_before")
    if after:
        now = after[-1]
        out["regrowth"] = {
            "date": now["date"],
            "ndvi": round(now["mean"], 2),
            "before_cut": pre,
            "share": round(now["mean"] / pre, 2) if pre else None,
            "low": round(min(x["mean"] for x in after), 2),
            "points": [{"date": x["date"], "mean": round(x["mean"], 3)} for x in after],
        }
    else:
        out["regrowth"] = None
    out["dry"] = _dry_window(fc_days, max(today, eta - timedelta(days=3)))
    # the cut falls after the forecast ends: the drying window is not known yet (not a warning)
    out["beyond_forecast"] = bool(fc_days) and (eta - timedelta(days=3)).isoformat() > fc_days[-1]["date"]
    out["dry_any"] = _dry_window(fc_days, today) if not out["dry"] else out["dry"]
    return out


def _dry_window(fc_days: list[dict], start: date) -> dict | None:
    days = [d for d in fc_days if d.get("date") and d["date"] >= start.isoformat()]
    for i in range(len(days) - DRY_DAYS + 1):
        run = days[i : i + DRY_DAYS]
        if all((d.get("rain_mm") or 0) < DRY_RAIN_MM and (d.get("rain_prob") or 0) < DRY_PROB for d in run):
            return {"start": run[0]["date"], "end": run[-1]["date"], "tmax": max((d.get("tmax") or 0) for d in run), "humidity_pct": run[0].get("humidity_pct")}
    return None


def collect(ctx, field_id) -> dict:
    from app.services.fleet.alerts import org_timezone

    db = ctx.db
    f = db.get(Field, field_id)
    today = datetime.now(org_timezone(db, ctx.org.id)).date()
    fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == ctx.org.id).order_by(FieldSeason.created_at.desc())).first()
    crop = fs.crop if fs else None
    kind = forage_kind(crop)
    since = today - timedelta(days=400)
    cuts = []
    for op in db.scalars(
        select(Operation).where(Operation.field_id == f.id, Operation.kind == "harvest", Operation.status == "done", Operation.completed_date >= since).order_by(Operation.completed_date)
    ):
        it = (op.inputs or [{}])[0]
        if not it.get("cut") and not kind:
            continue
        area = op.area_ha or f.area_ha
        per, unit = _per_ha(it.get("rate"), it.get("unit") or "", area)
        cuts.append({"date": op.completed_date.isoformat(), "amount": it.get("rate"), "unit": it.get("unit") or "", "area_ha": round(area, 1), "per_ha": per, "unit_ha": unit, "notes": op.notes or ""})
    ndvi = [
        {"date": o.acquired_on.isoformat(), "mean": o.mean}
        for o in db.scalars(
            select(IndexObservation)
            .where(IndexObservation.field_id == f.id, IndexObservation.index == "ndvi", IndexObservation.valid_fraction >= 0.6, IndexObservation.mean.is_not(None))
            .where(IndexObservation.acquired_on >= since)
            .order_by(IndexObservation.acquired_on)
        )
    ]
    c = geo.from_db(f.geom).centroid
    spec = FORAGE.get(kind or "alfalfa")
    gdd_days: list[dict] = []
    first = date.fromisoformat(cuts[0]["date"]) if cuts else None
    if first and first < today - timedelta(days=1):
        try:
            gdd_days = _cumulate(weather.season_summary(db, c.y, c.x, first, base_temp=spec["base"])["days"], spec["base"])
        except Exception:  # noqa: BLE001 - the plan falls back to days
            gdd_days = []
    fc_days: list[dict] = []
    provider = None
    try:
        fc = weather.forecast(db, c.y, c.x)
        provider = fc.get("provider")
        for i, day in enumerate((fc.get("daily") or {}).get("time") or []):
            if day >= today.isoformat():
                fc_days.append(weather.day_conditions(fc, i))
    except Exception:  # noqa: BLE001 - no dry window without a forecast
        fc_days = []
    p = plan(cuts, gdd_days, ndvi, fc_days, kind or "alfalfa", today)
    # cuts this year against the same date last year
    y0 = date(today.year, 1, 1)
    p["this_year"] = sum(1 for x in cuts if x["date"] >= y0.isoformat())
    ly = today.replace(year=today.year - 1) if not (today.month == 2 and today.day == 29) else today - timedelta(days=366)
    p["last_year_to_date"] = sum(1 for x in cuts if date(today.year - 1, 1, 1).isoformat() <= x["date"] <= ly.isoformat())
    yields = [x["per_ha"] for x in cuts if x["per_ha"] is not None]
    units = {x["unit_ha"] for x in cuts if x["per_ha"] is not None}
    p["yield"] = {"mean": round(sum(yields) / len(yields), 2), "unit": units.pop(), "n": len(yields), "last": yields[-1]} if yields and len(units) == 1 else None
    org = db.get(Organization, ctx.org.id)
    return {
        "org": org.name if org else "",
        "field": {"name": f.name, "area_ha": round(f.area_ha, 1)},
        "crop": crop,
        "forage": bool(kind),
        "today": today.isoformat(),
        "ndvi": ndvi[-40:],
        "forecast": fc_days[:16],
        "weather_provider": provider,
        **p,
    }

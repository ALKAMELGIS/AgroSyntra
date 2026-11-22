"""Season close data for one field: production against target, earlier seasons and the farm's other fields; what went
in (water, fertiliser, seed, sprays) per hectare and per tonne; costs when they were entered; the zones that held across
seasons; and the season's NDVI curve against last year's. Every source is optional."""

from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import select

from app.models import Field, FieldSeason, IndexObservation, Operation, Organization, Season, YieldMap

INPUT_KINDS = ("planting", "fertilizing", "spraying")
MASS = {"kg/ha": 1.0, "t/ha": 1000.0, "g/ha": 0.001, "l/ha": 1.0, "ml/ha": 0.001}  # per-ha units → kg (or l) per ha


def _harvest_t(ops: list[Operation], area: float) -> float | None:
    t = 0.0
    for op in ops:
        for it in op.inputs or []:
            try:
                v = float(it.get("rate") or 0)
            except (TypeError, ValueError):
                continue
            u = str(it.get("unit") or "")
            t += v * (op.area_ha or area) if u == "t/ha" else v if u in ("t", "t DM") else 0
    return round(t, 2) if t else None


def _season_yield(db, f: Field, fs: FieldSeason | None, start: date, end: date) -> dict | None:
    """t/ha from a yield map of that window, else the yield typed on the crop, else the harvests logged."""
    y = db.scalars(select(YieldMap).where(YieldMap.field_id == f.id, YieldMap.harvested_on.between(start, end + timedelta(days=60))).order_by(YieldMap.harvested_on.desc())).first()
    if y is not None and (y.stats or {}).get("mean_t_ha"):
        st = y.stats
        return {"t_ha": round(st["mean_t_ha"], 2), "total_t": st.get("total_t"), "source": "yield_map", "date": y.harvested_on.isoformat() if y.harvested_on else None, "cv_pct": st.get("cv_pct")}
    if fs is not None and fs.actual_yield_t_ha:
        return {"t_ha": round(fs.actual_yield_t_ha, 2), "total_t": round(fs.actual_yield_t_ha * f.area_ha, 1), "source": "entered", "date": fs.harvest_date.isoformat() if fs.harvest_date else None}
    ops = list(db.scalars(select(Operation).where(Operation.field_id == f.id, Operation.kind == "harvest", Operation.status == "done", Operation.completed_date.between(start, end))))
    t = _harvest_t(ops, f.area_ha)
    if t:
        last = max(op.completed_date for op in ops)
        return {"t_ha": round(t / f.area_ha, 2), "total_t": t, "source": "logged", "date": last.isoformat(), "cuts": len(ops)}
    return None


def _window(fs: FieldSeason | None, season: Season | None, today: date) -> tuple[date, date]:
    start = (fs.sowing_date if fs and fs.sowing_date else None) or (season.start_date if season else None) or today - timedelta(days=365)
    end = (fs.harvest_date if fs and fs.harvest_date else None) or (season.end_date if season and season.end_date < today else None) or today
    return start, max(end, start)


def _ndvi_curve(db, f: Field, start: date, end: date) -> list[dict]:
    return [
        {"date": o.acquired_on.isoformat(), "mean": round(o.mean, 3)}
        for o in db.scalars(
            select(IndexObservation)
            .where(IndexObservation.field_id == f.id, IndexObservation.index == "ndvi", IndexObservation.valid_fraction >= 0.6, IndexObservation.mean.is_not(None))
            .where(IndexObservation.acquired_on.between(start, end))
            .order_by(IndexObservation.acquired_on)
        )
    ]


def inputs_of(ops: list[Operation], area: float) -> list[dict]:
    """Products applied, summed: total and per ha (kg or l), how many passes, and their cost."""
    by: dict[tuple, dict] = {}
    for op in ops:
        a = op.area_ha or area
        items = op.inputs or [{}]
        for it in items:
            name = (it.get("product") or op.kind).strip() or op.kind
            unit = str(it.get("unit") or "")
            try:
                rate = float(it.get("rate")) if it.get("rate") is not None else None
            except (TypeError, ValueError):
                rate = None
            base = "l" if unit.startswith(("l", "ml")) else "kg"
            k = (op.kind, name.lower(), base)
            r = by.setdefault(k, {"kind": op.kind, "product": name, "unit": base, "total": 0.0, "passes": 0, "known": True})
            r["passes"] += 1
            if rate is not None and unit in MASS:
                r["total"] += rate * MASS[unit] * a
            else:
                r["known"] = False
    out = []
    for r in by.values():
        r["total"] = round(r["total"], 1) if r["known"] and r["total"] else None
        r["per_ha"] = round(r["total"] / area, 1) if r["total"] else None
        out.append(r)
    order = {k: i for i, k in enumerate(INPUT_KINDS)}
    return sorted(out, key=lambda r: (order.get(r["kind"], 9), -(r["total"] or 0)))


def collect(ctx, field_id) -> dict:
    from app.services import report_maps
    from app.services.fleet.alerts import org_timezone
    from app.services.records import water

    db = ctx.db
    f = db.get(Field, field_id)
    today = datetime.now(org_timezone(db, ctx.org.id)).date()
    seasons = list(db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.org_id == ctx.org.id).order_by(FieldSeason.created_at.desc())))
    fs = seasons[0] if seasons else None
    season = db.get(Season, fs.season_id) if fs else None
    start, end = _window(fs, season, today)
    crop = fs.crop if fs else None

    production = _season_yield(db, f, fs, start, end)
    # earlier seasons of this field
    history = []
    for old in seasons[1:6]:
        s = db.get(Season, old.season_id)
        a, b = _window(old, s, today)
        y = _season_yield(db, f, old, a, b)
        if y:
            history.append({"season": s.name if s else str(a.year), "crop": old.crop, "t_ha": y["t_ha"], "source": y["source"], "same_crop": (old.crop or "").lower() == (crop or "").lower()})
    # the farm's other fields with the same crop in the same season
    peers = []
    if fs is not None:
        for other in db.scalars(select(FieldSeason).where(FieldSeason.org_id == ctx.org.id, FieldSeason.season_id == fs.season_id, FieldSeason.field_id != f.id)):
            if (other.crop or "").lower() != (crop or "").lower():
                continue
            of = db.get(Field, other.field_id)
            if of is None or of.status != "active":
                continue
            a, b = _window(other, season, today)
            y = _season_yield(db, of, other, a, b)
            if y:
                peers.append({"name": of.name, "t_ha": y["t_ha"]})

    ops = list(db.scalars(select(Operation).where(Operation.field_id == f.id, Operation.status == "done", Operation.completed_date.between(start, end)).order_by(Operation.completed_date)))
    inputs = inputs_of([o for o in ops if o.kind in INPUT_KINDS], f.area_ha)
    costs: dict[str, float] = {}
    currency = None
    for o in ops:
        if o.cost:
            costs[o.kind] = costs.get(o.kind, 0.0) + o.cost
            currency = currency or o.currency
    try:
        wd = water.collect(ctx, f.id)
        ws = water.summarise(wd)
        water_ = {"need_mm": ws["need_mm"], "applied_mm": ws["applied_mm"], "ratio": ws["ratio"], "gross_m3": ws["gross_m3"], "irrigations": ws["irrigations"], "efficiency": wd["efficiency"]}
    except Exception:  # noqa: BLE001 - the season closes without the water figures
        water_ = None

    zm = report_maps.latest_zone_map(db, f)
    zones = None
    if zm:
        n = len(zm.zones)
        try:
            png = report_maps.zone_png(f, zm)
        except Exception:  # noqa: BLE001
            png = None
        zones = {
            "name": zm.name,
            "source": zm.source,
            "n": n,
            "png": png,
            "colors": [report_maps.zone_color(k, n) for k in range(1, n + 1)],
            "rows": sorted(
                ({"zone": int(z.zone_class), "area_ha": z.area_ha, "mean_value": z.mean_value, "homogeneity_pct": z.homogeneity_pct, "stable_pct": z.stable_pct} for z in zm.zones), key=lambda r: r["zone"]
            ),
            "live": False,
            "date": None,
            "before": None,
        }
    curve = _ndvi_curve(db, f, start, end)
    shift = timedelta(days=365)
    last_year = [{"date": (date.fromisoformat(x["date"]) + shift).isoformat(), "mean": x["mean"]} for x in _ndvi_curve(db, f, start - shift, end - shift)]
    org = db.get(Organization, ctx.org.id)
    return {
        "org": org.name if org else "",
        "field": {"id": str(f.id), "name": f.name, "area_ha": round(f.area_ha, 1)},
        "crop": crop,
        "variety": fs.variety if fs else "",
        "season": season.name if season else None,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "closed": end < today,
        "today": today.isoformat(),
        "target_t_ha": fs.expected_yield_t_ha if fs else None,
        "production": production,
        "history": history,
        "peers": peers,
        "inputs": inputs,
        "costs": {k: round(v, 2) for k, v in costs.items()},
        "currency": currency,
        "water": water_,
        "zones": zones,
        "ndvi": curve,
        "ndvi_last_year": last_year,
        "sprays": sum(1 for o in ops if o.kind == "spraying"),
    }

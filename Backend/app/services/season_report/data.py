"""Season report data — one structure feeds the PDF, Word and Excel versions.

Written for owners and farmers: a verdict per field (good / watch / no data) in one sentence, the money first,
then the detail. All numbers come from the same calculations as the app (yield maps, prescriptions, strip trials,
operations, fleet work), so the report never disagrees with the screens.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, select

from app.models import Field, FieldSeason, FleetWorkSession, Operation, Organization, Season, YieldMap
from app.services import storage

OK, WATCH, NODATA = "good", "watch", "nodata"


def collect(ctx, season_id: uuid.UUID | None, prices: dict[str, float]) -> dict:
    from app.api.v1.yields import _applied_rx, yield_report
    from app.services.fleet.alerts import org_timezone
    from app.services.rx_economics import economics

    db, org_id = ctx.db, ctx.org.id
    org = db.get(Organization, org_id)
    season = db.get(Season, season_id) if season_id else None
    if season is not None and season.org_id != org_id:
        season = None
    tz = org_timezone(db, org_id)
    fields = list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active").order_by(Field.name)))
    fs_by_field = {}
    if season:
        fs_by_field = {fs.field_id: fs for fs in db.scalars(select(FieldSeason).where(FieldSeason.org_id == org_id, FieldSeason.season_id == season.id))}
    yq = select(YieldMap).where(YieldMap.org_id == org_id)
    if season:
        yq = yq.where((YieldMap.season_id == season.id) | (YieldMap.harvested_on.between(season.start_date, season.end_date)))
    latest: dict = {}
    for y in db.scalars(yq.order_by(YieldMap.harvested_on.desc().nulls_last(), YieldMap.created_at.desc())):
        latest.setdefault(y.field_id, y)

    out_fields, actions = [], []
    tot = {"area_ha": 0.0, "harvested_ha": 0.0, "production_t": 0.0, "vra_gain": 0.0, "vra_gain_area": 0.0, "currency": "", "inputs_saved": {}, "with_rx": 0, "with_trial": 0}
    for f in fields:
        fs = fs_by_field.get(f.id)
        y = latest.get(f.id)
        tot["area_ha"] += f.area_ha
        row = {
            "id": str(f.id),
            "name": f.name,
            "area_ha": round(f.area_ha, 2),
            "crop": (fs.crop if fs else "") or (y.crop if y else ""),
            "expected_t_ha": fs.expected_yield_t_ha if fs else None,
            "status": NODATA,
            "harvest": None,
            "rx": None,
            "zones": [],
            "trial": None,
            "economics": None,
            "image": None,
            "message": ("nodata", {}),
        }
        if y is not None:
            st = y.stats or {}
            mean = st.get("mean_t_ha")
            row["harvest"] = {
                "date": y.harvested_on.isoformat() if y.harvested_on else None,
                "mean_t_ha": mean,
                "total_t": st.get("total_t"),
                "p10": st.get("p10_t_ha"),
                "p90": st.get("p90_t_ha"),
                "cv_pct": st.get("cv_pct"),
                "range": y.value_range,
            }
            if y.image_key:
                try:
                    row["image"] = storage.get(y.image_key)
                except Exception:  # noqa: BLE001 - a missing picture never blocks the report
                    row["image"] = None
            tot["harvested_ha"] += f.area_ha
            tot["production_t"] += st.get("total_t") or (mean or 0) * f.area_ha
            rx, linked = _applied_rx(db, y)
            rep = None
            try:
                rep = yield_report(y.id, ctx, None, rx.id if rx else None)
            except Exception:  # noqa: BLE001 - e.g. a deleted zone map: the field still gets its yield
                rep = None
            if rep:
                row["zones"] = [
                    {"zone_class": z["zone_class"], "name": z.get("name"), "area_ha": z["area_ha"], "mean_t_ha": z["mean_t_ha"], "vs_field_pct": z.get("vs_field_pct")} for z in rep.get("zones") or []
                ]
                if rep.get("trial"):
                    t = rep["trial"]
                    row["trial"] = {"diff_t_ha": t["diff_t_ha"], "diff_pct": t["diff_pct"], "reliable": t["reliable"]}
            vs_exp = (mean / row["expected_t_ha"] - 1) * 100 if mean and row["expected_t_ha"] else None
            row["harvest"]["vs_expected_pct"] = round(vs_exp, 1) if vs_exp is not None else None
            if rx is not None:
                tot["with_rx"] += 1
                row["rx"] = {"name": rx.name, "linked": linked, "products": []}
                for pr in (rx.summary or {}).get("products") or []:
                    row["rx"]["products"].append({k: pr.get(k) for k in ("name", "unit", "quantity_unit", "total", "flat_rate_total", "difference", "difference_pct", "saving", "currency", "avg_rate")})
                    if pr.get("difference") is not None:
                        s = tot["inputs_saved"].setdefault(
                            (pr.get("name"), pr.get("quantity_unit")),
                            {"name": pr.get("name"), "quantity_unit": pr.get("quantity_unit"), "saved": 0.0, "money": 0.0, "flat": 0.0, "currency": pr.get("currency") or ""},
                        )
                        s["saved"] += pr["difference"]
                        s["flat"] += pr.get("flat_rate_total") or 0.0
                        s["money"] += pr.get("saving") or 0.0
                price = prices.get((row["crop"] or "").lower()) or prices.get((y.crop or "").lower())
                if rep and price and rx.products:
                    e = economics(rep, rx.products[0], price)
                    row["economics"] = e
                    tot["currency"] = tot["currency"] or e["currency"]
                    if e["totals"]["vra_gain"] is not None:
                        tot["vra_gain"] += e["totals"]["vra_gain"]
                        tot["vra_gain_area"] += sum(z["area_ha"] for z in e["zones"] if z["trial"] and z["trial"]["gain_ha"] is not None)
                    for z in e["zones"]:
                        a = z["advice"]
                        if a["action"] in ("increase", "decrease"):
                            actions.append(
                                {
                                    "field": f.name,
                                    "zone": z["zone_class"],
                                    "action": a["action"],
                                    "from": z["rate"],
                                    "to": a["suggested_rate"],
                                    "unit": e["product"]["unit"],
                                    "product": e["product"]["name"],
                                    "reason": a["reason"],
                                    "value": abs((z["trial"] or {}).get("gain_ha") or 0) * z["area_ha"],
                                }
                            )
            if row["trial"]:
                tot["with_trial"] += 1
            # verdict in one sentence
            gain_ha = row["economics"]["totals"]["vra_gain_ha"] if row["economics"] else None
            if gain_ha is not None:
                row["status"] = OK if gain_ha >= 0 else WATCH
                row["message"] = ("vra_gain" if gain_ha >= 0 else "vra_loss", {"v": gain_ha, "cur": row["economics"]["currency"]})
            elif vs_exp is not None:
                row["status"] = OK if vs_exp >= -5 else WATCH
                row["message"] = ("vs_expected", {"mean": mean, "pct": vs_exp})
            elif mean is not None:
                row["status"] = OK
                row["message"] = ("yield_only", {"mean": mean})
            if rx is not None and not row["trial"]:
                actions.append({"field": f.name, "action": "trial", "value": 0})
        else:
            actions.append({"field": f.name, "action": "upload", "value": -1})
        out_fields.append(row)

    period = (season.start_date, season.end_date) if season else None
    oq = select(Operation.kind, func.count()).where(Operation.org_id == org_id, Operation.status == "done")
    wq = select(func.coalesce(func.sum(FleetWorkSession.work_min), 0), func.coalesce(func.sum(FleetWorkSession.covered_ha), 0)).where(FleetWorkSession.org_id == org_id, FleetWorkSession.status != "dismissed")
    if period:
        oq = oq.where(Operation.completed_date.between(*period))
        wq = wq.where(FleetWorkSession.started_at >= datetime.combine(period[0], datetime.min.time(), tz), FleetWorkSession.started_at <= datetime.combine(period[1], datetime.max.time(), tz))
    ops = dict(db.execute(oq.group_by(Operation.kind)).all())
    work_min, work_ha = db.execute(wq).one()

    money_actions = sorted([a for a in actions if a["action"] in ("increase", "decrease")], key=lambda a: -a["value"])
    other = [a for a in actions if a["action"] == "trial"] + [a for a in actions if a["action"] == "upload"]
    harvested = [r for r in out_fields if r["harvest"]]
    return {
        "org": org.name if org else "",
        "season": {"name": season.name, "start": season.start_date.isoformat(), "end": season.end_date.isoformat()} if season else None,
        "generated": datetime.now(tz).date().isoformat(),
        "timezone": str(tz),
        "prices": prices,
        "totals": {
            "fields": len(out_fields),
            "area_ha": round(tot["area_ha"], 1),
            "harvested_fields": len(harvested),
            "harvested_ha": round(tot["harvested_ha"], 1),
            "production_t": round(tot["production_t"], 1),
            "mean_t_ha": round(tot["production_t"] / tot["harvested_ha"], 2) if tot["harvested_ha"] else None,
            "vra_gain": round(tot["vra_gain"], 0) if tot["vra_gain_area"] else None,
            "vra_gain_ha": round(tot["vra_gain"] / tot["vra_gain_area"], 1) if tot["vra_gain_area"] else None,
            "currency": tot["currency"],
            "inputs_saved": [
                {**v, "saved": round(v["saved"], 1), "money": round(v["money"], 0), "flat": round(v["flat"], 1), "pct": round(v["saved"] / v["flat"] * 100, 1) if v["flat"] else None}
                for v in tot["inputs_saved"].values()
            ],
            "with_rx": tot["with_rx"],
            "with_trial": tot["with_trial"],
            "operations": {k: int(v) for k, v in ops.items()},
            "operations_total": int(sum(ops.values())),
            "machine_hours": round(float(work_min) / 60, 1),
            "machine_ha": round(float(work_ha), 1),
        },
        "fields": out_fields,
        "actions": money_actions[:5] + other,
    }

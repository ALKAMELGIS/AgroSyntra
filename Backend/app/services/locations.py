"""Every location of an organization side by side, keyed by Location ID: the unified context of each field and greenhouse
(crop, satellite index and its change, outlook, alerts, sensors, work, the agent's recommendations, costs) and why a
place needs attention — for the Locations page, its Excel export and the agent's comparison table."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from io import BytesIO

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import AgentRecommendation, Alert, Farm, Field, Greenhouse, IndexObservation, Operation, SensorStation
from app.services import geo

FALLING = -0.05  # NDVI change over ~30 days that counts as falling
OUTLOOK_DOWN = -0.02  # NDVI per week
REASONS = {
    "alerts": ("Alerts in the last 14 days", "تنبيهات في آخر 14 يوماً"),
    "silent_sensor": ("A sensor stopped reporting", "حساس توقف عن الإرسال"),
    "late_work": ("Planned work is late", "عمل مخطط متأخر"),
    "ndvi_falling": ("Vegetation is falling", "الغطاء النباتي ينخفض"),
    "outlook_down": ("Trend points down", "الاتجاه نحو الانخفاض"),
    "advice_waiting": ("Advice waiting for a decision", "توصية بانتظار قرارك"),
}


def overview(db: Session, org_id: uuid.UUID, farm_id: uuid.UUID | None = None) -> dict:
    from app.services.advisor_agent import ndvi_outlook

    q = select(Field).where(Field.org_id == org_id, Field.status != "archived")
    if farm_id:
        q = q.where(Field.farm_id == farm_id)
    fields = list(db.scalars(q.order_by(Field.loc_seq.nulls_last(), Field.name)))
    ids = [f.id for f in fields]
    today, now = date.today(), datetime.now(UTC)
    if not ids:
        return {"rows": [], "totals": {"locations": 0, "area_ha": 0, "attention": 0, "ndvi_mean": None}}
    farms = {f.id: f.name for f in db.scalars(select(Farm).where(Farm.org_id == org_id))}
    gh = {g.field_id: g.code for g in db.scalars(select(Greenhouse).where(Greenhouse.org_id == org_id, Greenhouse.field_id.in_(ids)))}
    obs: dict = {}
    for fid, d, m in db.execute(
        select(IndexObservation.field_id, IndexObservation.acquired_on, IndexObservation.mean)
        .where(IndexObservation.field_id.in_(ids), IndexObservation.index == "ndvi", IndexObservation.mean.is_not(None), IndexObservation.acquired_on >= today - timedelta(days=120))
        .order_by(IndexObservation.acquired_on.desc())
    ):
        obs.setdefault(fid, []).append((d, m))
    alerts = dict(db.execute(select(Alert.field_id, func.count()).where(Alert.org_id == org_id, Alert.field_id.in_(ids), Alert.created_at >= now - timedelta(days=14)).group_by(Alert.field_id)).all())
    sensors: dict = {}
    for s in db.scalars(select(SensorStation).where(SensorStation.org_id == org_id, SensorStation.field_id.in_(ids))):
        last = s.last_communication.replace(tzinfo=UTC) if s.last_communication and s.last_communication.tzinfo is None else s.last_communication
        n, silent = sensors.get(s.field_id, (0, 0))
        sensors[s.field_id] = (n + 1, silent + (1 if last and (now - last).total_seconds() > 86400 else 0))
    ops: dict = {}
    for o in db.scalars(select(Operation).where(Operation.org_id == org_id, Operation.field_id.in_(ids))):
        ops.setdefault(o.field_id, []).append(o)
    recs: dict = {}
    for r in db.scalars(select(AgentRecommendation).where(AgentRecommendation.org_id == org_id, AgentRecommendation.field_id.in_(ids))):
        recs.setdefault(r.field_id, []).append(r)
    rows = []
    for f in fields:
        nd = obs.get(f.id, [])
        last = nd[0] if nd else None
        prev = next((m for d, m in nd if last and (last[0] - d).days >= 25), None)
        chg = round(last[1] - prev, 3) if last and prev is not None else None
        out = ndvi_outlook(db, f.id)
        mine = ops.get(f.id, [])
        open_ = [o for o in mine if o.status in ("planned", "in_progress") and o.planned_date]
        late = [o for o in open_ if o.planned_date <= today - timedelta(days=2)]
        nxt = min((o for o in open_ if o.planned_date >= today), key=lambda o: o.planned_date, default=None)
        cost: dict[str, float] = {}
        for o in mine:
            if o.cost and (o.completed_date or o.planned_date or date.min).year == today.year:
                cost[o.currency or "USD"] = round(cost.get(o.currency or "USD", 0) + o.cost, 2)
        rr = recs.get(f.id, [])
        n_s, silent = sensors.get(f.id, (0, 0))
        crop = f.crops[0].crop if f.crops else ""
        row = {
            "field_id": str(f.id), "location_id": f.location_id, "name": f.name, "farm": farms.get(f.farm_id, ""), "greenhouse": gh.get(f.id),
            "crop": crop, "area_ha": round(f.area_ha, 2), "bbox": [round(v, 6) for v in geo.from_db(f.geom).bounds],
            "ndvi": round(last[1], 3) if last else None, "ndvi_date": last[0].isoformat() if last else None, "ndvi_change_30d": chg,
            "outlook": {k: out.get(k) for k in ("available", "slope_per_week", "ndvi_in_14_days", "reason")},
            "alerts_14d": int(alerts.get(f.id, 0)), "sensors": n_s, "sensors_silent": silent,
            "late_work": len(late), "next_work": {"kind": nxt.kind, "date": nxt.planned_date.isoformat()} if nxt else None, "cost_this_year": cost or None,
            "advice_waiting": sum(1 for r in rr if r.status == "proposed"),
            "advice_outcomes": sum(1 for r in rr if r.outcome), "advice_worked": sum(1 for r in rr if r.outcome == "improved"),
        }
        why = []
        if row["alerts_14d"]:
            why.append("alerts")
        if silent:
            why.append("silent_sensor")
        if late:
            why.append("late_work")
        if chg is not None and chg <= FALLING:
            why.append("ndvi_falling")
        if out.get("available") and (out.get("slope_per_week") or 0) <= OUTLOOK_DOWN:
            why.append("outlook_down")
        if row["advice_waiting"]:
            why.append("advice_waiting")
        row["attention"] = why
        rows.append(row)
    with_ndvi = [r for r in rows if r["ndvi"] is not None]
    area = sum(r["area_ha"] for r in with_ndvi)
    totals = {
        "locations": len(rows), "area_ha": round(sum(r["area_ha"] for r in rows), 1), "attention": sum(1 for r in rows if r["attention"]),
        "ndvi_mean": round(sum(r["ndvi"] * r["area_ha"] for r in with_ndvi) / area, 3) if area else None,
    }
    return {"rows": rows, "totals": totals}


def xlsx(data: dict, lang: str = "en") -> bytes:
    """The overview as an Excel sheet, one row per location."""
    from openpyxl import Workbook
    from openpyxl.styles import Font

    ar = lang == "ar"
    head = (
        ["رمز الموقع", "الاسم", "المزرعة", "المحصول", "المساحة هـ", "NDVI", "تاريخ NDVI", "تغير 30 يوماً", "NDVI بعد 14 يوماً", "تنبيهات 14 يوماً",
         "حساسات", "حساسات صامتة", "أعمال متأخرة", "توصيات بانتظار قرار", "يحتاج انتباهاً"]
        if ar else
        ["Location ID", "Name", "Farm", "Crop", "Area ha", "NDVI", "NDVI date", "Change 30 d", "NDVI in 14 d", "Alerts 14 d", "Sensors",
         "Silent sensors", "Late work", "Advice waiting", "Needs attention"]
    )
    wb = Workbook()
    ws = wb.active
    ws.title = "المواقع" if ar else "Locations"
    if ar:
        ws.sheet_view.rightToLeft = True
    ws.append(head)
    for c in ws[1]:
        c.font = Font(bold=True)
    for r in data["rows"]:
        ws.append([
            r["location_id"], r["name"], r["farm"], r["crop"], r["area_ha"], r["ndvi"], r["ndvi_date"], r["ndvi_change_30d"],
            r["outlook"].get("ndvi_in_14_days") if r["outlook"].get("available") else None, r["alerts_14d"], r["sensors"], r["sensors_silent"],
            r["late_work"], r["advice_waiting"], "; ".join(REASONS[k][1 if ar else 0] for k in r["attention"]),
        ])
    for col, w in zip("ABCDEFGHIJKLMNO", (12, 22, 18, 14, 10, 8, 12, 12, 13, 12, 9, 13, 11, 16, 40), strict=True):
        ws.column_dimensions[col].width = w
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()

"""Farm-wide tables for questions a manager asks ("which fields are behind?", "how much water this month?") and for the
weekly management summary. Every cell comes from the database; the Advisor shows the table as it is, with an Excel copy.

- ``fields``: crop, area, latest NDVI and its 30-day change, NDMI, soil water, alerts this week.
- ``work``: jobs done in the last 7 days, planned for the next 7, overdue, per field.
- ``water``: last 30 days per irrigated field: crop need (ETc), irrigation applied, the ratio, volume pumped.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Alert, Field, FieldSeason, IndexObservation, Operation

KINDS = ("fields", "work", "water", "locations")
T = {
    "fields": {"en": "Fields now", "ar": "الحقول الآن"},
    "work": {"en": "Work, last 7 and next 7 days", "ar": "الأعمال: آخر 7 أيام والقادمة 7"},
    "water": {"en": "Water, last 30 days", "ar": "الماء: آخر 30 يوماً"},
    "locations": {"en": "Locations side by side", "ar": "المواقع جنباً إلى جنب"},
    "loc": {"en": "Location ID", "ar": "رمز الموقع"},
    "outlook": {"en": "NDVI in 14 d", "ar": "NDVI بعد 14 يوماً"},
    "silent": {"en": "Silent sensors", "ar": "حساسات صامتة"},
    "attention": {"en": "Needs attention", "ar": "يحتاج انتباهاً"},
    "field": {"en": "Field", "ar": "الحقل"},
    "crop": {"en": "Crop", "ar": "المحصول"},
    "area": {"en": "Area ha", "ar": "المساحة هـ"},
    "ndvi": {"en": "NDVI", "ar": "NDVI"},
    "chg": {"en": "Change 30 d", "ar": "التغير 30 يوماً"},
    "ndmi": {"en": "NDMI", "ar": "NDMI"},
    "alerts": {"en": "Alerts 7 d", "ar": "تنبيهات 7 أيام"},
    "done": {"en": "Done 7 d", "ar": "تمّ 7 أيام"},
    "next": {"en": "Planned 7 d", "ar": "مخطط 7 أيام"},
    "late": {"en": "Overdue", "ar": "متأخر"},
    "need": {"en": "Crop need mm", "ar": "حاجة المحصول مم"},
    "given": {"en": "Irrigation mm", "ar": "الري مم"},
    "ratio": {"en": "Given / need %", "ar": "المعطى/الحاجة %"},
    "m3": {"en": "Pumped m³", "ar": "المضخوخ م³"},
}


def t(k: str, lang: str) -> str:
    return T[k].get(lang) or T[k]["en"]


def _fields(db: Session, org_id: uuid.UUID) -> list[Field]:
    return list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active").order_by(Field.name)))


def _crop(db: Session, f: Field) -> str:
    fs = db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id).order_by(FieldSeason.created_at.desc())).first()
    return fs.crop if fs else ""


def table(db: Session, org_id: uuid.UUID, kind: str, lang: str = "en") -> dict:
    """{kind, title, columns: [{key, label, num}], rows: [{…}]} — numbers as numbers, None where nothing is known."""
    today = date.today()
    fs = _fields(db, org_id)
    if kind == "fields":
        cols = [("field", False), ("crop", False), ("area", True), ("ndvi", True), ("chg", True), ("ndmi", True), ("alerts", True)]
        since = datetime.now(UTC) - timedelta(days=7)
        alerts = dict(db.execute(select(Alert.field_id, func.count()).where(Alert.org_id == org_id, Alert.created_at >= since).group_by(Alert.field_id)).all())
        rows = []
        for f in fs:
            obs = {}
            for ix in ("ndvi", "ndmi"):
                obs[ix] = list(
                    db.execute(
                        select(IndexObservation.acquired_on, IndexObservation.mean)
                        .where(IndexObservation.field_id == f.id, IndexObservation.index == ix, IndexObservation.valid_fraction >= 0.6, IndexObservation.mean.is_not(None))
                        .order_by(IndexObservation.acquired_on.desc())
                        .limit(12)
                    )
                )
            nd = obs["ndvi"]
            last = nd[0] if nd else None
            prev = next((m for d, m in nd if last and (last[0] - d).days >= 25), None)
            rows.append(
                {
                    "field": f.name,
                    "crop": _crop(db, f),
                    "area": round(f.area_ha, 1),
                    "ndvi": round(last[1], 2) if last else None,
                    "chg": round(last[1] - prev, 2) if last and prev is not None else None,
                    "ndmi": round(obs["ndmi"][0][1], 2) if obs["ndmi"] else None,
                    "alerts": int(alerts.get(f.id, 0)),
                }
            )
    elif kind == "work":
        cols = [("field", False), ("crop", False), ("done", True), ("next", True), ("late", True)]
        rows = []
        for f in fs:
            q = select(func.count()).select_from(Operation).where(Operation.field_id == f.id)
            done = db.scalar(q.where(Operation.status == "done", Operation.completed_date.between(today - timedelta(days=7), today))) or 0
            nxt = db.scalar(q.where(Operation.status == "planned", Operation.planned_date.between(today, today + timedelta(days=7)))) or 0
            late = db.scalar(q.where(Operation.status == "planned", Operation.planned_date < today)) or 0
            rows.append({"field": f.name, "crop": _crop(db, f), "done": done, "next": nxt, "late": late})
        rows.sort(key=lambda r: (-r["late"], r["field"]))
    elif kind == "water":
        from app.services import irrigation

        cols = [("field", False), ("crop", False), ("need", True), ("given", True), ("ratio", True), ("m3", True)]
        rows = []
        for f in fs:
            if not (f.irrigation or "").strip() or (f.irrigation or "").lower() in ("rainfed", "none"):
                continue
            try:
                p = irrigation.plan(db, f)
            except Exception:  # noqa: BLE001 - a field without weather is left out
                db.rollback()
                continue
            past = [x for x in p["history"] if not x.get("forecast") and x["date"] >= (today - timedelta(days=30)).isoformat()]
            need = sum(x["etc"] - x["eff_rain"] for x in past)
            given = sum(x["irrigation"] for x in past)
            rows.append(
                {
                    "field": f.name,
                    "crop": _crop(db, f),
                    "need": round(max(need, 0), 0),
                    "given": round(given, 0),
                    "ratio": round(100 * given / need, 0) if need > 1 else None,
                    "m3": round(given / max(float(p["config"]["efficiency"] or 1), 0.01) * f.area_ha * 10, 0),
                }
            )
    elif kind == "locations":
        from app.services import locations

        cols = [("loc", False), ("field", False), ("crop", False), ("ndvi", True), ("chg", True), ("outlook", True), ("alerts", True), ("silent", True), ("late", True), ("attention", False)]
        ar = lang == "ar"
        rows = [
            {
                "loc": r["location_id"], "field": r["name"], "crop": r["crop"], "ndvi": r["ndvi"], "chg": r["ndvi_change_30d"],
                "outlook": r["outlook"].get("ndvi_in_14_days") if r["outlook"].get("available") else None, "alerts": r["alerts_14d"],
                "silent": r["sensors_silent"], "late": r["late_work"], "attention": "; ".join(locations.REASONS[k][1 if ar else 0] for k in r["attention"]),
            }
            for r in locations.overview(db, org_id)["rows"]
        ]
        rows.sort(key=lambda r: (not r["attention"], r["loc"] or ""))
    else:
        raise ValueError(f"Unknown table {kind}")
    return {"kind": kind, "title": t(kind, lang), "columns": [{"key": k, "label": t(k, lang), "num": n} for k, n in cols], "rows": rows}

"""Fleet work report: per machine, per field and per day (organisation's local days), with an Excel export.

Hours and distances come from the same segment rules as the live track (gaps and GPS jumps excluded);
"area covered" is the union of every machine's worked strips (implement width) inside each field, so two
machines on the same field are not counted twice.
"""

from __future__ import annotations

import io
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from shapely.geometry import shape
from shapely.ops import unary_union
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.compat import positions_sql
from app.models import FleetAsset
from app.services import geo
from app.services.fleet.service import MOVING_KMH, field_index, segments, track


def _h(s: float) -> float:
    return round(s / 3600, 2)


def build(db: Session, org_id, start_day: date, end_day: date, tz: ZoneInfo) -> dict:
    start = datetime.combine(start_day, time.min, tz)
    end = datetime.combine(end_day + timedelta(days=1), time.min, tz)
    findex = field_index(db, org_id)
    names = {fid: n for fid, n, _ in findex}
    fgeoms = {fid: g for fid, _, g in findex}
    days = [(start_day + timedelta(days=i)).isoformat() for i in range((end_day - start_day).days + 1)]
    daily: dict[str, dict] = {d: {} for d in days}
    field_cov: dict = {}
    field_tot: dict = {}
    assets_out = []
    for a in db.scalars(select(FleetAsset).where(FleetAsset.org_id == org_id).order_by(FleetAsset.name)):
        rows = db.execute(
            positions_sql("SELECT ts, ST_X(geom), ST_Y(geom), speed_kmh, field_id, fuel_pct FROM fleet_positions WHERE asset_id = :a AND ts >= :s AND ts < :e ORDER BY ts"), {"a": a.id, "s": start, "e": end}
        ).all()
        if not rows:
            continue
        pts = [{"ts": r[0], "lon": r[1], "lat": r[2], "speed": r[3], "field_id": r[4], "fuel": r[5]} for r in rows]
        tot = {"moving": 0.0, "idle": 0.0, "field": 0.0, "dist": 0.0}
        for p0, p1, dt, d, v in segments(pts):
            moving = v >= MOVING_KMH
            day = p1["ts"].astimezone(tz).date().isoformat()
            dd = daily.setdefault(day, {}).setdefault(str(a.id), {"moving_s": 0.0, "field_s": 0.0, "distance_m": 0.0})
            in_field = p0["field_id"] and p0["field_id"] == p1["field_id"]
            if moving:
                tot["moving"] += dt
                tot["dist"] += d
                dd["moving_s"] += dt
                dd["distance_m"] += d
            else:
                tot["idle"] += dt
            if in_field:
                tot["field"] += dt
                dd["field_s"] += dt
        t = track(db, a, start, end, max_points=1)  # per-field work + coverage polygons with the implement width
        for f in t["fields"]:
            ft = field_tot.setdefault(f["field_id"], {"seconds": 0.0, "distance_km": 0.0, "machines": []})
            ft["seconds"] += f["minutes"] * 60
            ft["distance_km"] += f["distance_km"]
            ft["machines"].append(a.name)
        for feat in t["coverage"]["features"]:
            field_cov.setdefault(feat["properties"]["field_id"], []).append(shape(feat["geometry"]))
        fuel = [p["fuel"] for p in pts if p["fuel"] is not None]
        fuel_used = 0.0
        for x0, x1 in zip(fuel, fuel[1:], strict=False):
            fuel_used += max(0.0, x0 - x1) if x0 - x1 < 30 else 0.0  # refills and sensor jumps ignored
        covered = sum(f["covered_ha"] or 0 for f in t["fields"])
        assets_out.append(
            {
                "id": str(a.id),
                "name": a.name,
                "kind": a.kind,
                "color": a.color,
                "make": a.make,
                "model": a.model,
                "implement_width_m": a.implement_width_m,
                "distance_km": round(tot["dist"] / 1000, 2),
                "moving_h": _h(tot["moving"]),
                "idle_h": _h(tot["idle"]),
                "field_h": _h(tot["field"]),
                "covered_ha": round(covered, 2) if a.implement_width_m else None,
                "fuel_used_pct": round(fuel_used, 1) if fuel else None,
                "max_kmh": t["stats"]["max_kmh"],
                "first_at": pts[0]["ts"].astimezone(tz).isoformat(),
                "last_at": pts[-1]["ts"].astimezone(tz).isoformat(),
                "fields": [
                    {"field_id": f["field_id"], "name": f["name"], "hours": round(f["minutes"] / 60, 2), "distance_km": f["distance_km"], "covered_ha": f["covered_ha"], "covered_pct": f["covered_pct"]}
                    for f in t["fields"]
                ],
            }
        )
    fields_out = []
    for fid, ft in field_tot.items():
        cov = cov_pct = None
        g = next((fg for k, fg in fgeoms.items() if str(k) == fid), None)
        if fid in field_cov and g is not None:
            gu, crs = geo.to_utm(g)
            u = geo.project(unary_union(field_cov[fid]), "EPSG:4326", crs).intersection(gu)
            cov = round(u.area / 10_000, 2)
            cov_pct = round(100 * u.area / gu.area, 1) if gu.area else None
        fields_out.append(
            {
                "field_id": fid,
                "name": next((n for k, n in names.items() if str(k) == fid), ""),
                "hours": round(ft["seconds"] / 3600, 2),
                "distance_km": round(ft["distance_km"], 2),
                "machines": sorted(set(ft["machines"])),
                "covered_ha": cov,
                "covered_pct": cov_pct,
            }
        )
    fields_out.sort(key=lambda x: -x["hours"])
    day_out = [{"date": d, "assets": {k: {"moving_h": _h(v["moving_s"]), "field_h": _h(v["field_s"]), "distance_km": round(v["distance_m"] / 1000, 2)} for k, v in daily.get(d, {}).items()}} for d in days]
    totals = {
        "machines": len(assets_out),
        "distance_km": round(sum(x["distance_km"] for x in assets_out), 2),
        "moving_h": round(sum(x["moving_h"] for x in assets_out), 2),
        "idle_h": round(sum(x["idle_h"] for x in assets_out), 2),
        "field_h": round(sum(x["field_h"] for x in assets_out), 2),
        "covered_ha": round(sum(f["covered_ha"] or 0 for f in fields_out), 2) if any(f["covered_ha"] is not None for f in fields_out) else None,
    }
    return {"from": start_day.isoformat(), "to": end_day.isoformat(), "timezone": str(tz), "totals": totals, "assets": assets_out, "fields": fields_out, "days": day_out}


def xlsx(rep: dict, org_name: str) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    head_fill, head_font = PatternFill("solid", fgColor="0B4F35"), Font(bold=True, color="FFFFFF")

    def sheet(ws, title: str, headers: list[str], rows: list[list], widths: list[int], fmts: dict[int, str] | None = None):
        ws.title = title
        ws.append([f"{org_name} — fleet work {rep['from']} → {rep['to']} ({rep['timezone']})"])
        ws["A1"].font = Font(bold=True, size=13)
        ws.append([])
        ws.append(headers)
        for c in ws[3]:
            c.fill, c.font, c.alignment = head_fill, head_font, Alignment(vertical="center", wrap_text=True)
        for r in rows:
            ws.append(r)
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
            for row in ws.iter_rows(min_row=4, min_col=i, max_col=i):
                for c in row:
                    if fmts and i in fmts:
                        c.number_format = fmts[i]
        ws.freeze_panes = "A4"
        ws.auto_filter.ref = f"A3:{get_column_letter(len(headers))}{max(3, ws.max_row)}"

    n2 = "0.00"
    sheet(
        wb.active,
        "Machines",
        [
            "Machine",
            "Type",
            "Make / model",
            "Distance (km)",
            "Moving (h)",
            "Idle, engine on (h)",
            "In fields (h)",
            "Area covered (ha)",
            "Fuel used (% tank)",
            "Max speed (km/h)",
            "First position",
            "Last position",
        ],
        [
            [
                a["name"],
                a["kind"],
                " ".join(x for x in (a["make"], a["model"]) if x),
                a["distance_km"],
                a["moving_h"],
                a["idle_h"],
                a["field_h"],
                a["covered_ha"],
                a["fuel_used_pct"],
                a["max_kmh"],
                a["first_at"][:16].replace("T", " "),
                a["last_at"][:16].replace("T", " "),
            ]
            for a in rep["assets"]
        ]
        + [["Total", "", "", rep["totals"]["distance_km"], rep["totals"]["moving_h"], rep["totals"]["idle_h"], rep["totals"]["field_h"], rep["totals"]["covered_ha"], None, None, None, None]],
        [26, 12, 22, 14, 12, 16, 14, 16, 16, 15, 18, 18],
        {4: n2, 5: n2, 6: n2, 7: n2, 8: n2, 9: "0.0", 10: "0.0"},
    )
    ws = wb.active
    for c in ws[ws.max_row]:
        c.font = Font(bold=True)
    sheet(
        wb.create_sheet(),
        "Fields",
        ["Field", "Machine hours", "Distance (km)", "Area covered (ha)", "Covered (% of field)", "Machines"],
        [[f["name"], f["hours"], f["distance_km"], f["covered_ha"], f["covered_pct"], ", ".join(f["machines"])] for f in rep["fields"]],
        [24, 14, 14, 16, 18, 48],
        {2: n2, 3: n2, 4: n2, 5: "0.0"},
    )
    rows = []
    by_id = {a["id"]: a["name"] for a in rep["assets"]}
    for d in rep["days"]:
        for aid, v in sorted(d["assets"].items(), key=lambda kv: by_id.get(kv[0], "")):
            rows.append([d["date"], by_id.get(aid, aid), v["moving_h"], v["field_h"], v["distance_km"]])
    sheet(wb.create_sheet(), "Daily", ["Date", "Machine", "Moving (h)", "In fields (h)", "Distance (km)"], rows, [12, 26, 12, 14, 14], {3: n2, 4: n2, 5: n2})
    per = wb.create_sheet()
    sheet(
        per,
        "Machine × field",
        ["Machine", "Field", "Hours", "Distance (km)", "Area covered (ha)", "Covered (% of field)"],
        [[a["name"], f["name"], f["hours"], f["distance_km"], f["covered_ha"], f["covered_pct"]] for a in rep["assets"] for f in a["fields"]],
        [26, 24, 10, 14, 16, 18],
        {3: n2, 4: n2, 5: n2, 6: "0.0"},
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

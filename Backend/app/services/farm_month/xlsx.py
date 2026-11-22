"""Farm month — Excel: one row per field, ranked, with the numbers behind each reason."""

from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from app.services.farm_month.view import build


def render(d: dict, lang: str = "en") -> bytes:
    ar = lang == "ar"
    v = build(d, lang)
    L = lambda e, a: a if ar else e  # noqa: E731
    wb = Workbook()
    ws = wb.active
    ws.title = L("Fields", "الحقول")
    ws.sheet_view.rightToLeft = ar
    ws["A1"] = f"{v['title']} · {v['subtitle']}"
    ws["A1"].font = Font(bold=True, size=13, color="1B4329")
    ws["A2"] = v["lead"]
    head = [
        L("Rank", "الترتيب"),
        L("Field", "الحقل"),
        L("Crop", "المحصول"),
        L("Area ha", "المساحة هكتار"),
        L("NDVI start", "NDVI البداية"),
        L("NDVI end", "NDVI النهاية"),
        L("Soil water %", "رطوبة التربة %"),
        L("Water status", "حالة الماء"),
        L("Urgent alerts", "تنبيهات عاجلة"),
        L("Alerts to check", "تنبيهات للفحص"),
        L("Work done", "أعمال منجزة"),
        L("Work planned (30 days)", "أعمال مخططة (30 يوماً)"),
        L("Water applied m³", "الماء المضاف م³"),
        L("Why it is here", "سبب الترتيب"),
    ]
    ws.append([])
    ws.append(head)
    for c in ws[4]:
        c.font, c.fill = Font(bold=True, color="667085"), PatternFill("solid", fgColor="F2F4F7")
    for i, x in enumerate(v["rows"], 1):
        w = x["water"] or {}
        ws.append(
            [
                i,
                x["name"],
                x["crop_label"],
                x["area_ha"],
                (x["ndvi_start"] or {}).get("mean"),
                (x["ndvi_end"] or {}).get("mean"),
                w.get("soil_water_pct"),
                w.get("status"),
                x["alerts"]["critical"],
                x["alerts"]["warning"],
                x["ops_done"],
                x["ops_planned"],
                x["applied_m3"],
                x["why"],
            ]
        )
    for i, wdt in enumerate([7, 20, 16, 12, 11, 11, 13, 14, 13, 14, 11, 20, 16, 48]):
        ws.column_dimensions[chr(65 + i)].width = wdt
    ws.freeze_panes = "A5"
    ws.append([])
    ws.append([v["weather"]])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

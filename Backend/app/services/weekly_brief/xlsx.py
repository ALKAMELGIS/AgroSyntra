"""Weekly field brief — Excel: this week's tasks, the next 7 days and the vegetation series, one sheet each."""

from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

from app.services.report_blocks import zones_sheet
from app.services.weekly_brief.view import build

HEAD = PatternFill("solid", fgColor="F2F4F7")
BRAND = "1B4329"


def _sheet(ws, title: str, head: list[str], rows: list[list], widths: list[int], rtl: bool):
    ws.title = title[:31]
    ws.sheet_view.rightToLeft = rtl
    ws.append(head)
    for c in ws[1]:
        c.font, c.fill, c.alignment = Font(bold=True, color="667085"), HEAD, Alignment(vertical="center")
    for row in rows:
        ws.append(row)
    for i, w in enumerate(widths):
        ws.column_dimensions[chr(65 + i)].width = w
    ws.freeze_panes = "A2"


def render(d: dict, lang: str = "en") -> bytes:
    ar = lang == "ar"
    v = build(d, lang)
    wb = Workbook()
    ws = wb.active
    L = lambda e, a: a if ar else e  # noqa: E731
    _sheet(
        ws,
        L("This week", "هذا الأسبوع"),
        ["#", L("When", "متى"), L("Task", "المهمة"), L("Why", "لماذا"), L("Figure", "الرقم")],
        [[x["n"], x["when"], x["text"], x["why"], x["figure"]] for x in v["tasks"]],
        [5, 14, 46, 70, 16],
        ar,
    )
    ws.insert_rows(1, 2)
    ws["A1"] = f"{v['field']} · {v['headline']}"
    ws["A1"].font = Font(bold=True, size=13, color=BRAND)
    ws["A2"] = v["why"]
    _sheet(
        wb.create_sheet(),
        L("Next 7 days", "الأيام السبعة"),
        [
            L("Date", "التاريخ"),
            L("Day", "اليوم"),
            L("High °C", "العظمى °م"),
            L("Low °C", "الصغرى °م"),
            L("Rain mm", "المطر مم"),
            L("Rain chance %", "احتمال المطر %"),
            L("ET₀ mm", "ET₀ مم"),
            L("Wind km/h", "الرياح كم/س"),
            L("Spray hours", "ساعات الرش"),
            L("Soil water %", "رطوبة التربة %"),
        ],
        [[x["date"], x["day"], x["tmax"], x["tmin"], x["rain"], x["rain_prob"], x["et0"], x["wind"], x["spray_hours"], x["soil_water_pct"]] for x in v["week_rows"]],
        [12, 10, 10, 10, 10, 14, 10, 12, 12, 14],
        ar,
    )
    _sheet(
        wb.create_sheet(),
        L("Vegetation", "النمو"),
        [L("Date", "التاريخ"), "NDVI", "P10", "P90", L("Clear share", "النسبة الصافية")],
        [[x["date"], x.get("mean"), x.get("p10"), x.get("p90"), x.get("valid_fraction")] for x in d["ndvi_series"]],
        [12, 10, 10, 10, 14],
        ar,
    )
    zones_sheet(wb, (d.get("maps") or {}).get("zones"), lang)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

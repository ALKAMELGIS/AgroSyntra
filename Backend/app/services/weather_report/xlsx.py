"""Weather report — Excel: every day's values (to sort, filter and chart), the month-by-month table and the advice."""

from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.season_report import texts as tx
from app.services.weather_report.view import build

COLS = [
    ("date", "Date", "التاريخ", ""),
    ("tmax", "Highest", "العظمى", "°C"),
    ("tmin", "Lowest", "الصغرى", "°C"),
    ("tmean", "Mean", "المتوسط", "°C"),
    ("rain", "Rain", "المطر", "mm"),
    ("rh_mean", "Humidity mean", "متوسط الرطوبة", "%"),
    ("rh_max", "Humidity high", "الرطوبة العظمى", "%"),
    ("rh_min", "Humidity low", "الرطوبة الصغرى", "%"),
    ("dew_mean", "Dew point", "نقطة الندى", "°C"),
    ("wind_max", "Wind max", "أقصى رياح", "km/h"),
    ("gust_max", "Gust max", "أقصى هبّة", "km/h"),
    ("radiation", "Solar radiation", "الإشعاع الشمسي", "MJ/m²"),
    ("sunshine", "Sunshine", "سطوع الشمس", "h"),
    ("et0", "ET₀", "ET₀", "mm"),
    ("etc", "Crop use", "استهلاك المحصول", "mm"),
    ("eff_rain", "Effective rain", "المطر الفعّال", "mm"),
    ("balance", "Water balance", "الميزان المائي", "mm"),
    ("gdd", "Degree days", "الوحدات الحرارية", "°C·d"),
    ("vpd_max", "VPD max", "أقصى عجز ضغط بخار", "kPa"),
    ("wet_hours", "Wet-leaf hours", "ساعات ابتلال", "h"),
    ("soil_t", "Soil temperature", "حرارة التربة", "°C"),
    ("soil_m", "Soil moisture", "رطوبة التربة", "m³/m³"),
    ("forecast", "Forecast", "توقعات", ""),
]
HEAD = PatternFill("solid", fgColor=tx.BRAND.lstrip("#"))


def _header(ws, row: int, labels: list[str]):
    for i, h in enumerate(labels, 1):
        c = ws.cell(row=row, column=i, value=h)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = HEAD
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)


def render(d: dict, lang: str = "en") -> bytes:
    ar = lang == "ar"
    v = build(d, lang)
    wb = Workbook()

    ws = wb.active
    ws.title = "ملخص" if ar else "Summary"
    ws.sheet_view.rightToLeft = ar
    ws["A1"] = v["title"]
    ws["A1"].font = Font(bold=True, size=16, color=tx.BRAND.lstrip("#"))
    ws["A2"] = v["subtitle"]
    ws["A3"] = v["meta"]
    ws["A4"] = v["lead"]
    ws["A4"].font = Font(bold=True)
    r = 6
    for t in v["tiles"]:
        ws.cell(row=r, column=1, value=t["label"]).font = Font(color=tx.MUTED.lstrip("#"))
        ws.cell(row=r, column=2, value=t["value"]).font = Font(bold=True)
        ws.cell(row=r, column=3, value=t["sub"])
        r += 1
    r += 1
    for label, count, _s in v["counts"]:
        ws.cell(row=r, column=1, value=label)
        ws.cell(row=r, column=2, value=count).font = Font(bold=True)
        r += 1
    r += 1
    ws.cell(row=r, column=1, value=v["h"]["advice"]).font = Font(bold=True, size=13)
    r += 1
    for grp in v["advice"]:
        ws.cell(row=r, column=1, value=grp["topic"]).font = Font(bold=True)
        r += 1
        for x in grp["items"]:
            ws.cell(row=r, column=1, value=x["label"])
            c = ws.cell(row=r, column=2, value=x["text"])
            c.alignment = Alignment(wrap_text=True, vertical="top")
            ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=8)
            ws.row_dimensions[r].height = 15 * max(1, len(x["text"]) // 110 + 1)
            r += 1
    ws.column_dimensions["A"].width = 34
    ws.column_dimensions["B"].width = 18
    ws.column_dimensions["C"].width = 22

    dy = wb.create_sheet("الأيام" if ar else "Daily")
    dy.sheet_view.rightToLeft = ar
    _header(dy, 1, [(c[2] if ar else c[1]) + (f" ({c[3]})" if c[3] else "") for c in COLS])
    yes, no = ("نعم", "") if ar else ("yes", "")
    for i, day in enumerate(d["days"], 2):
        for j, (k, *_x) in enumerate(COLS, 1):
            val = day.get(k)
            dy.cell(row=i, column=j, value=(yes if val else no) if k == "forecast" else val)
    for j in range(1, len(COLS) + 1):
        dy.column_dimensions[get_column_letter(j)].width = 13
    dy.row_dimensions[1].height = 32
    dy.freeze_panes = "B2"
    dy.auto_filter.ref = f"A1:{get_column_letter(len(COLS))}{len(d['days']) + 1}"

    mo = wb.create_sheet("الأشهر" if ar else "Monthly")
    mo.sheet_view.rightToLeft = ar
    _header(mo, 1, v["month_head"])
    for i, m in enumerate(d["months"], 2):
        for j, k in enumerate(["month", "tmax", "tmin", "rain", "et0", "rh", "gdd"], 1):
            mo.cell(row=i, column=j, value=m[k])
    for j in range(1, 8):
        mo.column_dimensions[get_column_letter(j)].width = 15
    mo.freeze_panes = "A2"

    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()

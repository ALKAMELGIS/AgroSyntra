"""Farm records as Excel: the daily water balance, and the spray record."""

from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from app.services.records.water import summarise
from app.services.report_blocks import zones_sheet


def _book(title: str, head: list[str], rows: list[list], rtl: bool, top: list[str], zones: dict | None = None) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = title[:31]
    ws.sheet_view.rightToLeft = rtl
    for line in top:
        ws.append([line])
    ws["A1"].font = Font(bold=True, size=13, color="1B4329")
    ws.append([])
    ws.append(head)
    for c in ws[ws.max_row]:
        c.font, c.fill = Font(bold=True, color="667085"), PatternFill("solid", fgColor="F2F4F7")
    for r in rows:
        ws.append(r)
    for i in range(len(head)):
        ws.column_dimensions[chr(65 + i)].width = 16
    zones_sheet(wb, zones, "ar" if rtl else "en")
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def water_xlsx(d: dict, lang: str = "en") -> bytes:
    ar = lang == "ar"
    L = lambda e, a: a if ar else e  # noqa: E731
    s = summarise(d)
    top = [
        f"{d['field']['name']} · {L('Irrigation and water use', 'الري واستهلاك الماء')}",
        f"{L('Need', 'الحاجة')} {s['need_mm']} mm · {L('Applied (net)', 'المضاف صافٍ')} {s['applied_mm']} mm · {L('Pumped', 'المضخوخ')} {s['gross_m3']} m³",
    ]
    head = [L("Date", "التاريخ"), "ET0 mm", "Kc", "ETc mm", L("Rain mm", "المطر مم"), L("Effective rain mm", "المطر الفعّال مم"), L("Applied net mm", "المضاف صافٍ مم")]
    rows = [[x["date"], x["et0"], x["kc"], x["etc"], x["rain"], x["eff_rain"], x["applied"]] for x in d["days"]]
    return _book(L("Water", "الماء"), head, rows, ar, top, (d.get("maps") or {}).get("zones"))


def spray_xlsx(d: dict, lang: str = "en") -> bytes:
    ar = lang == "ar"
    L = lambda e, a: a if ar else e  # noqa: E731
    head = [
        L("Date", "التاريخ"),
        L("Type", "النوع"),
        L("Product", "المنتج"),
        L("Target", "الهدف"),
        L("Rate", "المعدل"),
        L("Unit", "الوحدة"),
        L("Area ha", "المساحة هكتار"),
        L("Wind km/h", "الرياح كم/س"),
        L("Temp °C", "الحرارة °م"),
        L("Humidity %", "الرطوبة %"),
        L("Pre-harvest days", "فترة الأمان يوم"),
        L("Harvest from", "الحصاد من"),
        L("Re-entry h", "العودة للحقل س"),
        L("By", "المنفّذ"),
        L("Notes", "ملاحظات"),
    ]
    rows = [
        [
            x["date"],
            x["kind"],
            x["product"],
            x["target"],
            x["rate"],
            x["unit"],
            x["area_ha"],
            x["wind_kmh"],
            x["temp_c"],
            x["humidity_pct"],
            x["phi_days"],
            x["harvest_from"],
            x["reentry_h"],
            x["operator"],
            x["notes"],
        ]
        for x in d["rows"]
    ]
    return _book(L("Spray record", "سجل الرش"), head, rows, ar, [f"{d['field']['name']} · {L('Spray and application record', 'سجل الرش والمعاملات')}"])

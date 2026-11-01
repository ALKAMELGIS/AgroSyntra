"""Season report — Excel: a one-sheet summary to read, then every number in filterable sheets (fields, zones, next season)."""
from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from PIL import Image as PILImage

from app.services.season_report import texts as tx
from app.services.season_report.texts import t


def _hex(c: str) -> str:
    return c.lstrip("#").upper()


FILL = {k: PatternFill("solid", fgColor=_hex(getattr(tx, k))) for k in ("BRAND", "GREEN_BG", "AMBER_BG", "GREY_BG")}
STATUS_FILL = {"good": FILL["GREEN_BG"], "watch": FILL["AMBER_BG"], "nodata": FILL["GREY_BG"]}
STATUS_FONT = {"good": _hex(tx.GREEN), "watch": _hex(tx.AMBER), "nodata": _hex(tx.MUTED)}
THIN = Side(style="thin", color=_hex(tx.LINE))
HEAD = Side(style="medium", color=_hex(tx.BRAND))


def _head(ws, row: int, headers: list[str], rtl: bool):
    for i, h in enumerate(headers, 1):
        c = ws.cell(row=row, column=i, value=h)
        c.font = Font(bold=True, color="FFFFFF", size=10)
        c.fill = FILL["BRAND"]
        c.alignment = Alignment(vertical="center", wrap_text=True, horizontal="right" if rtl else "left")
    ws.row_dimensions[row].height = 30


def _rows(ws, start: int, rows: list[list], fmts: dict[int, str] | None = None):
    for r, row in enumerate(rows, start):
        for i, v in enumerate(row, 1):
            c = ws.cell(row=r, column=i, value=v)
            c.border = Border(bottom=THIN)
            c.alignment = Alignment(vertical="center", wrap_text=isinstance(v, str) and len(v) > 30)
            if fmts and i in fmts and isinstance(v, (int, float)):
                c.number_format = fmts[i]


def _sheet(wb, title: str, rtl: bool, widths: list[int]):
    ws = wb.create_sheet(title[:31])
    ws.sheet_view.rightToLeft = rtl
    ws.sheet_view.showGridLines = False
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    return ws


def render(d: dict, lang: str = "en") -> bytes:
    rtl = lang == "ar"
    tot = d["totals"]
    cur = tot.get("currency") or ""
    season = d["season"]["name"] if d["season"] else t("all_seasons", lang)
    wb = Workbook()
    ws = wb.active
    ws.title = t("summary_sheet", lang)[:31]
    ws.sheet_view.rightToLeft = rtl
    ws.sheet_view.showGridLines = False
    for i, w in enumerate([11, 24, 18, 13, 13, 50], 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    # header band with the logo
    for r in range(1, 5):
        for c in range(1, 7):
            ws.cell(row=r, column=c).fill = FILL["BRAND"]
    logo = PILImage.open(tx.LOGO_WHITE)
    logo.thumbnail((58, 58))
    b = io.BytesIO()
    logo.save(b, "PNG")
    b.seek(0)
    img = XLImage(b)
    img.anchor = "A2"
    ws.add_image(img)
    ws.row_dimensions[1].height = 8
    ws["B2"] = t("title", lang)
    ws["B2"].font = Font(bold=True, size=20, color="FFFFFF")
    ws["B3"] = f"{d['org']} · {season} · {t('generated', lang, d=d['generated'])}"
    ws["B3"].font = Font(size=10, color="FFFFFF")
    ws.row_dimensions[2].height = 30

    # the season at a glance
    r = 6
    ws.cell(row=r, column=2, value=t("at_a_glance", lang)).font = Font(bold=True, size=14, color=_hex(tx.INK))
    saved_txt = " · ".join(f"{x['name']}: {tx.n(x['saved'], 0, sign=True)} {tx.unit(x['quantity_unit'] or '', lang)}"
                           + (f" ({tx.n(x['money'], 0, sign=True)} {x['currency']})" if x["money"] else "") for x in tot["inputs_saved"]) or t("no_rx", lang)
    kpis = [
        (t("production", lang), tot["production_t"], "#,##0", tx.unit("t", lang), t("harvested_of", lang, h=tot["harvested_fields"], n=tot["fields"], a=tx.n(tot["harvested_ha"], 0))),
        (t("avg_yield", lang), tot["mean_t_ha"], "0.00", tx.unit("t/ha", lang), t("across_harvested", lang)),
        (t("input_saved", lang), saved_txt, None, "", t("vs_uniform", lang)),
        (t("vra_earned", lang), tot["vra_gain"], "+#,##0;-#,##0;0", cur,
         t("per_ha", lang, v=f"{tx.n(tot['vra_gain_ha'], 0, sign=True)} {cur}") if tot["vra_gain"] is not None else t("needs_trial", lang)),
    ]
    for i, (label, value, fmt, unit_, sub) in enumerate(kpis):
        rr = r + 1 + i
        ws.cell(row=rr, column=2, value=label).font = Font(color=_hex(tx.MUTED), size=10)
        c = ws.cell(row=rr, column=3, value=value if value is not None else "—")
        c.font = Font(bold=True, size=14 if fmt else 10, color=_hex(tx.GREEN) if label == t("vra_earned", lang) and isinstance(value, (int, float)) and value >= 0 else _hex(tx.INK))
        if fmt and isinstance(value, (int, float)):
            c.number_format = fmt
        c.alignment = Alignment(wrap_text=not fmt, vertical="center")
        ws.cell(row=rr, column=4, value=unit_).font = Font(color=_hex(tx.MUTED))
        ws.cell(row=rr, column=6, value=sub).font = Font(color=_hex(tx.MUTED), size=9)
        for col in range(2, 7):
            ws.cell(row=rr, column=col).border = Border(bottom=THIN)
        ws.row_dimensions[rr].height = 24

    # results by field
    r += 7
    ws.cell(row=r, column=2, value=t("field_results", lang)).font = Font(bold=True, size=14)
    r += 1
    _head(ws, r, ["", t("col_field", lang), t("col_crop", lang), t("col_area", lang), t("col_yield", lang), t("col_result", lang)], rtl)
    for f in d["fields"]:
        r += 1
        h = f["harvest"]
        vals = ["●", f["name"], tx.crop(f["crop"], lang) or "—", f["area_ha"], h["mean_t_ha"] if h else "—", tx.message(f, lang)]
        for i, v in enumerate(vals, 1):
            c = ws.cell(row=r, column=i, value=v)
            c.border = Border(bottom=THIN)
            c.alignment = Alignment(vertical="center", wrap_text=i == 6)
        ws.cell(row=r, column=1).font = Font(color=STATUS_FONT[f["status"]], size=14)
        ws.cell(row=r, column=6).fill = STATUS_FILL[f["status"]]
        ws.cell(row=r, column=6).font = Font(color=STATUS_FONT[f["status"]] if f["status"] != "nodata" else _hex(tx.INK), bold=f["status"] != "nodata")
        ws.cell(row=r, column=4).number_format = "0.0"
        ws.cell(row=r, column=5).number_format = "0.00"
        ws.row_dimensions[r].height = 22

    # next season
    r += 2
    ws.cell(row=r, column=2, value=t("next_season", lang)).font = Font(bold=True, size=14, color=_hex(tx.GREEN))
    acts = [tx.action_text(a, lang) for a in d["actions"]] or [t("act_none", lang)]
    for i, a in enumerate(acts, 1):
        r += 1
        ws.cell(row=r, column=1, value=i).font = Font(bold=True, color=_hex(tx.GREEN))
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=6)
        c = ws.cell(row=r, column=2, value=a)
        c.alignment = Alignment(wrap_text=True, vertical="center")
        for col in range(1, 7):
            ws.cell(row=r, column=col).fill = FILL["GREEN_BG"]
        ws.row_dimensions[r].height = 22
    r += 2
    work = t("ops_done", lang, n=tot["operations_total"]) + (" · " + t("machine_hours", lang, h=tx.n(tot["machine_hours"], 0), a=tx.n(tot["machine_ha"], 0))
                                                             if tot["machine_hours"] else "")
    ws.cell(row=r, column=2, value=t("activity", lang)).font = Font(bold=True, size=12)
    ws.cell(row=r + 1, column=2, value=work)
    pr = ", ".join(f"{tx.crop(k.title(), lang)} {tx.n(v, 0)}" for k, v in (d.get("prices") or {}).items())
    ws.cell(row=r + 3, column=2, value=t("prices_used", lang, p=pr) if pr else t("no_prices", lang)).font = Font(color=_hex(tx.MUTED), size=9)
    ws.page_setup.orientation = "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.print_options.horizontalCentered = True
    ws.page_margins.left = ws.page_margins.right = 0.4

    # fields (every number, filterable)
    head = [t("col_field", lang), t("col_crop", lang), t("col_area", lang), t("col_harvest", lang), t("col_yield", lang), t("col_expected", lang),
            t("col_vs_expected", lang), t("col_production", lang), t("col_rx", lang), t("col_input_vs_uniform", lang),
            t("col_trial", lang), t("col_vra", lang), t("col_status", lang), t("col_message", lang)]
    ws2 = _sheet(wb, t("fields_sheet", lang), rtl, [20, 16, 10, 13, 11, 12, 8, 12, 26, 14, 11, 14, 10, 48])
    _head(ws2, 1, head, rtl)
    rows = []
    for f in d["fields"]:
        h = f["harvest"] or {}
        e = f["economics"]
        pr0 = (f["rx"] or {}).get("products") or [{}]
        rows.append([f["name"], tx.crop(f["crop"], lang), f["area_ha"], h.get("date"), h.get("mean_t_ha"), f["expected_t_ha"], h.get("vs_expected_pct"),
                     h.get("total_t"), (f["rx"] or {}).get("name") or t("uniform", lang).split(" —")[0],
                     (round(-pr0[0]["difference_pct"], 1) or 0.0) if f["rx"] and pr0[0].get("difference_pct") is not None else None,
                     (f["trial"] or {}).get("diff_t_ha"), e["totals"]["vra_gain_ha"] if e else None, t(f"status_{f['status']}", lang), tx.message(f, lang)])
    _rows(ws2, 2, rows, {3: "0.0", 5: "0.00", 6: "0.00", 7: "+0.0;-0.0;0", 8: "#,##0", 10: "+0.0;-0.0;0", 11: "+0.00;-0.00;0", 12: "+#,##0;-#,##0;0"})
    for i, f in enumerate(d["fields"], 2):
        ws2.cell(row=i, column=13).fill = STATUS_FILL[f["status"]]
        ws2.cell(row=i, column=13).font = Font(bold=True, color=STATUS_FONT[f["status"]])
    ws2.freeze_panes = "B2"
    ws2.auto_filter.ref = f"A1:{get_column_letter(len(head))}{max(2, len(rows) + 1)}"

    # zones
    zh = [t("col_field", lang), t("col_zone", lang), t("col_area", lang), t("col_yield", lang), t("col_vs_field", lang), t("col_rate", lang), "",
          t("col_margin", lang), t("col_trial", lang), t("col_next", lang), t("col_reason", lang)]
    ws3 = _sheet(wb, t("zones_sheet", lang), rtl, [20, 9, 10, 11, 10, 10, 10, 14, 11, 20, 60])
    _head(ws3, 1, zh, rtl)
    zrows = []
    for f in d["fields"]:
        e = f["economics"]
        ez = {z["zone_class"]: z for z in (e["zones"] if e else [])}
        u = e["product"]["unit"] if e else ""
        for z in f["zones"]:
            x = ez.get(z["zone_class"])
            zrows.append([f["name"], z["zone_class"], z["area_ha"], z["mean_t_ha"], z.get("vs_field_pct"), x["rate"] if x else None, tx.unit(u, lang) if x else "",
                          x["margin_ha"] if x else None, (x["trial"] or {}).get("d_yield_t_ha") if x else None,
                          tx.advice_text(x["advice"], u, lang) if x else "", tx.reason(x["advice"]["reason"], lang) if x else ""])
    _rows(ws3, 2, zrows, {3: "0.0", 4: "0.00", 5: "+0;-0;0", 6: "#,##0", 8: "#,##0", 9: "+0.00;-0.00;0"})
    ws3.freeze_panes = "C2"
    ws3.auto_filter.ref = f"A1:{get_column_letter(len(zh))}{max(2, len(zrows) + 1)}"

    # next season
    ws4 = _sheet(wb, t("actions_sheet", lang), rtl, [5, 90])
    _head(ws4, 1, ["#", t("col_action", lang)], rtl)
    _rows(ws4, 2, [[i, a] for i, a in enumerate(acts, 1)])

    for s_ in wb.worksheets:
        s_.sheet_properties.tabColor = _hex(tx.BRAND)
        if s_ is not ws:
            s_.page_setup.orientation = "landscape"
            s_.page_setup.paperSize = s_.PAPERSIZE_A4
            s_.sheet_properties.pageSetUpPr.fitToPage = True
            s_.page_setup.fitToWidth, s_.page_setup.fitToHeight = 1, 0
            s_.print_title_rows = "1:1"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

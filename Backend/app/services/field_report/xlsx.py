"""Field report — Excel: a summary sheet in the report's order (with a live vigour chart), then the numbers by date, zone and operation."""
from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.chart import LineChart, Reference
from openpyxl.styles import Border

from app.services.field_report.texts import t
from app.services.field_report.view import build
from app.services.season_report import texts as tx
from app.services.season_report.xlsx import STATUS_FILL, STATUS_FONT, THIN, F, Sheet, _data_sheet, _fill, _hex, _lines, band, print_setup

STATUS_FILL = {**STATUS_FILL, "alert": _fill(tx.RED_BG)}
STATUS_FONT = {**STATUS_FONT, "alert": _hex(tx.RED)}
OP_STATUS = {"done": "good", "in_progress": "watch", "planned": "nodata", "cancelled": "nodata"}


def render(d: dict, lang: str = "en") -> bytes:
    v = build(d, lang)
    rtl = v["rtl"]
    wb = Workbook()
    ws = wb.active
    ws.title = t("summary_sheet", lang)[:31]
    s = Sheet(ws, rtl)
    band(s, v["title"], v["subtitle"])

    # ---- field name, verdict, one sentence
    s.r = 6
    s.merge(2, 5, v["field"], F(18, True))
    s.merge(6, 6, v["status_label"], F(10, True, "#" + STATUS_FONT[v["status"]]), STATUS_FILL[v["status"]], s.al("center"))
    s.height(30)
    s.r += 1
    s.merge(2, 7, v["meta"], F(9, False, tx.MUTED))
    s.r += 1
    s.merge(2, 7, v["lead"], F(11, True, "#" + STATUS_FONT[v["status"]] if v["status"] != "nodata" else tx.INK), align=s.al(wrap=True))
    s.height(max(20, 16 * _lines(v["lead"], 100) + 4))

    # ---- the field today
    s.section(v["h"]["at_a_glance"])
    s.tile_rows(v["tiles"])

    # ---- vigour by date (data sheet) + a live chart on the summary
    head = [t("col_date", lang), t("col_mean", lang), t("col_p10", lang), t("col_p90", lang), t("col_cover", lang), t("col_flag", lang)]
    flagged = {a["date"] for a in d["anomalies"]}
    srows = [[tx.date(p["date"], lang), p["mean"], p.get("p10"), p.get("p90"), round(p["valid_fraction"] * 100), t("drop", lang) if p["date"] in flagged else ""]
             for p in d["ndvi"] if p.get("mean") is not None]
    ws2 = _data_sheet(wb, t("series_sheet", lang), rtl, head, srows, [16, 12, 13, 13, 14, 14],
                      {2: "0.00", 3: "0.00", 4: "0.00", 5: "0"}, {2, 3, 4, 5, 6}, "B2")
    for i, row in enumerate(srows, 2):
        if row[5]:
            ws2.cell(row=i, column=6).font = F(10, True, tx.AMBER)
    if len(srows) >= 2:
        s.section(v["h"]["chart_title"])
        ch = LineChart()
        ch.height, ch.width = 7.5, 21
        ch.legend.position = "b"
        ch.y_axis.scaling.min, ch.y_axis.scaling.max = 0, 1
        ch.y_axis.majorGridlines = None
        ch.y_axis.number_format = "0.0"
        data = Reference(ws2, min_col=2, max_col=4, min_row=1, max_row=len(srows) + 1)
        ch.add_data(data, titles_from_data=True)
        ch.set_categories(Reference(ws2, min_col=1, min_row=2, max_row=len(srows) + 1))
        for ser, (col, w, dash) in zip(ch.series, (("039855", 28000, None), ("F79009", 12000, "dash"), ("12B76A", 12000, "dash")), strict=False):
            ser.graphicalProperties.line.solidFill = col
            ser.graphicalProperties.line.width = w
            if dash:
                ser.graphicalProperties.line.dashStyle = dash
            ser.smooth = False
        s.r += 1
        ws.add_chart(ch, f"B{s.r}")
        s.r += 14

    # ---- what to do
    s.section(v["h"]["todo"])
    for x in v["todo"] or [{"status": "good", "label": "", "text": v["h"]["todo_none"]}]:
        s.r += 1
        s.put(2, x["label"], F(9.5, True, "#" + STATUS_FONT[x["status"]]), STATUS_FILL[x["status"]], s.al("center"))
        s.merge(3, 7, x["text"], F(10.5), align=s.al(wrap=True))
        for col in range(2, 8):
            ws.cell(row=s.r, column=col).border = Border(bottom=THIN)
        s.height(max(22, 15 * _lines(x["text"], 100) + 6))

    # ---- zones
    s.section(v["h"]["zones"])
    if v["zones"]:
        cz = v["cols_zones"]
        cols = [(2, 3), (4, 4), (5, 5), (6, 6), (7, 7)][:len(cz)]
        s.head([(a, b, h) for (a, b), h in zip(cols, cz, strict=True)], center={4, 5, 6, 7})
        for z in v["zones"]:
            s.r += 1
            vals = [z["name"], z["area"], z["share"], z["level"], z["uniform"]][:len(cz)]
            for i, ((a, b), val) in enumerate(zip(cols, vals, strict=True)):
                s.merge(a, b, val, F(10, i == 0), align=s.al("center" if i else None))
            for col in range(2, 8):
                ws.cell(row=s.r, column=col).border = Border(bottom=THIN)
            s.height(20)
    else:
        s.r += 1
        s.merge(2, 7, v["h"]["zones_none"], F(10), align=s.al(wrap=True))
        s.height(30)

    # ---- soil
    if v["soil"]:
        s.section(v["h"]["soil"])
        s.tile_rows(v["soil"])

    # ---- operations
    s.section(v["h"]["ops"])
    if v["ops"]:
        co = v["cols_ops"]
        s.head([(2, 2, co[0]), (3, 3, co[1]), (4, 4, co[2]), (5, 5, co[3]), (6, 6, co[5]), (7, 7, co[4])], center={4, 5, 6})
        for o in v["ops"]:
            s.r += 1
            st_ = OP_STATUS.get(o["status"], "nodata")
            s.put(2, o["date"])
            s.put(3, o["kind"], F(10, True))
            s.put(4, o["status_label"], F(9.5, True, "#" + STATUS_FONT[st_]), STATUS_FILL[st_], s.al("center"))
            s.put(5, o["area"], align=s.al("center"))
            s.put(6, o["cost"], align=s.al("center"))
            s.put(7, o["inputs"], align=s.al(wrap=True))
            for col in range(2, 8):
                ws.cell(row=s.r, column=col).border = Border(bottom=THIN)
            s.height(max(20, 15 * _lines(o["inputs"], 48) + 5))
    else:
        s.r += 1
        s.merge(2, 7, v["h"]["ops_none"], F(10))

    # ---- how to read
    s.section(v["h"]["how_to_read"])
    for n_ in v["notes"]:
        s.r += 1
        s.merge(2, 7, f"•  {n_}", F(9, False, tx.MUTED), align=s.al(wrap=True))
        s.height(max(16, 13 * _lines(n_, 120) + 3))

    # ---- data sheets: zones and operations
    if d["zones"]:
        total = sum(z["area_ha"] for z in d["zones"]) or 1
        _data_sheet(wb, t("zones_sheet", lang), rtl, [t("col_zone", lang), t("col_area", lang), t("col_share", lang) + ", %", t("col_level", lang),
                                                      t("col_uniform", lang) + ", %"],
                    [[z["zone_class"], z["area_ha"], round(z["area_ha"] / total * 100, 1), z["mean_value"], z.get("homogeneity_pct")] for z in d["zones"]],
                    [10, 14, 12, 26, 16], {2: "0.0", 3: "0.0", 4: "0.00", 5: "0"}, {1, 2, 3, 4, 5}, "B2")
    if d["operations"]:
        _data_sheet(wb, t("ops_sheet", lang), rtl, v["cols_ops"],
                    [[o["date"], o["kind"], o["status_label"], o["area"], o["inputs"], o["cost"]] for o in v["ops"]],
                    [16, 16, 14, 12, 50, 16], {}, {3, 4, 6}, "B2")
    print_setup(wb, ws, v["footer"], lang)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

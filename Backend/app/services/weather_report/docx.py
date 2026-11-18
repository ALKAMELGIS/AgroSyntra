"""Weather report — Word: the PDF's layout and wording, editable."""

from __future__ import annotations

from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

from app.services.season_report import texts as tx
from app.services.season_report.docx import PAGE_W, STATUS_HEX, TILE_BG, Doc, _borders, _cell_margins, _footer, _shade, band, picture
from app.services.weather_report.view import build

STATUS_HEX = {**STATUS_HEX, "alert": (tx.RED, tx.RED_BG)}


def _lines_only(tb):
    tb._tbl.tblPr.remove(tb._tbl.tblPr.find(qn("w:tblBorders")))
    _borders(tb, {"insideH": (tx.LINE, 4), "bottom": (tx.LINE, 4)})


def render(d: dict, lang: str = "en") -> bytes:
    v = build(d, lang)
    doc = Doc(lang)
    _footer(doc, v, lang)
    band(doc, v["title"], v["subtitle"])

    doc.para(doc.d, v["field"], 20, True, before=14)
    doc.para(doc.d, v["meta"], 8.5, False, tx.MUTED, after=6)
    doc.para(doc.d, v["lead"], 11.5, True, after=4)

    # ---- at a glance
    doc.section(v["h"]["summary"])
    doc.tiles(doc.d, v["tiles"][:3], PAGE_W, size=15)
    doc.para(doc.d, "", after=2)
    doc.tiles(doc.d, v["tiles"][3:], PAGE_W, size=15)

    # ---- days that matter
    doc.section(v["h"]["counts"])
    half = (PAGE_W - 8) / 2
    nrows = (len(v["counts"]) + 1) // 2
    tb = doc.table(doc.d, nrows, 5, [half - 16, 16, 8, half - 16, 16])
    _cell_margins(tb, 1.4, 1.6)
    _lines_only(tb)
    for i, (label, count, status) in enumerate(v["counts"]):
        row, col = divmod(i, 2)
        cells = tb.rows[row].cells
        lc, nc = cells[col * 3], cells[col * 3 + 1]
        doc.cell(lc, label, 9.5)
        doc.cell(nc, str(count), 10, True, STATUS_HEX[status][0] if count else tx.MUTED, align=WD_ALIGN_PARAGRAPH.CENTER)

    # ---- advice
    doc.section(v["h"]["advice"])
    for grp in v["advice"]:
        doc.para(doc.d, grp["topic"], 11, True, before=8, after=3)
        tb = doc.table(doc.d, len(grp["items"]), 2, [24, PAGE_W - 24])
        _cell_margins(tb, 1.6, 2.2)
        tb._tbl.tblPr.remove(tb._tbl.tblPr.find(qn("w:tblBorders")))
        _borders(tb, {"insideH": (tx.LINE, 4)})
        for i, x in enumerate(grp["items"]):
            lc, tc = tb.rows[i].cells
            colr, bg = STATUS_HEX[x["status"]]
            _shade(lc, bg)
            lc.vertical_alignment = tc.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            doc.cell(lc, x["label"], 8.5, True, colr, align=WD_ALIGN_PARAGRAPH.CENTER)
            doc.cell(tc, x["text"], 9.5)

    # ---- elements
    doc.section(v["h"]["elements"])
    for b in v["blocks"]:
        doc.para(doc.d, b["title"], 11, True, before=10)
        doc.para(doc.d, b["what"], 8.5, False, tx.MUTED, after=3)
        if b["chart"]:
            picture(doc.d, b["chart"], PAGE_W)
            if b["figures"]:
                p = doc.para(doc.d, "", after=4)
                for j, (k, val) in enumerate(b["figures"]):
                    doc.run(p, ("   ·   " if j else "") + f"{k}: ", 8.5, False, tx.MUTED)
                    doc.run(p, val, 8.5, True)
        else:
            doc.para(doc.d, v["h"]["no_chart"], 9.5)

    # ---- month by month
    if len(v["month_rows"]) >= 2:
        doc.section(v["h"]["months"])
        doc.grid(v["month_head"], v["month_rows"], [PAGE_W * x for x in (0.2, 0.14, 0.14, 0.12, 0.12, 0.13, 0.15)], num=set(range(1, 7)))

    # ---- how the numbers were made
    doc.para(doc.d, "", before=12)
    howto = doc.table(doc.d, 1, 1, [PAGE_W])
    _cell_margins(howto, 3, 4)
    hc = howto.rows[0].cells[0]
    _shade(hc, TILE_BG)
    doc.cell(hc, v["h"]["method"], 10, True, after=4)
    doc.bullets(hc, v["notes"])
    doc.para(doc.d, "")
    doc.d.core_properties.title = v["running"].replace(" · ", " — ")
    doc.d.core_properties.author = "AgroSyntra"
    return doc.save()

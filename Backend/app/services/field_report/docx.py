"""Field report — Word: same layout and wording as the PDF, editable, with a comment box for the agronomist."""
from __future__ import annotations

from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Mm

from app.services import index_classes
from app.services.field_report.view import build
from app.services.season_report import texts as tx
from app.services.season_report.docx import PAGE_W, STATUS_HEX, TILE_BG, Doc, _borders, _cell_margins, _footer, _shade, band, picture

STATUS_HEX = {**STATUS_HEX, "alert": (tx.RED, tx.RED_BG)}
OP_STATUS = {"done": "good", "in_progress": "watch", "planned": "nodata", "cancelled": "nodata"}


def render(d: dict, lang: str = "en") -> bytes:
    v = build(d, lang)
    doc = Doc(lang)
    _footer(doc, v, lang)
    band(doc, v["title"], v["subtitle"])

    # ---- field name, verdict, one sentence
    col, _bg = STATUS_HEX[v["status"]]
    hp = doc.para(doc.d, "", before=14)
    doc.run(hp, v["field"] + "    ", 20, True)
    doc.run(hp, v["status_label"], 11, True, col)
    doc.para(doc.d, v["meta"], 8.5, False, tx.MUTED, after=6)
    doc.para(doc.d, v["lead"], 11.5, True, col if v["status"] != "nodata" else tx.INK, after=4)

    # ---- the field today
    doc.section(v["h"]["at_a_glance"])
    doc.tiles(doc.d, v["tiles"], PAGE_W, size=16)

    # ---- crop condition
    if v["chart"] or v["latest_image"]:
        doc.section(v["h"]["condition"])
        img_w = 58 if v["latest_image"] else 0
        if img_w and v["chart"]:
            two = doc.table(doc.d, 1, 3, [img_w, 5, PAGE_W - img_w - 5])
            _cell_margins(two, 0, 0)
            left, _sp, right = two.rows[0].cells
        else:
            left = right = doc.d
        if v["latest_image"]:
            target = left
            doc.para(target, v["latest_caption"], 8, True, tx.MUTED, after=2)
            picture(target, v["latest_image"], img_w, 60)
            lp = doc.para(target, "", before=2)
            doc.run(lp, v["legend"]["weak"] + "  ", 8, False, tx.MUTED)
            for c_ in index_classes.legend_colors("ndvi"):
                doc.run(lp, "█", 8, False, c_)
            doc.run(lp, "  " + v["legend"]["strong"], 8, False, tx.MUTED)
        if v["chart"]:
            doc.para(right, v["h"]["chart_title"], 8, True, tx.MUTED, after=2)
            picture(right, v["chart"], PAGE_W - img_w - 5 if img_w else PAGE_W)
            doc.para(right, v["chart_key"], 7.5, False, tx.MUTED, before=2)
        if img_w and v["chart"]:
            for c in (left, right):
                first = c.paragraphs[0]
                if not first.text and not first.runs:
                    first._p.getparent().remove(first._p)

    # ---- what to do
    doc.section(v["h"]["todo"])
    if v["todo"]:
        tb = doc.table(doc.d, len(v["todo"]), 2, [26, PAGE_W - 26])
        _cell_margins(tb, 1.8, 2.2)
        tb._tbl.tblPr.remove(tb._tbl.tblPr.find(qn("w:tblBorders")))
        _borders(tb, {"insideH": (tx.LINE, 4)})
        for i, x in enumerate(v["todo"]):
            lc, tc = tb.rows[i].cells
            colr, bg = STATUS_HEX[x["status"]]
            _shade(lc, bg)
            lc.vertical_alignment = tc.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            doc.cell(lc, x["label"], 8.5, True, colr, align=WD_ALIGN_PARAGRAPH.CENTER)
            doc.cell(tc, x["text"], 10)
    else:
        doc.para(doc.d, v["h"]["todo_none"], 10)

    # ---- zones
    doc.section(v["h"]["zones"])
    if v["zones"]:
        nc = len(v["cols_zones"])
        rows = [[z["name"], z["area"], z["share"], z["level"], z["uniform"]][:nc] for z in v["zones"]]
        if v["zone_image"]:
            two = doc.table(doc.d, 1, 3, [50, 5, PAGE_W - 55])
            _cell_margins(two, 0, 0)
            left, _sp, right = two.rows[0].cells
            picture(left, v["zone_image"], 48, 55)
            left.paragraphs[0]._p.getparent().remove(left.paragraphs[0]._p)
            tw = PAGE_W - 55
            widths = [tw * x for x in ([0.34, 0.17, 0.13, 0.19, 0.17] if nc == 5 else [0.36, 0.18, 0.16, 0.30])]
            doc.grid(v["cols_zones"], rows, widths, num=set(range(1, nc)), container=right)
            right.paragraphs[0]._p.getparent().remove(right.paragraphs[0]._p)
            right.add_paragraph()
        else:
            widths = [PAGE_W * x for x in ([0.34, 0.17, 0.13, 0.19, 0.17] if nc == 5 else [0.36, 0.18, 0.16, 0.30])]
            doc.grid(v["cols_zones"], rows, widths, num=set(range(1, nc)))
    else:
        doc.para(doc.d, v["h"]["zones_none"], 10)

    # ---- soil
    if v["soil"]:
        doc.section(v["h"]["soil"])
        doc.tiles(doc.d, v["soil"], PAGE_W, size=15)

    # ---- operations
    doc.section(v["h"]["ops"])
    if v["ops"]:
        rows = [[o["date"], o["kind"], (o["status_label"], STATUS_HEX[OP_STATUS.get(o["status"], "nodata")][0], True), o["area"], o["inputs"], o["cost"]]
                for o in v["ops"]]
        tb = doc.grid(v["cols_ops"], rows, [26, 26, 22, 17, PAGE_W - 117, 26], num={2, 3, 5}, bold=1)
        for i, o in enumerate(v["ops"], 1):
            _shade(tb.rows[i].cells[2], STATUS_HEX[OP_STATUS.get(o["status"], "nodata")][1])
    else:
        doc.para(doc.d, v["h"]["ops_none"], 10)

    # ---- comment box + how to read
    doc.para(doc.d, v["h"]["comment"] + ":", 9, True, tx.MUTED, before=14, after=3)
    note = doc.table(doc.d, 1, 1, [PAGE_W])
    note._tbl.tblPr.remove(note._tbl.tblPr.find(qn("w:tblBorders")))
    _borders(note, {e_: (tx.LINE, 6) for e_ in ("top", "left", "bottom", "right")})
    note.rows[0].height = Mm(26)
    doc.para(doc.d, "", before=12)
    howto = doc.table(doc.d, 1, 1, [PAGE_W])
    _cell_margins(howto, 3, 4)
    hc = howto.rows[0].cells[0]
    _shade(hc, TILE_BG)
    doc.cell(hc, v["h"]["how_to_read"], 10, True, after=4)
    doc.bullets(hc, v["notes"])
    doc.para(doc.d, "")
    doc.d.core_properties.title = v["running"].replace(" · ", " — ")
    doc.d.core_properties.author = "AgroSyntra"
    return doc.save()

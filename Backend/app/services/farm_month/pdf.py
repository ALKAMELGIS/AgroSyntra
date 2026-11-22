"""Farm month — A4: the month in four figures, every field ranked with its reason, the month's weather against normal."""

from __future__ import annotations

import io

from reportlab.graphics.shapes import Circle, Drawing
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Spacer, Table, TableStyle

from app.services.farm_month.view import build
from app.services.season_report.pdf import CW, STATUS, TILE_BG, C, R, _register, _row_of_tiles, _section, _styles, _table, branded_doc
from app.services.weekly_brief.view import ltr


def _dot(status: str) -> Drawing:
    d = Drawing(8, 8)
    d.add(Circle(4, 4, 3.4, fillColor=STATUS[status][0], strokeColor=None))
    return d


def render(d: dict, lang: str = "en") -> bytes:
    _register()
    v = build(d, lang)
    r = R(lang)
    st = _styles(r.rtl)
    ar = r.rtl
    buf = io.BytesIO()
    doc = branded_doc(buf, r, v["title"], v["subtitle"], v["running"], v["footer"])
    col = STATUS[v["status"]][0]
    story: list = [r.P(v["lead"], ParagraphStyle("lead", parent=st["lead"], textColor=col if v["status"] != "good" else C["INK"]), CW), Spacer(1, 4 * mm)]
    story.append(_row_of_tiles(r, st, v["kpis"], CW, size=17))

    story += _section(r, st, v["h"]["fields"])
    widths = [6 * mm, 30 * mm, 24 * mm, 24 * mm, 27 * mm, 14 * mm, 20 * mm]
    widths.append(CW - sum(widths))
    why = ParagraphStyle("why", parent=st["cell"], fontSize=8.2, leading=11)
    rows = []
    for x in v["rows"]:
        rows.append(
            [
                _dot(x["status"]),
                x["name"],
                x["crop_label"],
                ltr(x["ndvi_text"]) if ar else x["ndvi_text"],
                x["water_text"],
                x["alerts_text"],
                ltr(x["work_text"]) if ar else x["work_text"],
                r.P(x["why"], why, widths[-1] - 10),
            ]
        )
    head = ["", v["h"]["col_field"], v["h"]["col_crop"], v["h"]["col_ndvi"], v["h"]["col_water"], v["h"]["col_alerts"], v["h"]["col_work"], v["h"]["col_why"]]
    story.append(_table(r, st, head, rows, widths, num={0, 3, 5, 6}, bold=1))

    story += _section(r, st, v["h"]["weather"])
    story += [r.P(v["weather"], st["body"], CW), Spacer(1, 6 * mm)]
    rule = Table([[""]], colWidths=[CW], rowHeights=[1])
    rule.setStyle(TableStyle([("LINEABOVE", (0, 0), (-1, -1), 0.4, C["LINE"])]))
    story += [rule, Spacer(1, 2), r.P(v["sources"], st["small"], CW)]
    story += _maps_page(r, st, v, lang)
    doc.build(story)
    return buf.getvalue()


MAPS_T = {
    "h": {"en": "Every field on the map · NDVI", "ar": "كل حقل على الخريطة · NDVI"},
    "note": {
        "en": "The clear NDVI image nearest the month's end, fields in the order of the table: the ones that need you first.",
        "ar": "أقرب صورة NDVI صافية من نهاية الشهر، والحقول بترتيب الجدول: الأحوج إليك أولًا.",
    },
}


def _pad(left: float, right: float, top: float, bottom: float) -> list:
    a = ((0, 0), (-1, -1))
    return [("LEFTPADDING", *a, left), ("RIGHTPADDING", *a, right), ("TOPPADDING", *a, top), ("BOTTOMPADDING", *a, bottom)]


def _maps_page(r, st, v: dict, lang: str) -> list:
    """Page 2: a thumbnail per field (its NDVI picture), four to a row, with name, value and the status dot."""
    from reportlab.platypus import PageBreak

    from app.services.report_blocks import _img
    from app.services.season_report import texts as stx

    tiles = [x for x in v["rows"] if (x.get("ndvi_end") or {}).get("png")][:16]
    if not tiles:
        return []
    per, gap = 4, 4 * mm
    w = (CW - gap * (per - 1)) / per
    cap = ParagraphStyle("mcap", parent=st["small"], fontName="Plex-SB", textColor=C["INK"], fontSize=8.2, leading=10.5)
    sub = ParagraphStyle("msub", parent=st["small"], fontSize=7.2, leading=9.5)
    cells = []
    for x in tiles:
        e = x["ndvi_end"]
        img = Table([[_img(e["png"], w - 8, w - 8)]], colWidths=[w], rowHeights=[w])
        img.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("BACKGROUND", (0, 0), (-1, -1), TILE_BG)]))
        name = Table([r.row([_dot(x["status"]), r.P(x["name"], cap, w - 6 * mm)])], colWidths=r.row([5 * mm, w - 5 * mm]))
        name.setStyle(
            TableStyle(
                [("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]
            )
        )
        line = f"{stx.date(e.get('map_date') or e['date'], lang)} · {x['ndvi_text']}"
        cells.append([img, name, r.P(ltr(line) if r.rtl else line, sub, w)])
    grid_rows = []
    for i in range(0, len(cells), per):
        chunk = cells[i : i + per] + [""] * (per - len(cells[i : i + per]))
        row = []
        for j, c in enumerate(chunk):
            row.append(c)
            if j < per - 1:
                row.append("")
        grid_rows.append(r.row(row))
    widths = []
    for j in range(per):
        widths.append(w)
        if j < per - 1:
            widths.append(gap)
    g = Table(grid_rows, colWidths=widths)
    g.setStyle(
        TableStyle(
            [("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 10)]
        )
    )
    tx = lambda k: MAPS_T[k].get(lang) or MAPS_T[k]["en"]  # noqa: E731
    return [PageBreak(), *_section(r, st, tx("h")), r.P(tx("note"), st["small"], CW), Spacer(1, 3 * mm), g]

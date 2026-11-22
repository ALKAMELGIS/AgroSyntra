"""Farm month — A4: the month in four figures, every field ranked with its reason, the month's weather against normal."""

from __future__ import annotations

import io

from reportlab.graphics.shapes import Circle, Drawing
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Spacer, Table, TableStyle

from app.services.farm_month.view import build
from app.services.season_report.pdf import CW, STATUS, C, R, _register, _row_of_tiles, _section, _styles, _table, branded_doc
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
    doc.build(story)
    return buf.getvalue()

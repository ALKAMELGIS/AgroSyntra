"""Weather report — PDF (A4), with the season and field reports' building blocks so all reports look like one family."""

from __future__ import annotations

import io

from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, KeepTogether, Spacer, Table, TableStyle

from app.services.season_report.pdf import CW, SECTION, STATUS, TILE_BG, C, R, _bullets, _canvas_class, _flat_png, _pill, _register, _row_of_tiles, _section, _styles, _table, branded_doc
from app.services.weather_report.view import build


def _image(png: bytes, w: float) -> Image:
    b, (iw, ih) = _flat_png(png)
    return Image(b, w, w * ih / iw)


def _plain(rows, widths, extra=()):
    tb = Table(rows, colWidths=widths)
    tb.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                *extra,
            ]
        )
    )
    return tb


def render(d: dict, lang: str = "en") -> bytes:
    _register()
    v = build(d, lang)
    r = R(lang)
    st = _styles(r.rtl)
    buf = io.BytesIO()
    doc = branded_doc(buf, r, v["title"], v["subtitle"], v["running"], v["footer"])
    story: list = []

    rule = Table([[""]], colWidths=[CW], rowHeights=[1])
    rule.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.6, C["LINE"])]))
    story += [r.P(v["field"], st["title"], CW), Spacer(1, 1), r.P(v["meta"], st["small"], CW), Spacer(1, 3 * mm), r.P(v["lead"], st["lead"], CW), Spacer(1, 3 * mm), rule]

    # ---- the period at a glance
    story += _section(r, st, v["h"]["summary"])
    story += [_row_of_tiles(r, st, v["tiles"][:3], CW, size=17), Spacer(1, 6), _row_of_tiles(r, st, v["tiles"][3:], CW, size=17)]

    # ---- days that matter: two columns of label · count
    half = (CW - 8 * mm) / 2
    rows = []
    for i in range(0, len(v["counts"]), 2):
        row: list = []
        for label, count, status in v["counts"][i : i + 2]:
            num = ParagraphStyle("cnt", parent=st["cellb"], alignment=1, textColor=STATUS[status][0] if count else C["MUTED"])
            row += [r.P(label, st["cell"], half - 18 * mm), r.P(str(count), num, 14 * mm), ""]
        rows.append(r.row(row[:5] + [""] * (5 - len(row[:5]))))
    tb = Table(rows, colWidths=r.row([half - 16 * mm, 16 * mm, 8 * mm, half - 16 * mm, 16 * mm]))
    ln = [(0, 1), (3, 4)] if not r.rtl else [(0, 1), (3, 4)]
    tb.setStyle(
        TableStyle(
            [
                *[("LINEBELOW", (x0, 0), (x1, -1), 0.4, C["LINE"]) for x0, x1 in ln],
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 4.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
                ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
            ]
        )
    )
    story.append(KeepTogether([*_section(r, st, v["h"]["counts"]), tb]))

    # ---- advice by topic
    story += _section(r, st, v["h"]["advice"])
    for grp in v["advice"]:
        rows = [r.row([_pill(r, x["label"], x["status"], min_w=18 * mm), r.P(x["text"], st["act"], CW - 32 * mm)]) for x in grp["items"]]
        tb = Table(rows, colWidths=r.row([26 * mm, CW - 26 * mm]))
        tb.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LINEBELOW", (0, 0), (-1, -2), 0.4, C["LINE"]),
                    ("TOPPADDING", (0, 0), (-1, -1), 4.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 2),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ]
            )
        )
        head = r.P(grp["topic"], ParagraphStyle("topic", parent=st["bodyb"], keepWithNext=1, spaceBefore=3 * mm, spaceAfter=2), CW)
        story += [head, tb]

    # ---- one block per element
    sec = _section(r, st, v["h"]["elements"])
    for i, b in enumerate(v["blocks"]):
        part: list = [Spacer(1, 4 * mm), r.P(b["title"], st["bodyb"], CW), r.P(b["what"], st["small"], CW), Spacer(1, 2)]
        if b["chart"]:
            part.append(_image(b["chart"], CW))
            if b["figures"]:
                fw = CW / len(b["figures"])
                part.append(
                    _plain(
                        [r.row([[r.P(k, st["small"], fw - 4), r.P(val, st["cellb"], fw - 4)] for k, val in b["figures"]])],
                        r.row([fw] * len(b["figures"])),
                        [("TOPPADDING", (0, 0), (-1, -1), 3), ("VALIGN", (0, 0), (-1, -1), "TOP")],
                    )
                )
        else:
            part.append(r.P(v["h"]["no_chart"], st["body"], CW))
        story.append(KeepTogether([*sec, *part] if i == 0 else part))  # the section title never ends a page alone

    # ---- month by month
    if len(v["month_rows"]) >= 2:
        widths = [CW * x for x in (0.2, 0.14, 0.14, 0.12, 0.12, 0.13, 0.15)]
        story.append(KeepTogether([*_section(r, st, v["h"]["months"]), _table(r, st, v["month_head"], v["month_rows"], widths, num=set(range(1, 7)))]))

    # ---- how the numbers were made
    note = Table([[r.P(v["h"]["method"], st["bodyb"], CW - 24)], [_bullets(r, st, v["notes"], width=CW - 20)]], colWidths=[CW])
    note.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), TILE_BG),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, 0), 8),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 8),
            ]
        )
    )
    story += [Spacer(1, SECTION + 2 * mm), KeepTogether([note])]
    doc.build(story, canvasmaker=_canvas_class(r, lang))
    return buf.getvalue()

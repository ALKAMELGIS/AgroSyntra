"""Field report — PDF (A4), built from the season report's building blocks so both reports look like one family."""

from __future__ import annotations

import io

from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, KeepTogether, Spacer, Table, TableStyle

from app.services import index_classes
from app.services.field_report.view import build
from app.services.season_report.pdf import (
    CW,
    SECTION,
    STATUS,
    TILE_BG,
    C,
    R,
    _bullets,
    _canvas_class,
    _flat_png,
    _pill,
    _ramp,
    _register,
    _row_of_tiles,
    _section,
    _styles,
    _table,
    branded_doc,
)

OP_STATUS = {"done": "good", "in_progress": "watch", "planned": "nodata", "cancelled": "nodata"}


def _image(png: bytes, w: float, max_h: float) -> Image:
    b, (iw, ih) = _flat_png(png)
    ratio = ih / iw
    h = min(w * ratio, max_h)
    return Image(b, h / ratio, h)


def _grid(r: R, cells: list, widths: list[float]) -> Table:
    tb = Table([r.row(cells)], colWidths=r.row(widths))
    tb.setStyle(
        TableStyle(
            [("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]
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

    # ---- field name, verdict, one sentence
    col, _bg = STATUS[v["status"]]
    head = Table([r.row([r.P(v["field"], st["title"], CW - 44 * mm), _pill(r, v["status_label"], v["status"], size=9, min_w=26 * mm)])], colWidths=r.row([CW - 40 * mm, 40 * mm]))
    head.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("ALIGN", (0 if r.rtl else 1, 0), (0 if r.rtl else 1, 0), "LEFT" if r.rtl else "RIGHT"),
            ]
        )
    )
    rule = Table([[""]], colWidths=[CW], rowHeights=[1])
    rule.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.6, C["LINE"])]))
    story += [
        head,
        Spacer(1, 1),
        r.P(v["meta"], st["small"], CW),
        Spacer(1, 3 * mm),
        r.P(v["lead"], ParagraphStyle("lead2", parent=st["lead"], textColor=col if v["status"] != "nodata" else C["INK"]), CW),
        Spacer(1, 3 * mm),
        rule,
    ]

    # ---- the field today
    story += _section(r, st, v["h"]["at_a_glance"])
    story.append(_row_of_tiles(r, st, v["tiles"], CW, size=18))

    # ---- crop condition: latest picture + season curve
    if v["chart"] or v["latest_image"]:
        story += _section(r, st, v["h"]["condition"])
        img_w = 58 * mm if v["latest_image"] else 0
        chart_w = CW - img_w - (6 * mm if img_w else 0)
        right: list = []
        if v["chart"]:
            right = [r.P(v["h"]["chart_title"], st["th"], chart_w), Spacer(1, 2), _image(v["chart"], chart_w, 70 * mm), Spacer(1, 2), r.P(v["chart_key"], st["small"], chart_w)]
        left: list = []
        if v["latest_image"]:
            lgd = Table(
                [r.row([r.P(v["legend"]["weak"], st["small"], 12 * mm), _ramp(30 * mm, reverse=r.rtl, ramp=index_classes.legend_colors("ndvi")), r.P(v["legend"]["strong"], st["small"], 12 * mm)])],
                colWidths=r.row([13 * mm, 32 * mm, 13 * mm]),
                hAlign=r.start,
            )
            lgd.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 1), ("RIGHTPADDING", (0, 0), (-1, -1), 1)]))
            left = [r.P(v["latest_caption"], st["th"], img_w), Spacer(1, 2), _image(v["latest_image"], img_w, 62 * mm), Spacer(1, 3), lgd]
        story.append(_grid(r, [left, right], [img_w + 6 * mm, chart_w]) if left and right else KeepTogether(left or right))

    # ---- what to do
    story += _section(r, st, v["h"]["todo"])
    if v["todo"]:
        rows = [r.row([_pill(r, x["label"], x["status"], min_w=20 * mm), r.P(x["text"], st["act"], CW - 34 * mm)]) for x in v["todo"]]
        tb = Table(rows, colWidths=r.row([28 * mm, CW - 28 * mm]))
        tb.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LINEBELOW", (0, 0), (-1, -2), 0.4, C["LINE"]),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 2),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ]
            )
        )
        story.append(tb)
    else:
        story.append(r.P(v["h"]["todo_none"], st["body"], CW))

    # ---- productivity zones
    zsec = _section(r, st, v["h"]["zones"])
    if v["zones"]:
        img_w = 52 * mm if v["zone_image"] else 0
        tw = CW - img_w - (6 * mm if img_w else 0)
        nc = len(v["cols_zones"])
        zw = [tw * x for x in ([0.34, 0.17, 0.13, 0.19, 0.17] if nc == 5 else [0.36, 0.18, 0.16, 0.30])]
        tb = _table(r, st, v["cols_zones"], [[z["name"], z["area"], z["share"], z["level"], z["uniform"]][:nc] for z in v["zones"]], zw, num=set(range(1, nc)))
        block = _grid(r, [[_image(v["zone_image"], img_w, 60 * mm)], [tb]], [img_w + 6 * mm, tw]) if img_w else tb
        story.append(KeepTogether([*zsec, block]))
    else:
        story.append(KeepTogether([*zsec, r.P(v["h"]["zones_none"], st["body"], CW)]))

    # ---- soil
    if v["soil"]:
        story.append(KeepTogether([*_section(r, st, v["h"]["soil"]), _row_of_tiles(r, st, v["soil"], CW, size=16)]))

    # ---- operations
    osec = _section(r, st, v["h"]["ops"])
    if v["ops"]:
        ow = [26 * mm, 26 * mm, 24 * mm, 18 * mm, CW - 120 * mm, 26 * mm]
        rows = [[o["date"], o["kind"], _pill(r, o["status_label"], OP_STATUS.get(o["status"], "nodata"), min_w=17 * mm), o["area"], o["inputs"], o["cost"]] for o in v["ops"]]
        tb = _table(r, st, v["cols_ops"], rows, ow, num={3, 5}, bold=1)
        story += [*osec, tb]
    else:
        story.append(KeepTogether([*osec, r.P(v["h"]["ops_none"], st["body"], CW)]))

    # ---- how to read
    note = Table([[r.P(v["h"]["how_to_read"], st["bodyb"], CW - 24)], [_bullets(r, st, v["notes"], width=CW - 20)]], colWidths=[CW])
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

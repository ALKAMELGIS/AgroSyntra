"""Weekly field brief — one A4 page: the verdict, this week's tasks, the field now, the latest image and the next 7 days.
Built from the season report's blocks so every AgroSyntra report looks like one family."""

from __future__ import annotations

import io

from reportlab.graphics.shapes import Drawing, Rect
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, PageBreak, Spacer, Table, TableStyle

from app.services import index_classes
from app.services.report_blocks import maps_section, zones_section
from app.services.season_report.pdf import CW, STATUS, TILE_BG, C, R, _badge, _flat_png, _pill, _ramp, _register, _row_of_tiles, _section, _styles, branded_doc
from app.services.season_report.texts import n
from app.services.weekly_brief.view import build, ltr

WATER = colors.HexColor("#1F6FB2")
TONE = {"water": WATER, "risk": C["RED"], "watch": C["AMBER"], "ok": C["GREEN"]}


def _flat(rows, widths, extra=()):
    tb = Table(rows, colWidths=widths)
    tb.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0), *extra]))
    return tb


def _spray_bar(hours: int, w: float) -> Drawing:
    d = Drawing(w, 4)
    d.add(Rect(0, 0, w, 3.2, rx=1.6, ry=1.6, fillColor=C["GREEN"] if hours >= 3 else C["LINE"], strokeColor=None))
    return d


def render(d: dict, lang: str = "en") -> bytes:
    _register()
    v = build(d, lang)
    r = R(lang)
    st = _styles(r.rtl)
    buf = io.BytesIO()
    doc = branded_doc(buf, r, v["title"], v["subtitle"], v["running"], v["footer"])
    story: list = []
    col, bg = STATUS[v["status"]]

    # ---- field and verdict
    head = Table([r.row([r.P(v["field"], st["title"], CW - 44 * mm), _pill(r, v["status_label"], v["status"], size=8.6, min_w=26 * mm)])], colWidths=r.row([CW - 46 * mm, 46 * mm]))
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
    hs = ParagraphStyle("vh", parent=st["lead"], fontName="Plex-B", fontSize=12.5, leading=16, textColor=col if v["status"] != "nodata" else C["INK"])
    verdict = Table([r.row(["", [r.P(v["headline"], hs, CW - 16 * mm), Spacer(1, 2), r.P(v["why"], st["body"], CW - 16 * mm)]])], colWidths=r.row([3, CW - 3]))
    verdict.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), bg),
                ("BACKGROUND", (1 if r.rtl else 0, 0), (1 if r.rtl else 0, 0), col),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("LEFTPADDING" if not r.rtl else "RIGHTPADDING", (1 if not r.rtl else 0, 0), (1 if not r.rtl else 0, 0), 11),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story += [head, Spacer(1, 1), r.P(v["meta"], st["small"], CW), Spacer(1, 4 * mm), verdict]

    # ---- this week
    story += _section(r, st, v["h"]["this_week"])
    when_st = ParagraphStyle("when", parent=st["small"], fontName="Plex-SB", textColor=C["INK"], fontSize=8.4, leading=11)
    why_st = ParagraphStyle("why", parent=st["small"], fontSize=8.2, leading=11.2)
    fig_st = ParagraphStyle("fig", parent=st["cellb"], alignment=TA_LEFT if r.rtl else TA_RIGHT)
    wb, ww, wf = 9 * mm, 24 * mm, 30 * mm
    wt = CW - wb - ww - wf
    rows = []
    for x in v["tasks"]:
        fs = ParagraphStyle("f", parent=fig_st, textColor=TONE.get(x["tone"] or "", C["MUTED"]))
        rows.append(r.row([_badge(x["n"]), r.P(x["when"], when_st, ww - 4), [r.P(x["text"], st["bodyb"], wt - 6), Spacer(1, 1), r.P(x["why"], why_st, wt - 6)], r.P(x["figure"] or " ", fs, wf - 2)]))
    tb = Table(rows, colWidths=r.row([wb, ww, wt, wf]))
    tb.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -1), 0.4, C["LINE"]),
                ("LINEABOVE", (0, 0), (-1, 0), 0.4, C["LINE"]),
                ("TOPPADDING", (0, 0), (-1, -1), 6.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6.5),
                ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
            ]
        )
    )
    story.append(tb)

    # ---- the field now
    story += _section(r, st, v["h"]["the_field"])
    story.append(_row_of_tiles(r, st, v["tiles"], CW, size=16))

    # ---- latest image | next 7 days
    img_w = 46 * mm
    gap = 7 * mm
    wx_w = CW - img_w - gap
    left: list = [r.P(v["image_caption"], st["th"], img_w), Spacer(1, 2)]
    if v["latest_image"]:
        b, (iw, ih) = _flat_png(v["latest_image"]["png"])
        h = min(img_w * ih / iw, 44 * mm)
        left += [Image(b, h * iw / ih, h), Spacer(1, 3)]
        lg = _flat(
            [r.row([r.P("−", st["small"], 6 * mm), _ramp(34 * mm, reverse=r.rtl, ramp=index_classes.legend_colors("ndvi")), r.P("+", st["small"], 6 * mm)])],
            r.row([6 * mm, 36 * mm, 6 * mm]),
            [("VALIGN", (0, 0), (-1, -1), "MIDDLE")],
        )
        lg.hAlign = r.start
        left.append(lg)
    right: list = [r.P(v["h"]["next7"], st["th"], wx_w), Spacer(1, 3)]
    wr = v["week_rows"]
    if wr:
        cw = wx_w / len(wr)
        c_st = ParagraphStyle("c", parent=st["num"], fontSize=8.2, leading=10.5)
        cb = ParagraphStyle("cb", parent=c_st, fontName="Plex-B", fontSize=10.5, leading=13)
        cm = ParagraphStyle("cm", parent=c_st, textColor=C["MUTED"], fontSize=7.6, leading=10)
        cw_ = ParagraphStyle("cw", parent=c_st, textColor=WATER)
        unit = "مم" if r.rtl else "mm"
        grid = [
            r.row([r.P(x["day"], ParagraphStyle("d", parent=c_st, fontName="Plex-SB"), cw - 2) for x in wr]),
            r.row([r.P(ltr(f"{n(x['tmax'], 0)}°"), cb, cw - 2) for x in wr]),
            r.row([r.P(ltr(f"{n(x['tmin'], 0)}°"), cm, cw - 2) for x in wr]),
            r.row([r.P(f"{n(x['rain'] or 0, 0)} {unit}", cw_ if (x["rain"] or 0) >= 1 else cm, cw - 2) for x in wr]),
            r.row([r.P(f"ET₀ {n(x['et0'], 1)}", cm, cw - 2) for x in wr]),
            r.row([_spray_bar(x["spray_hours"], cw - 8) for x in wr]),
        ]
        g = Table(grid, colWidths=[cw] * len(wr))
        g.setStyle(
            TableStyle(
                [
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 1),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 1),
                    ("TOPPADDING", (0, 0), (-1, -1), 1.6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 1.6),
                    ("BACKGROUND", (0, 0), (-1, -1), TILE_BG),
                    ("TOPPADDING", (0, 0), (-1, 0), 6),
                    ("BOTTOMPADDING", (0, -1), (-1, -1), 7),
                    ("LINEAFTER", (0, 0), (-2, -1), 2.5, colors.white),
                ]
            )
        )
        right += [g, Spacer(1, 4), r.P(v["h"]["legend"], st["small"], wx_w)]
    else:
        right.append(r.P(v["h"]["no_forecast"], st["small"], wx_w))
    story += [Spacer(1, 6 * mm), _flat([r.row([left, "", right])], r.row([img_w, gap, wx_w]), [("VALIGN", (0, 0), (-1, -1), "TOP")])]

    # ---- sources
    story += [Spacer(1, 4 * mm), _flat([[""]], [CW], [("LINEABOVE", (0, 0), (-1, -1), 0.4, C["LINE"])]), Spacer(1, 2), r.P(f"{v['h']['sources']}: {v['sources']}", st["small"], CW)]

    # ---- page 2: the maps of the same indices and the zones compared
    maps = d.get("maps") or {}
    page2 = maps_section(r, st, maps.get("index") or {}, lang) + zones_section(r, st, maps.get("zones"), lang)
    if page2:
        story += [PageBreak(), *page2]
    doc.build(story)
    return buf.getvalue()

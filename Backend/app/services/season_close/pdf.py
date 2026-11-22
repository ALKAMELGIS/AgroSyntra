"""Season close as A4: the verdict and three changes first, then the comparisons, the canopy, what went in and the
zones that held; the same rows as Excel."""

from __future__ import annotations

import io
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from reportlab.graphics.shapes import Circle, Drawing, Line, PolyLine, Rect, String
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Spacer, Table, TableStyle

from app.services.records.pdf import _verdict
from app.services.report_blocks import zones_section
from app.services.season_close.view import build
from app.services.season_report import texts as stx
from app.services.season_report.pdf import CW, C, R, _register, _row_of_tiles, _section, _styles, _table, branded_doc

n = stx.n
GREEN = colors.HexColor("#12865A")
GREY = colors.HexColor("#98A2B3")
BAR = {"this": GREEN, "target": colors.HexColor("#1F6FB2"), "history": colors.HexColor("#D0D5DD"), "peer": colors.HexColor("#EAECF0")}


def _bars(items: list[dict], w: float, rtl: bool) -> Drawing:
    """One horizontal bar per season / field, this season in green, the target in blue."""
    row = 13
    h = row * len(items) + 4
    d = Drawing(w, h)
    lab_w, val_w = 42 * mm, 16 * mm
    bw = w - lab_w - val_w
    top = max(x["t_ha"] for x in items) or 1
    for i, x in enumerate(items):
        y = h - (i + 1) * row
        L = bw * x["t_ha"] / top
        if rtl:
            d.add(String(w, y + 3, x["label"][:28], fontName="Plex", fontSize=7.5, fillColor=C["INK"], textAnchor="end"))
            d.add(Rect(w - lab_w - L, y + 1, L, row - 4, fillColor=BAR[x["kind"]], strokeColor=None, rx=2, ry=2))
            d.add(String(w - lab_w - L - 3, y + 3, n(x["t_ha"], 1), fontName="Plex-SB", fontSize=7.5, fillColor=C["INK"], textAnchor="end"))
        else:
            d.add(String(0, y + 3, x["label"][:28], fontName="Plex", fontSize=7.5, fillColor=C["INK"]))
            d.add(Rect(lab_w, y + 1, L, row - 4, fillColor=BAR[x["kind"]], strokeColor=None, rx=2, ry=2))
            d.add(String(lab_w + L + 3, y + 3, n(x["t_ha"], 1), fontName="Plex-SB", fontSize=7.5, fillColor=C["INK"]))
    return d


def _curve(a: list[dict], b: list[dict], w: float, h: float, rtl: bool) -> Drawing:
    d = Drawing(w, h)
    pts = a + b
    if len(a) < 2:
        return d
    d0 = min(date.fromisoformat(x["date"]) for x in pts)
    d1 = max(date.fromisoformat(x["date"]) for x in pts)
    span = max((d1 - d0).days, 1)
    pl, pb = 22, 12
    pw, ph = w - pl - 6, h - pb - 4

    def X(s):
        f = (date.fromisoformat(s) - d0).days / span
        return pl + pw * ((1 - f) if rtl else f)

    for k in range(5):
        yy = pb + ph * k / 4
        d.add(Line(pl, yy, w - 6, yy, strokeColor=C["LINE"], strokeWidth=0.4))
        d.add(String(pl - 3, yy - 2.5, n(k / 4, 2), fontName="Plex", fontSize=6.5, fillColor=C["MUTED"], textAnchor="end"))
    if len(b) >= 2:
        d.add(PolyLine([v for p in b for v in (X(p["date"]), pb + ph * p["mean"])], strokeColor=GREY, strokeWidth=1.1, strokeDashArray=[3, 2], fillColor=None))
    d.add(PolyLine([v for p in a for v in (X(p["date"]), pb + ph * p["mean"])], strokeColor=GREEN, strokeWidth=1.6, fillColor=None))
    pk = max(a, key=lambda p: p["mean"])
    d.add(Circle(X(pk["date"]), pb + ph * pk["mean"], 2.4, fillColor=GREEN, strokeColor=colors.white, strokeWidth=0.8))
    for s in (d0.isoformat(), d1.isoformat()):
        d.add(String(X(s), 1, f"{s[8:10]}/{s[5:7]}", fontName="Plex", fontSize=6.3, fillColor=C["MUTED"], textAnchor="middle"))
    return d


def _changes(r, st, items: list[dict]) -> Table:
    hs = ParagraphStyle("chh", parent=st["body"], fontName="Plex-SB", fontSize=10, leading=13, textColor=C["INK"])
    num = ParagraphStyle("chn", parent=st["body"], fontName="Plex-B", fontSize=10, leading=13, textColor=colors.white, alignment=1)
    rows = [r.row([r.P(str(i + 1), num, 6 * mm), [r.P(x["title"], hs, CW - 12 * mm), r.P(x["why"], st["body"], CW - 12 * mm)]]) for i, x in enumerate(items)]
    tb = Table(rows, colWidths=r.row([7 * mm, CW - 7 * mm]))
    ci = 1 if r.rtl else 0
    tb.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (ci, 0), (ci, -1), C["INK"]),
                ("LINEBELOW", (0, 0), (-1, -2), 0.4, C["LINE"]),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return tb


def pdf(d: dict, lang: str = "en") -> bytes:
    _register()
    r = R(lang)
    st = _styles(r.rtl)
    v = build(d, lang)
    buf = io.BytesIO()
    doc = branded_doc(buf, r, v["title"], v["subtitle"], v["running"], v["footer"])
    story: list = [r.P(d["field"]["name"], st["title"], CW), Spacer(1, 3 * mm), _verdict(r, st, v["headline"], v["why"], v["status"]), Spacer(1, 5 * mm)]
    story.append(_row_of_tiles(r, st, v["tiles"], CW, size=15))
    h = v["h"]
    if v["changes"]:
        story += _section(r, st, h["h_changes"]) + [_changes(r, st, v["changes"])]
    if len(v["compare"]) >= 2:
        story.append(KeepTogether(_section(r, st, h["h_compare"]) + [_bars(v["compare"], CW, r.rtl)]))
    if len(d.get("ndvi") or []) >= 2:
        story.append(
            KeepTogether(
                _section(r, st, h["h_curve"])
                + [_curve(d["ndvi"], d.get("ndvi_last_year") or [], CW, 36 * mm, r.rtl), Spacer(1, 2), r.P(h["curve_key"], st["small"], CW), Spacer(1, 2), r.P(v["curve"], st["body"], CW)]
            )
        )
    if v["inputs"]:
        rows = [[x["name"], str(x["passes"]), x["total"], x["per_ha"], x["per_t"]] for x in v["inputs"]]
        widths = [CW - 4 * 30 * mm] + [30 * mm] * 4
        story.append(KeepTogether(_section(r, st, h["h_inputs"]) + [_table(r, st, [h["c_input"], h["c_passes"], h["c_total"], h["c_ha"], h["c_t"]], rows, widths, num={1, 2, 3, 4}, bold=0)]))
    zs = zones_section(r, st, d.get("zones"), lang, title=h["h_zones"])
    if zs:
        story.append(KeepTogether(zs))
    story += [Spacer(1, 5 * mm), r.P(v["sources"], st["small"], CW)]
    doc.build(story)
    return buf.getvalue()


def xlsx(d: dict, lang: str = "en") -> bytes:
    from app.services.report_blocks import zones_sheet

    ar = lang == "ar"
    v = build(d, lang)
    wb = Workbook()
    ws = wb.active
    ws.title = v["title"][:31]
    ws.sheet_view.rightToLeft = ar
    ws.append([f"{d['field']['name']} · {v['headline']}"])
    ws["A1"].font = Font(bold=True, size=13, color="1B4329")
    ws.append([v["why"]])
    ws.append([])
    for k in v["tiles"]:
        ws.append([k["label"], k["value"], k["sub"]])
    ws.append([])
    ws.append([v["h"]["h_changes"]])
    for i, c in enumerate(v["changes"], 1):
        ws.append([i, c["title"], c["why"]])
    ws.column_dimensions["A"].width, ws.column_dimensions["B"].width, ws.column_dimensions["C"].width = 26, 30, 90
    h = v["h"]
    ws2 = wb.create_sheet(h["h_inputs"][:31])
    ws2.sheet_view.rightToLeft = ar
    ws2.append([h["c_input"], h["c_passes"], h["c_total"], h["c_ha"], h["c_t"]])
    for c in ws2[1]:
        c.font, c.fill = Font(bold=True, color="667085"), PatternFill("solid", fgColor="F2F4F7")
    for x in v["inputs"]:
        ws2.append([x["name"], x["passes"], x["total"], x["per_ha"], x["per_t"]])
    for col in "ABCDE":
        ws2.column_dimensions[col].width = 18
    ws3 = wb.create_sheet(h["h_compare"][:31])
    ws3.sheet_view.rightToLeft = ar
    ws3.append(["", "t/ha"])
    for x in v["compare"]:
        ws3.append([x["label"], x["t_ha"]])
    ws3.column_dimensions["A"].width = 30
    zones_sheet(wb, d.get("zones"), lang)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

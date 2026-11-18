"""Season report — PDF (A4). Page 1 answers "how did the season go and what do I do next"; then one page per harvested field.

One visual system on every page: 16 mm margins, section titles with a green accent bar, grey-headed tables, tiles for numbers,
status pills (green good / amber watch / grey no data), numbered action badges, "page x of y" footer.
"""

from __future__ import annotations

import io
import re

import arabic_reshaper
from bidi import get_display  # Rust UBA: supports isolates (LRI/PDI)
from PIL import Image as PILImage
from reportlab.graphics.shapes import Circle, Drawing, Rect, String
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import BaseDocTemplate, Frame, Image, KeepTogether, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle

from app.services.season_report import texts as tx
from app.services.season_report.texts import t
from app.services.season_report.view import build
from app.services.yield_maps import YIELD_RAMP

C = {k: colors.HexColor(getattr(tx, k)) for k in ("BRAND", "GREEN", "GREEN_BG", "AMBER", "AMBER_BG", "RED", "GREY", "GREY_BG", "INK", "MUTED", "LINE")}
TILE_BG = colors.HexColor("#F6F7F5")
STATUS = {"good": (C["GREEN"], C["GREEN_BG"]), "watch": (C["AMBER"], C["AMBER_BG"]), "nodata": (C["MUTED"], C["GREY_BG"]), "alert": (C["RED"], colors.HexColor(tx.RED_BG))}
W, H = A4
M = 16 * mm
CW = W - 2 * M
GAP = 6  # pt between tiles
SECTION = 7 * mm  # space above every section title
_fonts = False


def _register():
    global _fonts
    if _fonts:
        return
    for name, f in (("Plex", "Regular"), ("Plex-SB", "SemiBold"), ("Plex-B", "Bold")):
        pdfmetrics.registerFont(TTFont(name, str(tx.FONT_DIR / f"IBMPlexSansArabic-{f}.ttf")))
    pdfmetrics.registerFontFamily("Plex", normal="Plex", bold="Plex-B", italic="Plex", boldItalic="Plex-B")
    _fonts = True


_MIRROR = {"(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "«": "»", "»": "«"}
_ARABIC = re.compile("[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]")
_LATIN = re.compile("[A-Za-z]")
_ISO = re.compile("[⁦-⁩]")


def _mirror(text: str) -> str:
    """The Rust bidi reorders but does not mirror brackets: swap each bracket pair that sits next to Arabic."""

    def strong(seq) -> str:
        return next((c for c in seq if _ARABIC.match(c) or _LATIN.match(c)), "")

    out, stack = list(text), []
    for i, ch in enumerate(text):
        if ch in "([{«":
            stack.append(i)
        elif ch in ")]}»" and stack:
            j = stack.pop()
            if any(_ARABIC.match(c) for c in (strong(reversed(text[:j])), strong(text[i + 1 :]), strong(text[j + 1 : i])) if c):
                out[i], out[j] = _MIRROR[ch], _MIRROR[text[j]]
    return "".join(out)


def visual(text: str) -> str:
    """Arabic line -> glyph order for drawing. Numbers are LTR isolates: signs stay in front and lists of dates keep their order."""
    if not text:
        return ""
    marked = tx.isolate_numbers(_mirror(text))
    return _ISO.sub("", get_display(arabic_reshaper.reshape(marked), base_dir="R"))


class R:
    """Language-aware text: Arabic is reshaped, wrapped on logical text, then each line is reordered (bidi)."""

    def __init__(self, lang: str):
        self.lang, self.rtl = lang, lang == "ar"

    def s(self, text: str) -> str:
        return visual(text) if self.rtl else (text or "")

    def width(self, text: str, font: str, size: float) -> float:
        return pdfmetrics.stringWidth(arabic_reshaper.reshape(text) if self.rtl else text, font, size)

    def lines(self, text: str, font: str, size: float, width: float) -> str:
        if not self.rtl:
            return _esc(text)
        out = []
        for para in (text or "").split("\n"):
            cur = ""
            for w in para.split(" "):
                cand = f"{cur} {w}".strip()
                if cur and self.width(cand, font, size) > width:
                    out.append(cur)
                    cur = w
                else:
                    cur = cand
            out.append(cur)
        return "<br/>".join(_esc(self.s(x)) for x in out)

    def P(self, text: str, style: ParagraphStyle, width: float) -> Paragraph:
        return Paragraph(self.lines(text, style.fontName, style.fontSize, width), style)

    def row(self, cells: list) -> list:
        return list(reversed(cells)) if self.rtl else cells

    @property
    def start(self) -> str:
        return "RIGHT" if self.rtl else "LEFT"


def _esc(s: str) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _styles(rtl: bool) -> dict:
    al = TA_RIGHT if rtl else TA_LEFT
    base = dict(fontName="Plex", textColor=C["INK"], alignment=al)
    return {
        "title": ParagraphStyle("title", **{**base, "fontName": "Plex-B"}, fontSize=19, leading=24),
        "h2": ParagraphStyle("h2", **{**base, "fontName": "Plex-B"}, fontSize=12.5, leading=16),
        "body": ParagraphStyle("body", **base, fontSize=9.5, leading=14),
        "bodyb": ParagraphStyle("bodyb", **{**base, "fontName": "Plex-SB"}, fontSize=9.5, leading=14),
        "lead": ParagraphStyle("lead", **{**base, "fontName": "Plex-SB"}, fontSize=11, leading=15),
        "small": ParagraphStyle("small", **{**base, "textColor": C["MUTED"]}, fontSize=8, leading=11.5),
        "cell": ParagraphStyle("cell", **base, fontSize=8.8, leading=12),
        "cellb": ParagraphStyle("cellb", **{**base, "fontName": "Plex-SB"}, fontSize=8.8, leading=12),
        "num": ParagraphStyle("num", **{**base, "alignment": TA_CENTER}, fontSize=8.8, leading=12),
        "th": ParagraphStyle("th", **{**base, "fontName": "Plex-SB", "textColor": C["MUTED"]}, fontSize=7.8, leading=10),
        "thc": ParagraphStyle("thc", **{**base, "fontName": "Plex-SB", "textColor": C["MUTED"], "alignment": TA_CENTER}, fontSize=7.8, leading=10),
        "kpi": ParagraphStyle("kpi", **{**base, "fontName": "Plex-B"}, fontSize=19, leading=23),
        "kpil": ParagraphStyle("kpil", **{**base, "fontName": "Plex-SB", "textColor": C["MUTED"]}, fontSize=8, leading=10.5),
        "kpis": ParagraphStyle("kpis", **{**base, "textColor": C["MUTED"]}, fontSize=7.8, leading=10),
        "act": ParagraphStyle("act", **base, fontSize=9.5, leading=13.5),
    }


# ---------------------------------------------------------------- building blocks
def _section(r: R, st: dict, title: str, first: bool = False) -> list:
    """Section title with a short green bar on the reading side — the same on every page."""
    tb = Table([r.row(["", r.P(title, st["h2"], CW - 10)])], colWidths=r.row([3, CW - 3]))
    tb.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0 if not r.rtl else 1, 0), (0 if not r.rtl else 1, 0), C["GREEN"]),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 1),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING" if not r.rtl else "RIGHTPADDING", (1 if not r.rtl else 0, 0), (1 if not r.rtl else 0, 0), 7),
            ]
        )
    )
    return ([] if first else [Spacer(1, SECTION)]) + [tb, Spacer(1, 2.5 * mm)]


def _pill(r: R, text: str, status: str, size: float = 7.8, min_w: float = 0) -> Drawing:
    col, bg = STATUS[status]
    tw = r.width(text, "Plex-SB", size)
    w, h = max(tw + 14, min_w), size + 7
    d = Drawing(w, h)
    d.add(Rect(0, 0, w, h, rx=h / 2, ry=h / 2, fillColor=bg, strokeColor=None))
    d.add(String(w / 2, h / 2 - size * 0.36, r.s(text), fontName="Plex-SB", fontSize=size, fillColor=col, textAnchor="middle"))
    return d


def _badge(i: int) -> Drawing:
    d = Drawing(15, 15)
    d.add(Circle(7.5, 7.5, 7.5, fillColor=C["GREEN"], strokeColor=None))
    d.add(String(7.5, 4.6, str(i), fontName="Plex-B", fontSize=8, fillColor=colors.white, textAnchor="middle"))
    return d


def _ramp(w: float, h: float = 6, reverse: bool = False, ramp: list[str] | None = None) -> Drawing:
    d = Drawing(w, h)
    ramp = ramp or YIELD_RAMP
    ramp = list(reversed(ramp)) if reverse else ramp
    k = len(ramp)
    for i, c in enumerate(ramp):
        d.add(Rect(i * w / k, 0, w / k + 0.3, h, fillColor=colors.HexColor(c), strokeColor=None))
    return d


def _kpi(r: R, st: dict, k: dict, w: float, size: float = 19) -> tuple[list, object]:
    """Tile content (label, big value shrunk to fit on one line, sub-line) + its background; laid out by _tiles."""
    tone = k.get("tone")
    bg = {"good": C["GREEN_BG"], "watch": C["AMBER_BG"]}.get(tone or "", TILE_BG)
    inner = w - 18
    while size > 11 and r.width(k["value"], "Plex-B", size) > inner:
        size -= 1
    vs = ParagraphStyle("v", parent=st["kpi"], fontSize=size, leading=size + 4, textColor=C["GREEN"] if tone == "good" else C["AMBER"] if tone == "watch" else C["INK"])
    return [r.P(k["label"], st["kpil"], inner), Spacer(1, 2), Paragraph(_esc(r.s(k["value"])), vs), r.P(k["sub"] or " ", st["kpis"], inner)], bg


def _tiles(r: R, tiles: list[tuple[list, object]], widths: list[float]) -> Table:
    """Equal-height tiles in one table (gaps are empty columns)."""
    cells, cw = [], []
    style = [("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 9), ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9)]
    order = list(zip(tiles, widths, strict=True))
    if r.rtl:
        order.reverse()
    for i, ((content, bg), w) in enumerate(order):
        if i:
            cells.append("")
            cw.append(GAP)
        cells.append(content)
        cw.append(w)
        style.append(("BACKGROUND", (len(cells) - 1, 0), (len(cells) - 1, 0), bg))
    tb = Table([cells], colWidths=cw)
    tb.setStyle(TableStyle(style))
    return tb


def _row_of_tiles(r: R, st: dict, items: list[dict], width: float, size: float = 19) -> Table:
    w = (width - GAP * (len(items) - 1)) / len(items)
    return _tiles(r, [_kpi(r, st, k, w, size) for k in items], [w] * len(items))


def _table(r: R, st: dict, head: list[str], rows: list[list], widths: list[float], num: set[int] = frozenset(), bold: int | None = 0) -> Table:
    """Grey header band, hairlines between rows, numbers centred — the one table style of the report."""
    data = [r.row([r.P(h, st["thc" if i in num else "th"], w - 10) for i, (h, w) in enumerate(zip(head, widths, strict=True))])]
    for row in rows:
        cells = []
        for i, (v, w) in enumerate(zip(row, widths, strict=True)):
            style = st["num"] if i in num else st["cellb" if i == bold else "cell"]
            cells.append(v if not isinstance(v, str) else r.P(v, style, w - 10))
        data.append(r.row(cells))
    tb = Table(data, colWidths=r.row(widths), repeatRows=1)
    tb.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), C["GREY_BG"]),
                ("LINEBELOW", (0, 1), (-1, -1), 0.4, C["LINE"]),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 5.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5.5),
                ("TOPPADDING", (0, 0), (-1, 0), 6),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return tb


def _bullets(r: R, st: dict, items: list[str], style: str = "small", width: float = CW, marker: str = "•") -> Table:
    """Bullet list with the marker on the reading side (right in Arabic)."""
    sty = st[style]
    data = [r.row([Paragraph(marker, ParagraphStyle("m", parent=sty, alignment=TA_CENTER)), r.P(x, sty, width - 14)]) for x in items]
    tb = Table(data, colWidths=r.row([10, width - 10]))
    tb.setStyle(
        TableStyle(
            [("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5)]
        )
    )
    return tb


def _flat_png(png: bytes) -> io.BytesIO:
    im = PILImage.open(io.BytesIO(png)).convert("RGBA")
    flat = PILImage.new("RGB", im.size, "white")
    flat.paste(im, mask=im.split()[3])
    b = io.BytesIO()
    flat.save(b, "PNG")
    b.seek(0)
    return b, im.size


def _canvas_class(r: R, lang: str):
    """Two-pass canvas so the footer can say "page x of y"."""

    class NumberedCanvas(rl_canvas.Canvas):
        def __init__(self, *a, **kw):
            super().__init__(*a, **kw)
            self._pages = []

        def showPage(self):  # noqa: N802 - reportlab API
            self._pages.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self._pages)
            for state in self._pages:
                self.__dict__.update(state)
                self.setFillColor(C["MUTED"])
                self.setFont("Plex", 7.5)
                txt = r.s(t("page_of", lang, n=self._pageNumber, m=total))
                (self.drawString(M, 8 * mm, txt) if r.rtl else self.drawRightString(W - M, 8 * mm, txt))
                super().showPage()
            super().save()

    return NumberedCanvas


def branded_doc(buf, r: R, title: str, subtitle: str, running: str, footer_text: str) -> BaseDocTemplate:
    """A4 document: the AgroSyntra logo and the brand band with the title on page 1, a running header with the logo after,
    and the footer line."""

    def footer(c):
        c.setStrokeColor(C["LINE"])
        c.setLineWidth(0.5)
        c.line(M, 12 * mm, W - M, 12 * mm)
        c.setFillColor(C["MUTED"])
        c.setFont("Plex", 7.5)
        a = r.s(footer_text)
        (c.drawRightString(W - M, 8 * mm, a) if r.rtl else c.drawString(M, 8 * mm, a))

    logo = ImageReader(str(tx.LOGO_FULL))
    lw, lh = logo.getSize()

    def wordmark(c, h: float, y: float):
        """The AgroSyntra logo as it is (mark and name), at the reading side's margin."""
        w = h * lw / lh
        c.drawImage(logo, (W - M - w) if r.rtl else M, y, w, h, mask="auto")

    def first_page(c, doc):
        c.saveState()
        # white strip with the logo, then the brand band with the title
        wordmark(c, 7.5 * mm, H - 12.5 * mm)
        c.setFillColor(C["BRAND"])
        c.rect(0, H - 46 * mm, W, 30 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        tx_ = (W - M) if r.rtl else M
        draw = c.drawRightString if r.rtl else c.drawString
        c.setFont("Plex-B", 22)
        draw(tx_, H - 30 * mm, r.s(title))
        c.setFont("Plex", 10)
        c.setFillColor(colors.HexColor("#CFE3D6"))
        draw(tx_, H - 37.5 * mm, r.s(subtitle))
        footer(c)
        c.restoreState()

    def later_pages(c, doc):
        c.saveState()
        wordmark(c, 4.2 * mm, H - 9.5 * mm)
        c.setFillColor(C["MUTED"])
        c.setFont("Plex-SB", 8)
        txt = r.s(running)
        (c.drawString(M, H - 8.4 * mm, txt) if r.rtl else c.drawRightString(W - M, H - 8.4 * mm, txt))
        c.setStrokeColor(C["LINE"])
        c.setLineWidth(0.5)
        c.line(M, H - 12 * mm, W - M, H - 12 * mm)
        footer(c)
        c.restoreState()

    doc = BaseDocTemplate(buf, pagesize=A4, leftMargin=M, rightMargin=M, topMargin=16 * mm, bottomMargin=18 * mm, title=running.replace(" · ", " — "), author="AgroSyntra")
    doc.addPageTemplates(
        [
            PageTemplate(id="first", frames=[Frame(M, 18 * mm, CW, H - 46 * mm - 18 * mm, id="f1", leftPadding=0, rightPadding=0, topPadding=0)], onPage=first_page, autoNextPageTemplate="later"),
            PageTemplate(id="later", frames=[Frame(M, 18 * mm, CW, H - 18 * mm - 18 * mm, id="f2", leftPadding=0, rightPadding=0, topPadding=0)], onPage=later_pages),
        ]
    )
    return doc


# ---------------------------------------------------------------- the document
def render(d: dict, lang: str = "en") -> bytes:
    _register()
    v = build(d, lang)
    r = R(lang)
    st = _styles(r.rtl)
    buf = io.BytesIO()

    doc = branded_doc(buf, r, v["title"], v["subtitle"], f"{v['title']} · {v['org']} · {v['season']}", v["footer"])
    story: list = []

    # ---- 1. the season at a glance
    story += _section(r, st, v["h"]["at_a_glance"], first=True)
    story.append(_row_of_tiles(r, st, v["kpis"], CW))

    # ---- 2. results by field (status pill + one sentence)
    story += _section(r, st, v["h"]["field_results"])
    widths = [24 * mm, 34 * mm, 26 * mm, 18 * mm, 20 * mm, CW - 122 * mm]
    rows = [[_pill(r, x["status_label"], x["status"], min_w=15 * mm), x["name"], x["crop"], x["area"], x["yield"], x["message"]] for x in v["results"]]
    story.append(_table(r, st, v["cols_results"], rows, widths, num={3, 4}, bold=1))

    # ---- 3. next season: what to do (the part an owner acts on)
    items = [r.row([_badge(i), r.P(a, st["act"], CW - 44)]) for i, a in enumerate(v["actions"], 1)]
    box = Table([[r.P(v["h"]["next_season"], st["h2"], CW - 30), ""], *items], colWidths=r.row([26, CW - 26]))
    bar = ("LINEAFTER", (-1, 0), (-1, -1)) if r.rtl else ("LINEBEFORE", (0, 0), (0, -1))
    box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), C["GREEN_BG"]),
                (*bar, 3, C["GREEN"]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                ("TOPPADDING", (0, 0), (-1, 0), 9),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 5),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 10),
                ("SPAN", (0, 0), (-1, 0)),
            ]
        )
    )
    story += [Spacer(1, SECTION), KeepTogether([box])]

    # ---- 4. work done
    story += _section(r, st, v["h"]["activity"])
    story.append(_row_of_tiles(r, st, v["work"], CW, size=16))
    if v["pages"]:
        story += [Spacer(1, 4 * mm), r.P(v["h"]["contents_fields"], st["small"], CW)]

    # ---- 5. one page per harvested field
    for p in v["pages"]:
        story.append(PageBreak())
        col, _bg = STATUS[p["status"]]
        pill = _pill(r, p["status_label"], p["status"], size=9, min_w=22 * mm)
        head = Table([r.row([r.P(p["name"], st["title"], CW - 30 * mm), pill])], colWidths=r.row([CW - 28 * mm, 28 * mm]))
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
            r.P(p["meta"], st["small"], CW),
            Spacer(1, 3 * mm),
            r.P(p["lead"], ParagraphStyle("lead2", parent=st["lead"], textColor=col if p["status"] != "nodata" else C["INK"]), CW),
            Spacer(1, 3 * mm),
            rule,
            Spacer(1, 4 * mm),
        ]
        # map + key figures side by side
        left_w, right_w = 80 * mm, CW - 86 * mm
        left: list = []
        if p["image"]:
            b, (iw0, ih0) = _flat_png(p["image"])
            ratio = ih0 / iw0
            ih = min(left_w * ratio, 76 * mm)
            left += [r.P(v["h"]["yield_map"], st["th"], left_w), Spacer(1, 2), Image(b, ih / ratio, ih)]
            lg = p["legend"]
            if lg:
                lgd = Table(
                    [r.row([r.P(f"{lg['low']} · {lg['low_l']}", st["small"], 22 * mm), _ramp(34 * mm, reverse=r.rtl), r.P(f"{lg['high_l']} · {lg['high']} {lg['unit']}", st["small"], 30 * mm)])],
                    colWidths=r.row([22 * mm, 36 * mm, 30 * mm]),
                    hAlign=r.start,
                )
                lgd.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 1), ("RIGHTPADDING", (0, 0), (-1, -1), 1)]))
                left += [Spacer(1, 2), lgd]
        right: list = [_row_of_tiles(r, st, p["figures"][:2], right_w), Spacer(1, GAP), _row_of_tiles(r, st, p["figures"][2:], right_w), Spacer(1, 4 * mm), r.P(p["rx_title"], st["bodyb"], right_w)]
        if p["rx_lines"]:
            right.append(_bullets(r, st, p["rx_lines"], "cell", right_w))
        two = Table([r.row([left, right])], colWidths=r.row([left_w + 6 * mm, right_w]))
        two.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0)]))
        story.append(two)
        # zones
        if p["zones"]:
            story += _section(r, st, v["h"]["zones_title"])
            zw = [28 * mm, 18 * mm, 22 * mm, 18 * mm, 26 * mm, 28 * mm, CW - 140 * mm]
            adv = ParagraphStyle("adv", parent=st["cellb"], textColor=C["GREEN"])  # a change of rate stands out in green
            zrows = [[z["name"], z["area"], z["yield"], z["vs"], z["rate"], z["margin"], r.P(z["next"], adv, zw[6] - 10) if z["action"] in ("increase", "decrease") else z["next"]] for z in p["zones"]]
            story.append(_table(r, st, v["cols_zones"], zrows, zw, num={1, 2, 3, 4, 5}))
            if p["reasons"]:
                story += [Spacer(1, 3 * mm), r.P(v["h"]["advice_title"], st["th"], CW), Spacer(1, 1), _bullets(r, st, p["reasons"])]

    # ---- 6. how to read (a quiet grey box at the end)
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

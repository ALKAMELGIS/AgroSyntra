"""Season report — Word: the same layout and wording as the PDF, fully editable so an agronomist or consultant can add comments before sending."""
from __future__ import annotations

import io

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor
from PIL import Image as PILImage

from app.services.season_report import texts as tx
from app.services.season_report.texts import t
from app.services.season_report.view import build
from app.services.yield_maps import YIELD_RAMP

STATUS_HEX = {"good": (tx.GREEN, tx.GREEN_BG), "watch": (tx.AMBER, tx.AMBER_BG), "nodata": (tx.MUTED, tx.GREY_BG)}
TILE_BG = "#F6F7F5"
LATIN, ARABIC = "Calibri", "Arial"
PAGE_W = 178  # mm between margins


def _rgb(h: str) -> RGBColor:
    return RGBColor.from_string(h.lstrip("#").upper())


def _shade(cell, hex_: str):
    tc = cell._tc.get_or_add_tcPr()
    sh = OxmlElement("w:shd")
    sh.set(qn("w:val"), "clear")
    sh.set(qn("w:color"), "auto")
    sh.set(qn("w:fill"), hex_.lstrip("#").upper())
    tc.append(sh)


def _borders(table, edges: dict[str, tuple[str, int]]):
    """edges: {"insideH": (color, eighths of a point), ...}; anything not listed has no border."""
    b = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement(f"w:{edge}")
        if edge in edges:
            col, sz = edges[edge]
            e.set(qn("w:val"), "single")
            e.set(qn("w:sz"), str(sz))
            e.set(qn("w:color"), col.lstrip("#"))
        else:
            e.set(qn("w:val"), "nil")
        b.append(e)
    table._tbl.tblPr.append(b)


def _cell_border(cell, side: str, color: str, sz: int = 24):
    tcpr = cell._tc.get_or_add_tcPr()
    b = OxmlElement("w:tcBorders")
    e = OxmlElement(f"w:{side}")
    e.set(qn("w:val"), "single")
    e.set(qn("w:sz"), str(sz))
    e.set(qn("w:color"), color.lstrip("#"))
    b.append(e)
    tcpr.append(b)


def _cell_margins(table, top: float = 1.6, side: float = 2.2):
    m = OxmlElement("w:tblCellMar")
    for s_, v in (("top", top), ("bottom", top), ("left", side), ("right", side)):
        e = OxmlElement(f"w:{s_}")
        e.set(qn("w:w"), str(int(v * 56.7)))
        e.set(qn("w:type"), "dxa")
        m.append(e)
    table._tbl.tblPr.append(m)


class Doc:
    def __init__(self, lang: str):
        self.lang, self.rtl = lang, lang == "ar"
        self.d = Document()
        sec = self.d.sections[0]
        sec.orientation = WD_ORIENT.PORTRAIT
        sec.page_width, sec.page_height = Mm(210), Mm(297)
        sec.left_margin = sec.right_margin = Mm(16)
        sec.top_margin, sec.bottom_margin = Mm(12), Mm(16)
        sec.footer_distance = Mm(8)
        st = self.d.styles["Normal"]
        st.font.name, st.font.size = LATIN, Pt(10)
        rpr = st.element.get_or_add_rPr()
        fonts = rpr.find(qn("w:rFonts"))
        if fonts is None:
            fonts = OxmlElement("w:rFonts")
            rpr.append(fonts)
        for k in ("w:ascii", "w:hAnsi"):
            fonts.set(qn(k), LATIN)
        fonts.set(qn("w:cs"), ARABIC)
        st.paragraph_format.space_after = Pt(0)

    @property
    def start(self):
        return WD_ALIGN_PARAGRAPH.RIGHT if self.rtl else WD_ALIGN_PARAGRAPH.LEFT

    # ---- text
    def para(self, container, text: str = "", size: float = 10, bold: bool = False, color: str = tx.INK, after: float = 0, before: float = 0,
             align=None, line: float | None = None):
        p = container.add_paragraph() if hasattr(container, "add_paragraph") else container
        if self.rtl:
            p._p.get_or_add_pPr().append(OxmlElement("w:bidi"))
        if align is not None or not self.rtl:  # an RTL paragraph starts on the right by itself; "right" would mean "end" in some readers
            p.alignment = align if align is not None else self.start
        pf = p.paragraph_format
        pf.space_after, pf.space_before = Pt(after), Pt(before)
        if line:
            pf.line_spacing = line
        if text:
            self.run(p, text, size, bold, color)
        return p

    def run(self, p, text: str, size: float = 10, bold: bool = False, color: str = tx.INK):
        if self.rtl:
            text = tx.isolate_numbers(text)  # LTR isolates: signs stay in front, "Pivot 1" stays whole
        r = p.add_run(text)
        r.font.size, r.font.bold = Pt(size), bold
        r.font.color.rgb = _rgb(color)
        rpr = r._r.get_or_add_rPr()
        if self.rtl:
            rpr.append(OxmlElement("w:rtl"))
            cs = OxmlElement("w:szCs")
            cs.set(qn("w:val"), str(int(size * 2)))
            rpr.append(cs)
            if bold:
                rpr.append(OxmlElement("w:bCs"))
        return r

    def cell(self, cell, text: str, size: float = 9.5, bold: bool = False, color: str = tx.INK, align=None, after: float = 0):
        return self.para(cell.paragraphs[0], text, size, bold, color, after=after, align=align)

    def section(self, title: str, first: bool = False):
        """Section title with a green bar on the reading side — the same as the PDF."""
        p = self.para(self.d, title, 13, True, before=0 if first else 16, after=6)
        ppr = p._p.get_or_add_pPr()
        bdr = OxmlElement("w:pBdr")
        e = OxmlElement("w:right" if self.rtl else "w:left")
        for k, v_ in (("w:val", "single"), ("w:sz", "24"), ("w:space", "6"), ("w:color", tx.GREEN.lstrip("#"))):
            e.set(qn(k), v_)
        bdr.append(e)
        ppr.append(bdr)
        return p

    # ---- tables
    def table(self, container, rows: int, cols: int, widths_mm: list[float]):
        try:
            tb = container.add_table(rows=rows, cols=cols)
        except TypeError:  # header/footer tables need a width
            tb = container.add_table(rows=rows, cols=cols, width=Mm(sum(widths_mm)))
        tb.alignment = WD_TABLE_ALIGNMENT.CENTER
        tb.autofit = False
        if self.rtl:
            tb._tbl.tblPr.append(OxmlElement("w:bidiVisual"))
        # fixed layout + explicit grid, otherwise Word/LibreOffice shrink columns to their content
        lay = OxmlElement("w:tblLayout")
        lay.set(qn("w:type"), "fixed")
        tb._tbl.tblPr.append(lay)
        tw = OxmlElement("w:tblW")
        tw.set(qn("w:w"), str(int(sum(widths_mm) * 56.7)))
        tw.set(qn("w:type"), "dxa")
        tb._tbl.tblPr.append(tw)
        for gc, w in zip(tb._tbl.tblGrid.findall(qn("w:gridCol")), widths_mm, strict=False):
            gc.set(qn("w:w"), str(int(w * 56.7)))
        for row in tb.rows:
            for i, w in enumerate(widths_mm):
                row.cells[i].width = Mm(w)
        _borders(tb, {})
        return tb

    def grid(self, head: list[str], rows: list[list], widths: list[float], num: set[int] = frozenset(), bold: int | None = 0, container=None):
        """Grey header band, hairlines between rows, numbers centred — the PDF table style."""
        tb = self.table(container if container is not None else self.d, len(rows) + 1, len(head), widths)
        _cell_margins(tb, 1.8, 2.0)
        tb._tbl.tblPr.remove(tb._tbl.tblPr.find(qn("w:tblBorders")))
        _borders(tb, {"insideH": (tx.LINE, 4), "bottom": (tx.LINE, 4)})
        for i, h in enumerate(head):
            c = tb.rows[0].cells[i]
            self.cell(c, h, 8, True, tx.MUTED, align=WD_ALIGN_PARAGRAPH.CENTER if i in num else None)
            _shade(c, tx.GREY_BG)
        trpr = tb.rows[0]._tr.get_or_add_trPr()
        trpr.append(OxmlElement("w:tblHeader"))
        for r, row in enumerate(rows, 1):
            for i, v_ in enumerate(row):
                c = tb.rows[r].cells[i]
                c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                if isinstance(v_, tuple):  # (text, colour, bold)
                    self.cell(c, v_[0], 9, v_[2], v_[1], align=WD_ALIGN_PARAGRAPH.CENTER if i in num else None)
                else:
                    self.cell(c, v_, 9, i == bold, align=WD_ALIGN_PARAGRAPH.CENTER if i in num else None)
        for c in tb.rows[0].cells:
            c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.BOTTOM
        return tb

    def tiles(self, container, items: list[dict], width: float, size: float = 17):
        """Equal-height number tiles separated by white gaps — the PDF tiles."""
        n, gap = len(items), 2.2
        w = (width - gap * (n - 1)) / n
        tb = self.table(container, 1, n * 2 - 1, sum(([w, gap] for _ in range(n)), [])[:-1])
        _cell_margins(tb, 2.4, 3.0)
        for i, k in enumerate(items):
            c = tb.rows[0].cells[i * 2]
            tone = k.get("tone")
            _shade(c, {"good": tx.GREEN_BG, "watch": tx.AMBER_BG}.get(tone or "", TILE_BG))
            self.cell(c, k["label"], 8, True, tx.MUTED, after=2)
            vsize = size if len(k["value"]) <= 9 else size - 3 if len(k["value"]) <= 13 else size - 5
            self.para(c, k["value"], vsize, True, tx.GREEN if tone == "good" else tx.AMBER if tone == "watch" else tx.INK)
            self.para(c, k["sub"] or " ", 7.5, False, tx.MUTED, after=2)
        return tb

    def bullets(self, container, items: list[str], size: float = 8.5, color: str = tx.MUTED):
        for x in items:
            p = self.para(container, f"•  {x}", size, False, color, after=2)
            pf = p.paragraph_format
            pf.left_indent = pf.right_indent = None
            if self.rtl:
                pf.right_indent, pf.first_line_indent = Mm(4), Mm(-4)
            else:
                pf.left_indent, pf.first_line_indent = Mm(4), Mm(-4)

    def save(self) -> bytes:
        b = io.BytesIO()
        self.d.save(b)
        return b.getvalue()


def _field(doc: Doc, p, code: str, size: float = 7.5):
    """A Word field (PAGE / NUMPAGES) whose result keeps the footer's small grey type."""
    for kind in ("begin", "instr", "separate", "result", "end"):
        r = doc.run(p, "1" if kind == "result" else "", size, False, tx.MUTED)
        if kind == "instr":
            it = OxmlElement("w:instrText")
            it.set(qn("xml:space"), "preserve")
            it.text = f" {code} "
            r._r.append(it)
        elif kind != "result":
            fc = OxmlElement("w:fldChar")
            fc.set(qn("w:fldCharType"), kind)
            r._r.append(fc)


def _footer(doc: Doc, v: dict, lang: str):
    """Footer: brand on the reading side, "page x of y" on the other — as in the PDF."""
    ft = doc.d.sections[0].footer
    ft.paragraphs[0]._p.getparent().remove(ft.paragraphs[0]._p)
    tb = doc.table(ft, 1, 2, [120, PAGE_W - 120])
    _cell_margins(tb, 0, 0)
    a, b = tb.rows[0].cells
    doc.cell(a, v["footer"], 7.5, False, tx.MUTED)
    p = doc.para(b.paragraphs[0], "", align=WD_ALIGN_PARAGRAPH.RIGHT)  # RIGHT is the line's end in both directions here
    before, between = t("page_of", lang, n="\x00", m="\x01").split("\x00")
    mid, after = between.split("\x01")
    doc.run(p, before, 7.5, False, tx.MUTED)
    _field(doc, p, "PAGE")
    doc.run(p, mid, 7.5, False, tx.MUTED)
    _field(doc, p, "NUMPAGES")
    if after:
        doc.run(p, after, 7.5, False, tx.MUTED)
    ft.add_paragraph()


def band(doc: Doc, title: str, subtitle: str):
    """Brand band with the logo (unchanged), title and subtitle — page 1 of every report."""
    tb = doc.table(doc.d, 1, 2, [28, PAGE_W - 28])
    _cell_margins(tb, 3.5, 3.5)
    for c in tb.rows[0].cells:
        _shade(c, tx.BRAND)
        c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    lc, tc = tb.rows[0].cells
    logo = PILImage.open(tx.LOGO_WHITE)
    logo.thumbnail((240, 240))
    lb = io.BytesIO()
    logo.save(lb, "PNG")
    lb.seek(0)
    lp = lc.paragraphs[0]
    lp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    lp.add_run().add_picture(lb, width=Mm(18))
    doc.cell(tc, title, 22, True, "FFFFFF", after=2)
    doc.para(tc, subtitle, 10, False, "#CFE3D6")
    return tb


def picture(cell_or_doc, png: bytes, width_mm: float, max_h_mm: float | None = None):
    im = PILImage.open(io.BytesIO(png)).convert("RGBA")
    flat = PILImage.new("RGB", im.size, "white")
    flat.paste(im, mask=im.split()[3])
    b = io.BytesIO()
    flat.save(b, "PNG")
    b.seek(0)
    w = width_mm
    if max_h_mm:
        w = min(w, max_h_mm * im.size[0] / im.size[1])
    cell_or_doc.add_paragraph().add_run().add_picture(b, width=Mm(w))


def render(d: dict, lang: str = "en") -> bytes:
    v = build(d, lang)
    doc = Doc(lang)
    _footer(doc, v, lang)

    band(doc, v["title"], v["subtitle"])

    # ---- the season at a glance
    doc.section(v["h"]["at_a_glance"])
    doc.d.paragraphs[-1].paragraph_format.space_before = Pt(14)
    doc.tiles(doc.d, v["kpis"], PAGE_W)

    # ---- results by field
    doc.section(v["h"]["field_results"])
    rows = [[(x["status_label"], STATUS_HEX[x["status"]][0], True), x["name"], x["crop"], x["area"], x["yield"], x["message"]] for x in v["results"]]
    tb = doc.grid(v["cols_results"], rows, [20, 32, 26, 17, 19, 64], num={0, 3, 4}, bold=1)
    for i, x in enumerate(v["results"], 1):
        _shade(tb.rows[i].cells[0], STATUS_HEX[x["status"]][1])

    # ---- next season: what to do
    doc.section(v["h"]["next_season"])
    box = doc.table(doc.d, len(v["actions"]), 2, [10, PAGE_W - 10])
    _cell_margins(box, 1.8, 2.4)
    for i, a in enumerate(v["actions"]):
        nc, ac = box.rows[i].cells
        _shade(nc, tx.GREEN)
        _shade(ac, tx.GREEN_BG)
        nc.vertical_alignment = ac.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        doc.cell(nc, str(i + 1), 10, True, "FFFFFF", align=WD_ALIGN_PARAGRAPH.CENTER)
        doc.cell(ac, a, 10)

    # ---- work done
    doc.section(v["h"]["activity"])
    doc.tiles(doc.d, v["work"], PAGE_W, size=15)
    if v["pages"]:
        doc.para(doc.d, v["h"]["contents_fields"], 8, False, tx.MUTED, before=8)

    # ---- one section per harvested field
    for p in v["pages"]:
        doc.d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        col, _bg = STATUS_HEX[p["status"]]
        hp = doc.para(doc.d, "", after=0)
        doc.run(hp, p["name"] + "    ", 20, True)
        doc.run(hp, p["status_label"], 11, True, col)
        doc.para(doc.d, p["meta"], 8.5, False, tx.MUTED, after=6)
        lead = doc.para(doc.d, p["lead"], 11.5, True, col if p["status"] != "nodata" else tx.INK, after=10)
        bdr = OxmlElement("w:pBdr")
        e = OxmlElement("w:bottom")
        for k, v_ in (("w:val", "single"), ("w:sz", "4"), ("w:space", "8"), ("w:color", tx.LINE.lstrip("#"))):
            e.set(qn(k), v_)
        bdr.append(e)
        lead._p.get_or_add_pPr().append(bdr)

        two = doc.table(doc.d, 1, 3, [82, 4, PAGE_W - 86])
        _cell_margins(two, 0, 0)
        left, _sp, right = two.rows[0].cells
        if p["image"]:
            im = PILImage.open(io.BytesIO(p["image"])).convert("RGBA")
            flat = PILImage.new("RGB", im.size, "white")
            flat.paste(im, mask=im.split()[3])
            ib = io.BytesIO()
            flat.save(ib, "PNG")
            ib.seek(0)
            doc.cell(left, v["h"]["yield_map"], 8, True, tx.MUTED, after=3)
            ratio = im.size[1] / im.size[0]
            left.add_paragraph().add_run().add_picture(ib, width=Mm(min(80, 76 / ratio)))
            lg = p["legend"]
            if lg:
                lp_ = doc.para(left, "", before=3)
                doc.run(lp_, f"{lg['low_l']} {lg['low']}  ", 8, False, tx.MUTED)
                for c_ in YIELD_RAMP:
                    doc.run(lp_, "█", 8, False, c_)
                doc.run(lp_, f"  {lg['high_l']} {lg['high']} {lg['unit']}", 8, False, tx.MUTED)
        doc.tiles(right, p["figures"][:2], PAGE_W - 86, size=15)
        doc.para(right, "", after=0).paragraph_format.line_spacing = Pt(5)
        doc.tiles(right, p["figures"][2:], PAGE_W - 86, size=15)
        right.paragraphs[0]._p.getparent().remove(right.paragraphs[0]._p)
        doc.para(right, p["rx_title"], 9.5, True, before=8, after=2)
        doc.bullets(right, p["rx_lines"], 9, tx.INK)

        if p["zones"]:
            doc.section(v["h"]["zones_title"])
            zr = [[z["name"], z["area"], z["yield"], z["vs"], z["rate"], z["margin"],
                   (z["next"], tx.GREEN, True) if z["action"] in ("increase", "decrease") else z["next"]] for z in p["zones"]]
            doc.grid(v["cols_zones"], zr, [26, 17, 20, 18, 28, 28, 41], num={1, 2, 3, 4, 5})
            if p["reasons"]:
                doc.para(doc.d, v["h"]["advice_title"], 8, True, tx.MUTED, before=8, after=2)
                doc.bullets(doc.d, p["reasons"])
        doc.para(doc.d, v["h"]["col_message"] + ":", 9, True, tx.MUTED, before=14, after=3)
        note = doc.table(doc.d, 1, 1, [PAGE_W])
        note._tbl.tblPr.remove(note._tbl.tblPr.find(qn("w:tblBorders")))
        _borders(note, {e_: (tx.LINE, 6) for e_ in ("top", "left", "bottom", "right")})
        nc = note.rows[0].cells[0]
        nc.height = Mm(28)
        note.rows[0].height = Mm(28)

    # ---- how to read (grey box)
    howto = doc.table(doc.d, 1, 1, [PAGE_W])
    _cell_margins(howto, 3, 4)
    hc = howto.rows[0].cells[0]
    _shade(hc, TILE_BG)
    doc.cell(hc, v["h"]["how_to_read"], 10, True, after=4)
    doc.bullets(hc, v["notes"])
    doc.para(doc.d, "", after=0)
    howto._tbl.addprevious(doc.para(doc.d, "", before=12)._p)

    doc.d.core_properties.title = f"{v['title']} — {v['org']} — {v['season']}"
    doc.d.core_properties.author = "AgroSyntra"
    return doc.save()

"""Season report — Word: the same layout as the PDF, fully editable so an agronomist or consultant can add comments before sending."""
from __future__ import annotations

import io
import re

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor
from PIL import Image as PILImage

from app.services.season_report import texts as tx
from app.services.season_report.texts import t

STATUS_HEX = {"good": (tx.GREEN, tx.GREEN_BG), "watch": (tx.AMBER, tx.AMBER_BG), "nodata": (tx.MUTED, tx.GREY_BG)}
LATIN, ARABIC = "Calibri", "Arial"


def _rgb(h: str) -> RGBColor:
    return RGBColor.from_string(h.lstrip("#").upper())


def _shade(cell, hex_: str):
    tc = cell._tc.get_or_add_tcPr()
    sh = OxmlElement("w:shd")
    sh.set(qn("w:val"), "clear")
    sh.set(qn("w:color"), "auto")
    sh.set(qn("w:fill"), hex_.lstrip("#").upper())
    tc.append(sh)


def _borders(table, color: str = tx.LINE, inner: bool = True):
    tbl = table._tbl.tblPr
    b = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement(f"w:{edge}")
        on = edge in ("bottom", "insideH") and inner
        e.set(qn("w:val"), "single" if on else "nil")
        if on:
            e.set(qn("w:sz"), "4")
            e.set(qn("w:color"), color.lstrip("#"))
        b.append(e)
    tbl.append(b)


def _box(table, color: str = tx.LINE):
    b = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right"):
        e = OxmlElement(f"w:{edge}")
        e.set(qn("w:val"), "single")
        e.set(qn("w:sz"), "6")
        e.set(qn("w:color"), color.lstrip("#"))
        b.append(e)
    table._tbl.tblPr.append(b)


def _cell_margins(table, mm_: float = 2.2):
    tbl = table._tbl.tblPr
    m = OxmlElement("w:tblCellMar")
    for side in ("top", "bottom", "left", "right"):
        e = OxmlElement(f"w:{side}")
        e.set(qn("w:w"), str(int(mm_ * 56.7)))
        e.set(qn("w:type"), "dxa")
        m.append(e)
    tbl.append(m)


class Doc:
    def __init__(self, lang: str):
        self.lang, self.rtl = lang, lang == "ar"
        self.d = Document()
        sec = self.d.sections[0]
        sec.orientation = WD_ORIENT.PORTRAIT
        sec.page_width, sec.page_height = Mm(210), Mm(297)
        sec.left_margin = sec.right_margin = Mm(16)
        sec.top_margin, sec.bottom_margin = Mm(14), Mm(16)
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
        st.paragraph_format.space_after = Pt(3)
        self.width = Mm(178)

    # ---- text helpers
    def para(self, container, text: str = "", size: float = 10, bold: bool = False, color: str = tx.INK, after: float = 3, before: float = 0, align=None):
        p = container.add_paragraph() if hasattr(container, "add_paragraph") else container
        if self.rtl:
            ppr = p._p.get_or_add_pPr()
            ppr.append(OxmlElement("w:bidi"))
        p.alignment = align if align is not None else (WD_ALIGN_PARAGRAPH.RIGHT if self.rtl else WD_ALIGN_PARAGRAPH.LEFT)
        p.paragraph_format.space_after, p.paragraph_format.space_before = Pt(after), Pt(before)
        if text:
            self.run(p, text, size, bold, color)
        return p

    def run(self, p, text: str, size: float = 10, bold: bool = False, color: str = tx.INK):
        if self.rtl:
            text = re.sub(r"([+\-]?\d[\d,.]*%?)", "\u202a\\1\u202c", text)  # LTR embedding: "-16%" / "+0.16" keep the sign in front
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

    def cell(self, cell, text: str, size: float = 9.5, bold: bool = False, color: str = tx.INK, align=None):
        p = cell.paragraphs[0]
        self.para(p, text, size, bold, color, after=0, align=align)
        return p

    def table(self, rows: int, cols: int, widths_mm: list[float]):
        tb = self.d.add_table(rows=rows, cols=cols)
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
        _cell_margins(tb)
        return tb

    def grid(self, head: list[str], rows: list[list[str]], widths: list[float], first_bold: bool = True):
        tb = self.table(len(rows) + 1, len(head), widths)
        _borders(tb)
        for i, h in enumerate(head):
            self.cell(tb.rows[0].cells[i], h, 8.5, True, "FFFFFF")
            _shade(tb.rows[0].cells[i], tx.BRAND)
        hdr = tb.rows[0]._tr.get_or_add_trPr()
        th = OxmlElement("w:tblHeader")
        hdr.append(th)
        for r, row in enumerate(rows, 1):
            for i, v in enumerate(row):
                self.cell(tb.rows[r].cells[i], v, 9.5, first_bold and i == 0)
        return tb

    def kpis(self, items: list[tuple[str, str, str, str | None]]):
        n = len(items)
        tb = self.table(1, n * 2 - 1, sum(([42, 3] for _ in range(n)), [])[:-1])
        for i, (label, value, sub, tone) in enumerate(items):
            c = tb.rows[0].cells[i * 2]
            _shade(c, {"good": tx.GREEN_BG, "watch": tx.AMBER_BG}.get(tone or "", "#F6F7F5"))
            self.cell(c, label, 8, True, tx.MUTED)
            self.para(c, value, (15 if self.rtl else 17) if len(value) < 14 else 12, True, tx.GREEN if tone == "good" else tx.AMBER if tone == "watch" else tx.INK, after=0)
            self.para(c, sub, 8, False, tx.MUTED, after=2)
        return tb

    def save(self) -> bytes:
        b = io.BytesIO()
        self.d.save(b)
        return b.getvalue()


def _footer(doc: Doc, lang: str):
    sec = doc.d.sections[0]
    p = sec.footer.paragraphs[0]
    doc.para(p, f"{t('footer', lang)}  ·  ", 8, False, tx.MUTED, after=0)
    r = p.add_run()
    for kind, txt in (("begin", None), (None, "PAGE"), ("end", None)):
        if kind:
            fc = OxmlElement("w:fldChar")
            fc.set(qn("w:fldCharType"), kind)
            r._r.append(fc)
        else:
            it = OxmlElement("w:instrText")
            it.set(qn("xml:space"), "preserve")
            it.text = txt
            r._r.append(it)
    r.font.size = Pt(8)


def render(d: dict, lang: str = "en") -> bytes:
    doc = Doc(lang)
    rtl = doc.rtl
    tot = d["totals"]
    cur = tot.get("currency") or ""
    season = d["season"]["name"] if d["season"] else t("all_seasons", lang)
    _footer(doc, lang)

    # ---- header band with the logo
    band = doc.table(1, 2, [26, 152])
    for c in band.rows[0].cells:
        _shade(c, tx.BRAND)
    lc, tc = band.rows[0].cells
    logo = PILImage.open(tx.LOGO_WHITE)
    logo.thumbnail((220, 220))
    lb = io.BytesIO()
    logo.save(lb, "PNG")
    lb.seek(0)
    lp = lc.paragraphs[0]
    lp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    lp.add_run().add_picture(lb, width=Mm(19))
    doc.cell(tc, t("title", lang), 22, True, "FFFFFF")
    doc.para(tc, f"{d['org']} · {season} · {t('generated', lang, d=d['generated'])}", 10, False, "FFFFFF", after=4)
    doc.para(doc.d, "", after=4)

    # ---- at a glance
    doc.para(doc.d, t("at_a_glance", lang), 15, True, before=4)
    saved = tot["inputs_saved"]
    money = sum(x["money"] for x in saved) if saved else 0
    sv = (f"{tx.n(money, 0, sign=True)} {saved[0]['currency']}" if money else " · ".join(
        f"{tx.n(x['saved'], 0, sign=True)} {tx.unit(x['quantity_unit'] or '', lang)}" for x in saved[:2])) if saved else "—"
    ss = " · ".join(f"{x['name']}: {tx.n(x['saved'], 0, sign=True)} {tx.unit(x['quantity_unit'] or '', lang)}" for x in saved[:2]) if saved else t("no_rx", lang)
    gain = tot.get("vra_gain")
    doc.kpis([
        (t("production", lang), f"{tx.n(tot['production_t'], 0)} {tx.unit('t', lang)}",
         t("harvested_of", lang, h=tot["harvested_fields"], n=tot["fields"], a=tx.n(tot["harvested_ha"], 0)), None),
        (t("avg_yield", lang), f"{tx.n(tot['mean_t_ha'], 2)} {tx.unit('t/ha', lang)}", t("across_harvested", lang), None),
        (t("input_saved", lang), sv, ss, "good" if saved and sum(x["saved"] for x in saved) > 0 else None),
        (t("vra_earned", lang), f"{tx.n(gain, 0, sign=True)} {cur}" if gain is not None else "—",
         t("per_ha", lang, v=f"{tx.n(tot['vra_gain_ha'], 0, sign=True)} {cur}") if gain is not None else t("needs_trial", lang),
         None if gain is None else "good" if gain >= 0 else "watch"),
    ])

    # ---- results by field
    doc.para(doc.d, t("field_results", lang), 13, True, before=10)
    rows = []
    for f in d["fields"]:
        h = f["harvest"]
        rows.append([f["name"], tx.crop(f["crop"], lang) or "—", tx.n(f["area_ha"], 1), tx.n(h["mean_t_ha"], 2) if h else "—",
                     t(f"status_{f['status']}", lang), tx.message(f, lang)])
    tb = doc.grid([t("col_field", lang), t("col_crop", lang), t("col_area", lang), t("col_yield", lang), t("col_status", lang), t("col_result", lang)],
                  rows, [32, 26, 17, 19, 18, 66])
    for i, f in enumerate(d["fields"], 1):
        col, bg = STATUS_HEX[f["status"]]
        c = tb.rows[i].cells[4]
        _shade(c, bg)
        for r in c.paragraphs[0].runs:
            r.font.color.rgb, r.font.bold = _rgb(col), True

    # ---- next season
    doc.para(doc.d, "", after=2)
    box = doc.table(1, 1, [178])
    _shade(box.rows[0].cells[0], tx.GREEN_BG)
    bc = box.rows[0].cells[0]
    doc.cell(bc, t("next_season", lang), 13, True, tx.GREEN)
    acts = [tx.action_text(a, lang) for a in d["actions"]] or [t("act_none", lang)]
    for i, a in enumerate(acts, 1):
        doc.para(bc, f"{i}.  {a}", 10, after=2)
    work = t("ops_done", lang, n=tot["operations_total"]) + (" · " + t("machine_hours", lang, h=tx.n(tot["machine_hours"], 0), a=tx.n(tot["machine_ha"], 0))
                                                             if tot["machine_hours"] else "")
    doc.para(doc.d, t("activity", lang), 12, True, before=10)
    doc.para(doc.d, work, 10)

    # ---- one section per harvested field
    for f in d["fields"]:
        h = f["harvest"]
        if not h:
            continue
        doc.d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        col, bg = STATUS_HEX[f["status"]]
        p = doc.para(doc.d, "", after=0)
        doc.run(p, f["name"] + "   ", 18, True)
        doc.run(p, t(f"status_{f['status']}", lang), 11, True, col)
        meta = " · ".join(x for x in [tx.crop(f["crop"], lang), f"{tx.n(f['area_ha'], 1)} {'هكتار' if rtl else 'ha'}",
                                       t("harvested_on", lang, d=h["date"]) if h["date"] else ""] if x)
        doc.para(doc.d, meta, 9, False, tx.MUTED)
        doc.para(doc.d, tx.message(f, lang), 12, True, col, after=6)
        two = doc.table(1, 2, [86, 92])
        left, right = two.rows[0].cells
        if f["image"]:
            im = PILImage.open(io.BytesIO(f["image"])).convert("RGBA")
            flat = PILImage.new("RGB", im.size, "white")
            flat.paste(im, mask=im.split()[3])
            ib = io.BytesIO()
            flat.save(ib, "PNG")
            ib.seek(0)
            doc.cell(left, t("yield_map", lang), 8.5, True, tx.MUTED)
            ratio = im.size[1] / im.size[0]
            w = min(80, 78 / ratio)
            left.add_paragraph().add_run().add_picture(ib, width=Mm(w))
            rng = h.get("range") or [h.get("p10"), h.get("p90")]
            if rng and rng[0] is not None:
                doc.para(left, f"{t('low', lang)} {tx.n(rng[0], 1)}  →  {t('high', lang)} {tx.n(rng[1], 1)} {tx.unit('t/ha', lang)}", 8, False, tx.MUTED)
        e = f["economics"]
        vs = h.get("vs_expected_pct")
        g = e["totals"]["vra_gain_ha"] if e else None
        tr = f["trial"]
        lines = [(t("avg_yield", lang), f"{tx.n(h['mean_t_ha'], 2)} {tx.unit('t/ha', lang)}" + (f"  ({tx.n(vs, 0, sign=True)}% {t('col_expected', lang)})" if vs is not None else "")),
                 (t("production", lang), f"{tx.n(h['total_t'], 0)} {tx.unit('t', lang)}"),
                 (t("vra_earned", lang), f"{tx.n(g, 0, sign=True)} {e['currency']} / ha" if g is not None else "—"),
                 (t("col_trial", lang), f"{tx.n(tr['diff_t_ha'], 2, sign=True)} {tx.unit('t/ha', lang)}" + (f" {t('indicative', lang)}" if not tr["reliable"] else "")
                  if tr else "—")]
        first = True
        for label, value in lines:
            pp = right.paragraphs[0] if first else right.add_paragraph()
            first = False
            doc.para(pp, label, 8.5, True, tx.MUTED, after=0)
            doc.para(right, value, 13, True, after=5)
        if g is None and not tr:
            doc.para(right, t("needs_trial", lang), 8.5, False, tx.MUTED)
        if f["rx"]:
            doc.para(right, f"{t('prescription', lang)}: {f['rx']['name']} {'' if f['rx']['linked'] else t('guessed', lang)}", 9.5, True, before=4)
            for pr in f["rx"]["products"]:
                if pr.get("total") is not None:
                    doc.para(right, t("used_vs_flat", lang, p=pr["name"], u=tx.n(pr["total"], 0), q=tx.unit(pr.get("quantity_unit") or "", lang),
                                      d=tx.n(-(pr.get("difference_pct") or 0), 1, sign=True)), 9)
        else:
            doc.para(right, t("uniform", lang), 9.5, before=4)
        if f["zones"]:
            doc.para(doc.d, t("zones_title", lang), 13, True, before=10)
            ez = {z["zone_class"]: z for z in (e["zones"] if e else [])}
            u = e["product"]["unit"] if e else ""
            zr = []
            for z in f["zones"]:
                x = ez.get(z["zone_class"])
                zname = z.get("name") or ""
                zr.append([f"{t('col_zone', lang)} {z['zone_class']}" if not zname or re.fullmatch(r"Zone \d+", zname) else zname, tx.n(z["area_ha"], 1),
                           tx.n(z["mean_t_ha"], 2), f"{tx.n(z.get('vs_field_pct'), 0, sign=True)}%" if z.get("vs_field_pct") is not None else "—",
                           f"{tx.n(x['rate'], 0)} {tx.unit(u, lang)}" if x else "—",
                           f"{tx.n(x['margin_ha'], 0)} {e['currency']}" if x and x["margin_ha"] is not None else "—",
                           tx.advice_text(x["advice"], u, lang) if x else "—"])
            doc.grid([t("col_zone", lang), t("col_area", lang), t("col_yield", lang), t("col_vs_field", lang), t("col_rate", lang), t("col_margin", lang),
                      t("col_next", lang)], zr, [26, 18, 22, 18, 30, 28, 36])
            for x in ez.values():
                if x["advice"]["action"] != "test":
                    doc.para(doc.d, f"• {t('col_zone', lang)} {x['zone_class']}: {tx.reason(x['advice']['reason'], lang)}", 8.5, False, tx.MUTED, after=1)
        doc.para(doc.d, t("col_message", lang) + ":", 9, True, tx.MUTED, before=10)
        note = doc.table(1, 1, [178])
        _box(note)
        doc.cell(note.rows[0].cells[0], "", 10)
        doc.para(note.rows[0].cells[0], "", 10)

    # ---- how to read
    doc.para(doc.d, t("how_to_read", lang), 12, True, before=14)
    for k in ("note_1", "note_2", "note_3"):
        doc.para(doc.d, f"• {t(k, lang)}", 8.5, False, tx.MUTED, after=1)
    pr = ", ".join(f"{tx.crop(k.title(), lang)} {tx.n(v, 0)}" for k, v in (d.get("prices") or {}).items())
    doc.para(doc.d, t("prices_used", lang, p=pr) if pr else t("no_prices", lang), 8.5, False, tx.MUTED)
    doc.d.core_properties.title = f"{t('title', lang)} — {d['org']} — {season}"
    doc.d.core_properties.author = "AgroSyntra"
    return doc.save()

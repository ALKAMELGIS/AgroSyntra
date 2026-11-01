"""Season report — PDF (A4). Page 1 answers "how did the season go and what do I do next"; then one page per harvested field."""
from __future__ import annotations

import io
import re

import arabic_reshaper
from bidi.algorithm import get_display
from PIL import Image as PILImage
from reportlab.graphics.shapes import Circle, Drawing, Rect
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, Frame, Image, KeepTogether, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle

from app.services.season_report import texts as tx
from app.services.season_report.texts import t
from app.services.yield_maps import YIELD_RAMP

C = {k: colors.HexColor(getattr(tx, k)) for k in ("BRAND", "GREEN", "GREEN_BG", "AMBER", "AMBER_BG", "RED", "GREY", "GREY_BG", "INK", "MUTED", "LINE")}
STATUS = {"good": (C["GREEN"], C["GREEN_BG"]), "watch": (C["AMBER"], C["AMBER_BG"]), "nodata": (C["GREY"], C["GREY_BG"])}
W, H = A4
M = 16 * mm
CW = W - 2 * M
_fonts = False


def _register():
    global _fonts
    if _fonts:
        return
    for name, f in (("Plex", "Regular"), ("Plex-SB", "SemiBold"), ("Plex-B", "Bold")):
        pdfmetrics.registerFont(TTFont(name, str(tx.FONT_DIR / f"IBMPlexSansArabic-{f}.ttf")))
    pdfmetrics.registerFontFamily("Plex", normal="Plex", bold="Plex-B", italic="Plex", boldItalic="Plex-B")
    _fonts = True


_NUM = re.compile(r"([+\-]?\d[\d,.]*%?)")


class R:
    """Language-aware text: Arabic is reshaped, wrapped on logical text, then each line is reordered (bidi)."""

    def __init__(self, lang: str):
        self.lang, self.rtl = lang, lang == "ar"

    def s(self, text: str) -> str:
        if not (self.rtl and text):
            return text or ""
        marked = _NUM.sub("\u202a\\1\u202c", text)  # LTR embedding: "-16%" / "+0.16" keep their sign in front inside Arabic
        return get_display(arabic_reshaper.reshape(marked), base_dir="R").replace("\u202a", "").replace("\u202c", "")

    def lines(self, text: str, font: str, size: float, width: float) -> str:
        if not self.rtl:
            return _esc(text)
        out = []
        for para in (text or "").split("\n"):
            cur = ""
            for w in para.split(" "):
                cand = f"{cur} {w}".strip()
                if cur and pdfmetrics.stringWidth(arabic_reshaper.reshape(cand), font, size) > width:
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


def _esc(s: str) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _styles(rtl: bool) -> dict:
    al = TA_RIGHT if rtl else TA_LEFT
    base = dict(fontName="Plex", textColor=C["INK"], alignment=al)
    return {
        "h1": ParagraphStyle("h1", **{**base, "fontName": "Plex-B"}, fontSize=15, leading=20, spaceBefore=4, spaceAfter=6),
        "h2": ParagraphStyle("h2", **{**base, "fontName": "Plex-B"}, fontSize=12.5, leading=17, spaceBefore=8, spaceAfter=4),
        "body": ParagraphStyle("body", **base, fontSize=9.5, leading=14),
        "small": ParagraphStyle("small", **{**base, "textColor": C["MUTED"]}, fontSize=8, leading=11),
        "cell": ParagraphStyle("cell", **base, fontSize=8.8, leading=12),
        "cellb": ParagraphStyle("cellb", **{**base, "fontName": "Plex-SB"}, fontSize=8.8, leading=12),
        "th": ParagraphStyle("th", **{**base, "fontName": "Plex-SB", "textColor": C["MUTED"]}, fontSize=7.8, leading=10),
        "kpi": ParagraphStyle("kpi", **{**base, "fontName": "Plex-B"}, fontSize=19, leading=23),
        "kpil": ParagraphStyle("kpil", **{**base, "fontName": "Plex-SB", "textColor": C["MUTED"]}, fontSize=8, leading=10),
        "kpis": ParagraphStyle("kpis", **{**base, "textColor": C["MUTED"]}, fontSize=7.8, leading=10),
        "act": ParagraphStyle("act", **base, fontSize=9.5, leading=14),
        "center": ParagraphStyle("center", **{**base, "alignment": TA_CENTER}, fontSize=8, leading=10),
    }


def _dot(color, size=7) -> Drawing:
    d = Drawing(size + 2, size + 2)
    d.add(Circle(size / 2 + 1, size / 2 + 1, size / 2, fillColor=color, strokeColor=None))
    return d


def _ramp(w: float, h: float = 5) -> Drawing:
    d = Drawing(w, h)
    k = len(YIELD_RAMP)
    for i, c in enumerate(YIELD_RAMP):
        d.add(Rect(i * w / k, 0, w / k + 0.3, h, fillColor=colors.HexColor(c), strokeColor=None))
    return d


def _kpi(r: R, st: dict, label: str, value: str, sub: str, w: float, tone: str | None = None) -> tuple[list, object]:
    """Tile content (label, big value shrunk to fit on one line, sub-line) + its background; laid out by _tiles."""
    bg = {"good": C["GREEN_BG"], "watch": C["AMBER_BG"]}.get(tone or "", colors.HexColor("#F6F7F5"))
    size = st["kpi"].fontSize
    shown = r.s(value)
    while size > 11 and pdfmetrics.stringWidth(arabic_reshaper.reshape(value) if r.rtl else value, "Plex-B", size) > w - 18:
        size -= 1
    vs = ParagraphStyle("v", parent=st["kpi"], fontSize=size, leading=size + 4,
                        textColor=C["GREEN"] if tone == "good" else C["AMBER"] if tone == "watch" else C["INK"])
    return [r.P(label, st["kpil"], w - 18), Paragraph(_esc(shown), vs), r.P(sub, st["kpis"], w - 18)], bg


def _tiles(r: R, tiles: list[tuple[list, object]], widths: list[float], gap: float = 6) -> Table:
    """Equal-height tiles in one table (gaps are empty columns)."""
    cells, cw, style = [], [], [("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                                ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9)]
    order = list(zip(tiles, widths, strict=True))
    if r.rtl:
        order.reverse()
    for i, ((content, bg), w) in enumerate(order):
        if i:
            cells.append("")
            cw.append(gap)
        cells.append(content)
        cw.append(w)
        style.append(("BACKGROUND", (len(cells) - 1, 0), (len(cells) - 1, 0), bg))
        style.append(("ROUNDEDCORNERS", [6, 6, 6, 6]))
    tb = Table([cells], colWidths=cw)
    tb.setStyle(TableStyle([x for x in style if x[0] != "ROUNDEDCORNERS"]))
    return tb


def _table(r: R, st: dict, head: list[str], rows: list[list], widths: list[float], bold_first: bool = True) -> Table:
    data = [r.row([r.P(h, st["th"], w - 8) for h, w in zip(head, widths, strict=True)])]
    for row in rows:
        cells = []
        for i, (v, w) in enumerate(zip(row, widths, strict=True)):
            cells.append(v if not isinstance(v, str) else r.P(v, st["cellb" if (i == 0 and bold_first) else "cell"], w - 8))
        data.append(r.row(cells))
    tb = Table(data, colWidths=r.row(widths), repeatRows=1)
    tb.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 0.8, C["BRAND"]), ("LINEBELOW", (0, 1), (-1, -1), 0.3, C["LINE"]),
                            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                            ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4)]))
    return tb


def render(d: dict, lang: str = "en") -> bytes:
    _register()
    r = R(lang)
    st = _styles(r.rtl)
    buf = io.BytesIO()
    season = d["season"]["name"] if d["season"] else t("all_seasons", lang)
    subtitle = f"{d['org']} · {season} · {t('generated', lang, d=d['generated'])}"

    def first_page(c, doc):
        c.saveState()
        c.setFillColor(C["BRAND"])
        c.rect(0, H - 40 * mm, W, 40 * mm, fill=1, stroke=0)
        logo = ImageReader(str(tx.LOGO_WHITE))
        lx = W - M - 22 * mm if r.rtl else M
        c.drawImage(logo, lx, H - 33 * mm, 22 * mm, 22 * mm, mask="auto")
        c.setFillColor(colors.white)
        c.setFont("Plex-B", 22)
        title = r.s(t("title", lang))
        c.setFont("Plex", 10)
        sub = r.s(subtitle)
        if r.rtl:
            c.setFont("Plex-B", 22)
            c.drawRightString(lx - 6 * mm, H - 21 * mm, title)
            c.setFont("Plex", 10)
            c.drawRightString(lx - 6 * mm, H - 28 * mm, sub)
        else:
            c.setFont("Plex-B", 22)
            c.drawString(M + 28 * mm, H - 21 * mm, title)
            c.setFont("Plex", 10)
            c.drawString(M + 28 * mm, H - 28 * mm, sub)
        footer(c, doc)
        c.restoreState()

    def later_pages(c, doc):
        c.saveState()
        c.setFillColor(C["BRAND"])
        c.rect(0, H - 9 * mm, W, 9 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.setFont("Plex-SB", 8.5)
        txt = r.s(f"{t('title', lang)} · {d['org']} · {season}")
        (c.drawRightString(W - M, H - 6 * mm, txt) if r.rtl else c.drawString(M, H - 6 * mm, txt))
        footer(c, doc)
        c.restoreState()

    def footer(c, doc):
        c.setStrokeColor(C["LINE"])
        c.setLineWidth(0.5)
        c.line(M, 12 * mm, W - M, 12 * mm)
        c.setFillColor(C["MUTED"])
        c.setFont("Plex", 7.5)
        a, b = r.s(t("footer", lang)), r.s(t("page", lang, n=doc.page))
        if r.rtl:
            c.drawRightString(W - M, 8 * mm, a)
            c.drawString(M, 8 * mm, b)
        else:
            c.drawString(M, 8 * mm, a)
            c.drawRightString(W - M, 8 * mm, b)

    doc = BaseDocTemplate(buf, pagesize=A4, leftMargin=M, rightMargin=M, topMargin=16 * mm, bottomMargin=18 * mm,
                          title=f"{t('title', 'en')} — {d['org']} — {season}", author="AgroSyntra")
    doc.addPageTemplates([
        PageTemplate(id="first", frames=[Frame(M, 18 * mm, CW, H - 46 * mm - 18 * mm, id="f1", leftPadding=0, rightPadding=0)],
                     onPage=first_page, autoNextPageTemplate="later"),
        PageTemplate(id="later", frames=[Frame(M, 18 * mm, CW, H - 15 * mm - 18 * mm, id="f2", leftPadding=0, rightPadding=0)], onPage=later_pages)])
    tot = d["totals"]
    cur = tot.get("currency") or ""
    story: list = []

    # ---- 1. the season at a glance
    story.append(r.P(t("at_a_glance", lang), st["h1"], CW))
    kw = (CW - 3 * 6) / 4
    saved = tot["inputs_saved"]
    if saved:
        money = sum(x["money"] for x in saved)
        sv = f"{tx.n(money, 0, sign=True)} {saved[0]['currency']}" if money else " · ".join(
            f"{tx.n(x['saved'], 0, sign=True)} {tx.unit(x['quantity_unit'] or '', lang)}" for x in saved[:2])
        ss = " · ".join(f"{x['name']}: {tx.n(x['saved'], 0, sign=True)} {tx.unit(x['quantity_unit'] or '', lang)}" for x in saved[:2])
    else:
        sv, ss = "—", t("no_rx", lang)
    gain = tot.get("vra_gain")
    tiles = [
        _kpi(r, st, t("production", lang), f"{tx.n(tot['production_t'], 0)} {tx.unit('t', lang)}",
             t("harvested_of", lang, h=tot["harvested_fields"], n=tot["fields"], a=tx.n(tot["harvested_ha"], 0)), kw),
        _kpi(r, st, t("avg_yield", lang), f"{tx.n(tot['mean_t_ha'], 2)} {tx.unit('t/ha', lang)}", t("across_harvested", lang), kw),
        _kpi(r, st, t("input_saved", lang), sv, ss, kw, "good" if saved and sum(x["saved"] for x in saved) > 0 else None),
        _kpi(r, st, t("vra_earned", lang), f"{tx.n(gain, 0, sign=True)} {cur}" if gain is not None else "—",
             t("per_ha", lang, v=f"{tx.n(tot['vra_gain_ha'], 0, sign=True)} {cur}") if gain is not None else t("needs_trial", lang), kw,
             None if gain is None else "good" if gain >= 0 else "watch"),
    ]
    story += [_tiles(r, tiles, [kw] * 4), Spacer(1, 4 * mm)]

    # ---- 2. results by field (traffic light + one sentence)
    story.append(r.P(t("field_results", lang), st["h2"], CW))
    widths = [8 * mm, 34 * mm, 26 * mm, 18 * mm, 20 * mm, CW - 106 * mm]
    rows = []
    for f in d["fields"]:
        h = f["harvest"]
        rows.append([_dot(STATUS[f["status"]][0]), f["name"], tx.crop(f["crop"], lang) or "—", tx.n(f["area_ha"], 1),
                     tx.n(h["mean_t_ha"], 2) if h else "—", tx.message(f, lang)])
    story.append(_table(r, st, ["", t("col_field", lang), t("col_crop", lang), t("col_area", lang), t("col_yield", lang), t("col_result", lang)],
                        rows, widths, bold_first=False))
    story.append(Spacer(1, 2 * mm))
    legend = "   ".join(t(f"status_{k}", lang) for k in ("good", "watch", "nodata"))
    lg = Table([r.row([_dot(STATUS["good"][0], 6), r.P(t("status_good", lang), st["small"], 20 * mm), _dot(STATUS["watch"][0], 6),
                       r.P(t("status_watch", lang), st["small"], 20 * mm), _dot(STATUS["nodata"][0], 6), r.P(t("status_nodata", lang), st["small"], 25 * mm)])],
               colWidths=r.row([4 * mm, 22 * mm, 4 * mm, 22 * mm, 4 * mm, 27 * mm]), hAlign="RIGHT" if r.rtl else "LEFT")
    lg.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 1), ("RIGHTPADDING", (0, 0), (-1, -1), 1)]))
    del legend
    story += [lg, Spacer(1, 3 * mm)]

    # ---- 3. next season: what to do (the part an owner acts on)
    acts = [tx.action_text(a, lang) for a in d["actions"]] or [t("act_none", lang)]
    items = [[r.P(f"{i}.  {a}" if not r.rtl else f"{a}  .{i}", st["act"], CW - 16)] for i, a in enumerate(acts, 1)]
    box = Table([[r.P(t("next_season", lang), st["h2"], CW - 16)], *items], colWidths=[CW])
    box.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), C["GREEN_BG"]), ("LINEBEFORE" if not r.rtl else "LINEAFTER", (0, 0), (0, -1), 3, C["GREEN"]),
                             ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 3),
                             ("BOTTOMPADDING", (0, -1), (-1, -1), 8)]))
    story += [KeepTogether([box]), Spacer(1, 3 * mm)]
    work = t("ops_done", lang, n=tot["operations_total"])
    if tot["machine_hours"]:
        work += " · " + t("machine_hours", lang, h=tx.n(tot["machine_hours"], 0), a=tx.n(tot["machine_ha"], 0))
    story += [r.P(t("activity", lang), st["h2"], CW), r.P(work, st["body"], CW)]

    # ---- 4. one page per harvested field
    for f in d["fields"]:
        h = f["harvest"]
        if not h:
            continue
        story.append(PageBreak())
        col, bg = STATUS[f["status"]]
        head = Table([r.row([_dot(col, 10), r.P(f["name"], st["h1"], CW - 70 * mm),
                             r.P(t(f"status_{f['status']}", lang), ParagraphStyle("pill", parent=st["cellb"], textColor=col, alignment=TA_CENTER), 30 * mm)])],
                     colWidths=r.row([7 * mm, CW - 45 * mm, 38 * mm]))
        head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 2), ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                                  ("BACKGROUND", (2 if not r.rtl else 0, 0), (2 if not r.rtl else 0, 0), bg), ("ROUNDEDCORNERS", [6, 6, 6, 6])]))
        meta = " · ".join(x for x in [tx.crop(f["crop"], lang), f"{tx.n(f['area_ha'], 1)} {'هكتار' if r.rtl else 'ha'}",
                                       t("harvested_on", lang, d=h["date"]) if h["date"] else ""] if x)
        story += [head, r.P(meta, st["small"], CW), Spacer(1, 2 * mm), r.P(tx.message(f, lang), ParagraphStyle("lead", parent=st["body"], fontName="Plex-SB",
                                                                                                                  fontSize=11, leading=16, textColor=col), CW),
                  Spacer(1, 3 * mm)]
        # map + key figures side by side
        left_w, right_w = 82 * mm, CW - 88 * mm
        left: list = []
        if f["image"]:
            im = PILImage.open(io.BytesIO(f["image"])).convert("RGBA")
            canvas_im = PILImage.new("RGB", im.size, "white")
            canvas_im.paste(im, mask=im.split()[3])
            b = io.BytesIO()
            canvas_im.save(b, "PNG")
            b.seek(0)
            ratio = im.size[1] / im.size[0]
            iw = left_w
            ih = min(iw * ratio, 78 * mm)
            iw = ih / ratio
            left += [r.P(t("yield_map", lang), st["th"], left_w), Image(b, iw, ih)]
            rng = h.get("range") or [h.get("p10"), h.get("p90")]
            if rng and rng[0] is not None:
                lgd = Table([r.row([r.P(f"{tx.n(rng[0], 1)} · {t('low', lang)}", st["small"], 24 * mm), _ramp(30 * mm),
                                    r.P(f"{t('high', lang)} · {tx.n(rng[1], 1)} {tx.unit('t/ha', lang)}", st["small"], 30 * mm)])],
                            colWidths=r.row([25 * mm, 32 * mm, 30 * mm]), hAlign="RIGHT" if r.rtl else "LEFT")
                lgd.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 1), ("RIGHTPADDING", (0, 0), (-1, -1), 1)]))
                left.append(lgd)
        kw2 = (right_w - 6) / 2
        e = f["economics"]
        vs = h.get("vs_expected_pct")
        figs = [
            _kpi(r, st, t("avg_yield", lang), f"{tx.n(h['mean_t_ha'], 2)} {tx.unit('t/ha', lang)}",
                 f"{tx.n(vs, 0, sign=True)}% · {t('col_expected', lang)}" if vs is not None else " ", kw2, None if vs is None else "good" if vs >= -5 else "watch"),
            _kpi(r, st, t("production", lang), f"{tx.n(h['total_t'], 0)} {tx.unit('t', lang)}", f"{tx.n(f['area_ha'], 1)} {'هكتار' if r.rtl else 'ha'}", kw2),
        ]
        g = e["totals"]["vra_gain_ha"] if e else None
        figs2 = [_kpi(r, st, t("vra_earned", lang), f"{tx.n(g, 0, sign=True)} {e['currency']}" if g is not None else "—",
                      t("per_ha", lang, v="") .strip() if g is not None else t("needs_trial", lang), kw2, None if g is None else "good" if g >= 0 else "watch")]
        tr = f["trial"]
        figs2.append(_kpi(r, st, t("col_trial", lang), f"{tx.n(tr['diff_t_ha'], 2, sign=True)} {tx.unit('t/ha', lang)}" if tr else "—",
                          (t("indicative", lang) if tr and not tr["reliable"] else t("vs_uniform", lang)) if tr else t("needs_trial", lang), kw2))
        right: list = [_tiles(r, figs, [kw2, kw2]), Spacer(1, 6), _tiles(r, figs2, [kw2, kw2]), Spacer(1, 6)]
        if f["rx"]:
            right.append(r.P(f"{t('prescription', lang)}: {f['rx']['name']} {'' if f['rx']['linked'] else t('guessed', lang)}", st["cellb"], right_w))
            for p in f["rx"]["products"]:
                if p.get("total") is not None:
                    right.append(r.P(t("used_vs_flat", lang, p=p["name"], u=tx.n(p["total"], 0), q=tx.unit(p.get("quantity_unit") or "", lang),
                                       d=tx.n(-(p.get("difference_pct") or 0), 1, sign=True)), st["cell"], right_w))
        else:
            right.append(r.P(t("uniform", lang), st["cell"], right_w))
        if tr:
            right.append(r.P(t("trial_result", lang, s=tx.n(tr["diff_t_ha"], 2, sign=True)) + (f" {t('indicative', lang)}" if not tr["reliable"] else ""),
                             st["cell"], right_w))
        two = Table([r.row([left, right])], colWidths=r.row([left_w + 6 * mm, right_w]))
        two.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
        story += [two, Spacer(1, 5 * mm)]
        # zones
        if f["zones"]:
            story.append(r.P(t("zones_title", lang), st["h2"], CW))
            ez = {z["zone_class"]: z for z in (e["zones"] if e else [])}
            u = e["product"]["unit"] if e else ""
            zrows = []
            for z in f["zones"]:
                x = ez.get(z["zone_class"])
                zname = z.get("name") or ""
                zrows.append([f"{t('col_zone', lang)} {z['zone_class']}" if not zname or re.fullmatch(r"Zone \d+", zname) else zname, tx.n(z["area_ha"], 1), tx.n(z["mean_t_ha"], 2),
                              f"{tx.n(z.get('vs_field_pct'), 0, sign=True)}%" if z.get("vs_field_pct") is not None else "—",
                              f"{tx.n(x['rate'], 0)} {tx.unit(u, lang)}" if x else "—",
                              f"{tx.n(x['margin_ha'], 0)} {e['currency']}" if x and x["margin_ha"] is not None else "—",
                              tx.advice_text(x["advice"], u, lang) if x else "—"])
            zw = [30 * mm, 18 * mm, 22 * mm, 18 * mm, 28 * mm, 26 * mm, CW - 142 * mm]
            story.append(_table(r, st, [t("col_zone", lang), t("col_area", lang), t("col_yield", lang), t("col_vs_field", lang), t("col_rate", lang),
                                        t("col_margin", lang), t("col_next", lang)], zrows, zw))
            story.append(Spacer(1, 2 * mm))
            for x in ez.values():
                if x["advice"]["action"] in ("increase", "decrease", "keep"):
                    w_ = f"{t('col_zone', lang)} {x['zone_class']}: {tx.reason(x['advice']['reason'], lang)}"
                    story.append(r.P(f"• {w_}" if not r.rtl else f"{w_} •", st["small"], CW))

    # ---- 5. how to read
    story += [Spacer(1, 6 * mm), r.P(t("how_to_read", lang), st["h2"], CW)]
    for k in ("note_1", "note_2", "note_3"):
        story.append(r.P(f"• {t(k, lang)}" if not r.rtl else f"{t(k, lang)} •", st["small"], CW))
    pr = ", ".join(f"{tx.crop(k.title(), lang)} {tx.n(v, 0)}" for k, v in (d.get("prices") or {}).items())
    story.append(r.P(t("prices_used", lang, p=pr) if pr else t("no_prices", lang), st["small"], CW))

    doc.build(story)
    return buf.getvalue()

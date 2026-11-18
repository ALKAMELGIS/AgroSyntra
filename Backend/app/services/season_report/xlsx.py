"""Season report — Excel: a one-sheet summary to read (same wording and order as the PDF), then every number in filterable sheets."""

from __future__ import annotations

import io
import math

from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from PIL import Image as PILImage

from app.services.season_report import texts as tx
from app.services.season_report.texts import t
from app.services.season_report.view import build


def _hex(c: str) -> str:
    return c.lstrip("#").upper()


def _fill(c: str) -> PatternFill:
    return PatternFill("solid", fgColor=_hex(c))


TILE = "#F6F7F5"
TONE_FILL = {"good": _fill(tx.GREEN_BG), "watch": _fill(tx.AMBER_BG), None: _fill(TILE)}
TONE_FONT = {"good": _hex(tx.GREEN), "watch": _hex(tx.AMBER), None: _hex(tx.INK)}
STATUS_FILL = {"good": _fill(tx.GREEN_BG), "watch": _fill(tx.AMBER_BG), "nodata": _fill(tx.GREY_BG)}
STATUS_FONT = {"good": _hex(tx.GREEN), "watch": _hex(tx.AMBER), "nodata": _hex(tx.MUTED)}
THIN = Side(style="thin", color=_hex(tx.LINE))
GAP = Side(style="thick", color="FFFFFF")
FONT = "Calibri"


def F(size: float = 10, bold: bool = False, color: str = tx.INK) -> Font:  # noqa: N802 - tiny style helper
    return Font(name=FONT, size=size, bold=bold, color=_hex(color) if color.startswith("#") else color)


class Sheet:
    """Summary-sheet writer: columns A (accent bar) · B–G content; RTL sheets mirror automatically."""

    COLS = [1.6, 13, 24, 18, 12, 12, 48]

    def __init__(self, ws, rtl: bool):
        self.ws, self.rtl, self.r = ws, rtl, 1
        ws.sheet_view.rightToLeft = rtl
        ws.sheet_view.showGridLines = False
        for i, w in enumerate(self.COLS, 1):
            ws.column_dimensions[get_column_letter(i)].width = w

    def al(self, h: str | None = None, wrap: bool = False, v: str = "center") -> Alignment:
        return Alignment(horizontal=h or ("right" if self.rtl else "left"), vertical=v, wrap_text=wrap, readingOrder=2 if self.rtl else 1)

    def put(self, col: int, value, font: Font | None = None, fill: PatternFill | None = None, align: Alignment | None = None, fmt: str | None = None):
        c = self.ws.cell(row=self.r, column=col, value=value)
        c.font = font or F()
        c.alignment = align or self.al()
        if fill:
            c.fill = fill
        if fmt:
            c.number_format = fmt
        return c

    def merge(self, c1: int, c2: int, value, font=None, fill=None, align=None):
        if c2 > c1:
            self.ws.merge_cells(start_row=self.r, start_column=c1, end_row=self.r, end_column=c2)
        c = self.put(c1, value, font, fill, align)
        if fill:
            for col in range(c1 + 1, c2 + 1):
                self.ws.cell(row=self.r, column=col).fill = fill
        return c

    def height(self, h: float):
        self.ws.row_dimensions[self.r].height = h

    def section(self, title: str):
        self.r += 2
        self.put(1, None, fill=_fill(tx.GREEN))
        self.merge(2, 7, title, F(13, True))
        self.height(22)
        self.r += 1
        self.height(6)

    def tile_rows(self, items: list[dict]):
        """One row per figure: label · big value · detail, on the tile colour — the PDF tiles read top to bottom."""
        for k in items:
            self.r += 1
            fill = TONE_FILL[k.get("tone")]
            self.merge(2, 3, k["label"], F(10, True, tx.MUTED), fill)
            self.merge(4, 5, k["value"], Font(name=FONT, size=15, bold=True, color=TONE_FONT[k.get("tone")]), fill)
            self.merge(6, 7, k["sub"], F(9, False, tx.MUTED), fill, self.al(wrap=True))
            for col in range(2, 8):
                self.ws.cell(row=self.r, column=col).border = Border(bottom=GAP)
            self.height(30)

    def head(self, cells: list[tuple[int, int, str]], center: set[int] = frozenset()):
        self.r += 1
        for c1, c2, txt in cells:
            self.merge(c1, c2, txt, F(9, True, tx.MUTED), _fill(tx.GREY_BG), self.al("center" if c1 in center else None, True))
        self.height(30)


def _lines(text: str, width_chars: float) -> int:
    return max(1, math.ceil(len(text) / max(width_chars, 1)))


def _data_sheet(wb, title: str, rtl: bool, head: list[str], rows: list[list], widths: list[int], fmts: dict[int, str], center: set[int], freeze: str):
    ws = wb.create_sheet(title[:31])
    ws.sheet_view.rightToLeft = rtl
    ws.sheet_view.showGridLines = False
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    side = "right" if rtl else "left"
    for i, h in enumerate(head, 1):
        c = ws.cell(row=1, column=i, value=h)
        c.font = F(9.5, True, tx.INK)
        c.fill = _fill(tx.GREY_BG)
        c.border = Border(bottom=Side(style="medium", color=_hex(tx.BRAND)))
        c.alignment = Alignment(horizontal="center" if i in center else side, vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 32
    for r, row in enumerate(rows, 2):
        for i, v in enumerate(row, 1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = F(10, i == 1)
            c.border = Border(bottom=THIN)
            c.alignment = Alignment(horizontal="center" if i in center else side, vertical="center", wrap_text=isinstance(v, str) and len(v) > widths[i - 1])
            if i in fmts and isinstance(v, (int, float)):
                c.number_format = fmts[i]
        ws.row_dimensions[r].height = 20
    ws.freeze_panes = freeze
    ws.auto_filter.ref = f"A1:{get_column_letter(len(head))}{max(2, len(rows) + 1)}"
    return ws


def band(s: Sheet, title: str, subtitle: str):
    """Brand band with the logo (unchanged), title and subtitle on rows 1–4."""
    ws = s.ws
    for r in range(1, 5):
        for c in range(1, 8):
            ws.cell(row=r, column=c).fill = _fill(tx.BRAND)
    logo = PILImage.open(tx.LOGO_WHITE)
    logo.thumbnail((56, 56))
    b = io.BytesIO()
    logo.save(b, "PNG")
    b.seek(0)
    img = XLImage(b)
    img.anchor = "B2"
    ws.add_image(img)
    ws.row_dimensions[1].height = 8
    s.r = 2
    s.merge(3, 7, title, F(20, True, "FFFFFF"), _fill(tx.BRAND), s.al(v="bottom"))
    s.height(30)
    s.r = 3
    s.merge(3, 7, subtitle, F(10, False, "#CFE3D6"), _fill(tx.BRAND), s.al(v="top"))
    s.height(20)
    s.r = 4
    s.height(8)


def print_setup(wb, summary, footer: str, lang: str):
    summary.page_setup.orientation = "portrait"
    summary.page_setup.paperSize = summary.PAPERSIZE_A4
    summary.sheet_properties.pageSetUpPr.fitToPage = True
    summary.page_setup.fitToWidth, summary.page_setup.fitToHeight = 1, 0
    summary.print_options.horizontalCentered = True
    summary.page_margins.left = summary.page_margins.right = 0.4
    for s_ in wb.worksheets:
        s_.sheet_properties.tabColor = _hex(tx.BRAND)
        s_.oddFooter.left.text = footer
        s_.oddFooter.right.text = t("page_of", lang, n="&P", m="&N")
        if s_ is not summary:
            s_.page_setup.orientation = "landscape"
            s_.page_setup.paperSize = s_.PAPERSIZE_A4
            s_.sheet_properties.pageSetUpPr.fitToPage = True
            s_.page_setup.fitToWidth, s_.page_setup.fitToHeight = 1, 0
            s_.print_title_rows = "1:1"


def render(d: dict, lang: str = "en") -> bytes:
    v = build(d, lang)
    rtl = v["rtl"]
    wb = Workbook()
    ws = wb.active
    ws.title = t("summary_sheet", lang)[:31]
    s = Sheet(ws, rtl)

    band(s, v["title"], v["subtitle"])

    # ---- the season at a glance
    s.section(v["h"]["at_a_glance"])
    s.tile_rows(v["kpis"])

    # ---- results by field
    s.section(v["h"]["field_results"])
    cr = v["cols_results"]
    s.head([(2, 2, cr[0]), (3, 3, cr[1]), (4, 4, cr[2]), (5, 5, cr[3]), (6, 6, cr[4]), (7, 7, cr[5])], center={2, 5, 6})
    for x, f in zip(v["results"], d["fields"], strict=True):
        s.r += 1
        s.put(2, x["status_label"], F(9.5, True, "#" + STATUS_FONT[x["status"]]), STATUS_FILL[x["status"]], s.al("center"))
        s.put(3, x["name"], F(10, True))
        s.put(4, x["crop"])
        s.put(5, f["area_ha"], align=s.al("center"), fmt="0.0")
        s.put(6, f["harvest"]["mean_t_ha"] if f["harvest"] else "—", align=s.al("center"), fmt="0.00")
        s.put(7, x["message"], align=s.al(wrap=True))
        for col in range(2, 8):
            ws.cell(row=s.r, column=col).border = Border(bottom=THIN)
        s.height(max(22, 15 * _lines(x["message"], 50) + 6))

    # ---- next season: what to do
    s.section(v["h"]["next_season"])
    for i, a in enumerate(v["actions"], 1):
        s.r += 1
        s.put(2, i, F(11, True, "FFFFFF"), _fill(tx.GREEN), s.al("center"))
        s.merge(3, 7, a, F(10.5), _fill(tx.GREEN_BG), s.al(wrap=True))
        for col in range(2, 8):
            ws.cell(row=s.r, column=col).border = Border(bottom=GAP)
        s.height(max(24, 15 * _lines(a, 105) + 8))

    # ---- work done
    s.section(v["h"]["activity"])
    s.tile_rows(v["work"])

    # ---- how to read
    s.section(v["h"]["how_to_read"])
    for n_ in v["notes"]:
        s.r += 1
        s.merge(2, 7, f"•  {n_}", F(9, False, tx.MUTED), align=s.al(wrap=True))
        s.height(max(16, 13 * _lines(n_, 120) + 3))

    # ---- fields (every number, filterable)
    cur = tx.cur(d["totals"].get("currency") or "", lang)
    head = [
        t("col_field", lang),
        t("col_crop", lang),
        t("col_area", lang),
        t("col_harvest", lang),
        t("col_yield", lang),
        t("col_expected", lang),
        t("col_vs_expected", lang),
        t("col_production", lang),
        t("col_rx", lang),
        t("col_input_vs_uniform", lang),
        t("col_trial", lang) + f", {tx.unit('t/ha', lang)}",
        t("col_vra", lang) + (f", {cur}" if cur else ""),
        t("col_status", lang),
        t("col_message", lang),
    ]
    rows = []
    for f in d["fields"]:
        h = f["harvest"] or {}
        e = f["economics"]
        pr0 = (f["rx"] or {}).get("products") or [{}]
        rows.append(
            [
                f["name"],
                tx.crop(f["crop"], lang),
                f["area_ha"],
                tx.date(h.get("date"), lang) or None,
                h.get("mean_t_ha"),
                f["expected_t_ha"],
                (round(h["vs_expected_pct"], 1) or 0.0) if h.get("vs_expected_pct") is not None else None,
                h.get("total_t"),
                (f["rx"] or {}).get("name") or t("uniform", lang).split(" —")[0],
                (round(-pr0[0]["difference_pct"], 1) or 0.0) if f["rx"] and pr0[0].get("difference_pct") is not None else None,
                (f["trial"] or {}).get("diff_t_ha"),
                e["totals"]["vra_gain_ha"] if e else None,
                t(f"status_{f['status']}", lang),
                tx.message(f, lang),
            ]
        )
    ws2 = _data_sheet(
        wb,
        t("fields_sheet", lang),
        rtl,
        head,
        rows,
        [20, 16, 10, 14, 11, 12, 11, 12, 26, 14, 13, 16, 11, 46],
        {3: "0.0", 5: "0.00", 6: "0.00", 7: "+0.0;-0.0;0", 8: "#,##0", 10: "+0.0;-0.0;0", 11: "+0.00;-0.00;0", 12: "+#,##0;-#,##0;0"},
        {3, 4, 5, 6, 7, 8, 10, 11, 12, 13},
        "B2",
    )
    for i, f in enumerate(d["fields"], 2):
        c = ws2.cell(row=i, column=13)
        c.fill, c.font = STATUS_FILL[f["status"]], F(10, True, "#" + STATUS_FONT[f["status"]])

    # ---- zones
    zh = [
        t("col_field", lang),
        t("col_zone", lang),
        t("col_area", lang),
        t("col_yield", lang),
        t("col_vs_field", lang) + ", %",
        t("col_rate", lang),
        t("col_margin", lang) + (f", {cur}" if cur else ""),
        t("col_trial", lang) + f", {tx.unit('t/ha', lang)}",
        t("col_next", lang),
        t("col_reason", lang),
    ]
    zrows = []
    for f in d["fields"]:
        e = f["economics"]
        ez = {z["zone_class"]: z for z in (e["zones"] if e else [])}
        u = e["product"]["unit"] if e else ""
        for z in f["zones"]:
            x = ez.get(z["zone_class"])
            vf = z.get("vs_field_pct")
            zrows.append(
                [
                    f["name"],
                    z["zone_class"],
                    z["area_ha"],
                    z["mean_t_ha"],
                    (round(vf) or 0) if vf is not None else None,
                    f"{tx.n(x['rate'], 0)} {tx.unit(u, lang)}" if x else None,
                    x["margin_ha"] if x else None,
                    (x["trial"] or {}).get("d_yield_t_ha") if x else None,
                    tx.advice_text(x["advice"], u, lang) if x else "",
                    tx.reason(x["advice"]["reason"], lang) if x else "",
                ]
            )
    ws3 = _data_sheet(wb, t("zones_sheet", lang), rtl, zh, zrows, [20, 9, 10, 11, 11, 15, 14, 13, 22, 60], {3: "0.0", 4: "0.00", 5: "+0;-0;0", 7: "#,##0", 8: "+0.00;-0.00;0"}, {2, 3, 4, 5, 6, 7, 8}, "C2")
    for i, row in enumerate(zrows, 2):
        if row[8] and any(row[8].startswith(t(k, lang).split(" ")[0]) for k in ("adv_increase", "adv_decrease")):
            ws3.cell(row=i, column=9).font = F(10, True, tx.GREEN)

    # ---- next season
    ws4 = _data_sheet(wb, t("actions_sheet", lang), rtl, ["#", t("col_action", lang)], [[i, a] for i, a in enumerate(v["actions"], 1)], [6, 100], {}, {1}, "A2")
    for i in range(2, len(v["actions"]) + 2):
        c = ws4.cell(row=i, column=1)
        c.fill, c.font = _fill(tx.GREEN), F(10, True, "FFFFFF")
        ws4.cell(row=i, column=2).font = F(10.5)
        ws4.row_dimensions[i].height = 24

    print_setup(wb, ws, v["footer"], lang)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

"""Map and zone blocks shared by the reports (weekly brief, water use, scouting sheet): index maps side by side with
their legend, and the zone map with a table that compares the zones."""

from __future__ import annotations

from reportlab.graphics.shapes import Drawing, Rect
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, Spacer, Table, TableStyle

from app.services.season_report import texts as stx
from app.services.season_report.pdf import CW, C, _flat_png, _ramp, _section, _table

n = stx.n
T = {
    "maps": {"en": "Maps of the field", "ar": "خرائط الحقل"},
    "zones": {"en": "Zones compared", "ar": "مقارنة المناطق"},
    "cap": {"en": "{ix} · {d} · field {m}", "ar": "{ix} · {d} · الحقل {m}"},
    "low": {"en": "low", "ar": "منخفض"},
    "high": {"en": "high", "ar": "مرتفع"},
    "z": {"en": "Zone {k}", "ar": "المنطقة {k}"},
    "z_low": {"en": "lowest", "ar": "الأضعف"},
    "z_high": {"en": "highest", "ar": "الأقوى"},
    "c_zone": {"en": "Zone", "ar": "المنطقة"},
    "c_area": {"en": "Area ha · share", "ar": "المساحة هكتار · النسبة"},
    "c_ndvi": {"en": "NDVI now", "ar": "NDVI الآن"},
    "c_d": {"en": "Change", "ar": "التغير"},
    "c_ndmi": {"en": "NDMI now", "ar": "NDMI الآن"},
    "c_level": {"en": "Level", "ar": "المستوى"},
    "c_uniform": {"en": "Uniform", "ar": "التجانس"},
    "c_stable": {"en": "Stable", "ar": "الثبات"},
    "c_clear": {"en": "Clear pixels %", "ar": "البكسلات الصافية %"},
    "gap": {"en": "Zone {hi} is {g} NDVI above zone {lo} ({p} %).", "ar": "المنطقة {hi} أعلى من المنطقة {lo} بفارق {g} في NDVI، أي بنسبة {p}٪."},
    "moved": {"en": "Since {d}, zone {k} changed most ({v}).", "ar": "منذ {d}، تغيّرت المنطقة {k} أكثر من غيرها بمقدار {v}."},
    "dry": {"en": "Driest leaves: zone {k} (NDMI {v}) — check the water reaching it.", "ar": "أجفّ أوراق في المنطقة {k}، وقيمة NDMI فيها {v} — افحص وصول الماء إليها."},
    "from_map": {
        "en": "Zone levels from the zone map ({name}); the latest image could not be read for zone averages.",
        "ar": "مستويات المناطق من خريطة المناطق ({name})؛ تعذّرت قراءة آخر صورة لحساب متوسطات المناطق.",
    },
    "live": {"en": "Zone averages from the clear images of {a}{b}, 10 m pixels inside each zone.", "ar": "متوسطات المناطق من الصور الصافية في {a}{b}، بكسلات 10 م داخل كل منطقة."},
    "and_before": {"en": " and {d}", "ar": " و{d}"},
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def _img(png: bytes, w: float, max_h: float) -> Image:
    b, (iw, ih) = _flat_png(png)
    h = min(w * ih / iw, max_h)
    return Image(b, h * iw / ih, h)


def _grid(r, cells: list, widths: list[float], valign: str = "TOP") -> Table:
    tb = Table([r.row(cells)], colWidths=r.row(widths))
    tb.setStyle(
        TableStyle(
            [("VALIGN", (0, 0), (-1, -1), valign), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]
        )
    )
    return tb


def _panel(r, st, lang: str, ix: str, m: dict, w: float, h: float) -> list:
    cap = ParagraphStyle("cap", parent=st["small"], fontName="Plex-SB", textColor=C["INK"], fontSize=8.2, leading=10.5)
    lab = ParagraphStyle("lab", parent=st["small"], fontSize=7, leading=9)
    leg = _grid(
        r, [r.P(t("low", lang), lab, 12 * mm), _ramp(w - 30 * mm, reverse=r.rtl, ramp=m["legend"]) if m.get("legend") else "", r.P(t("high", lang), lab, 12 * mm)], [13 * mm, w - 26 * mm, 13 * mm], "MIDDLE"
    )
    box = Table([[_img(m["png"], w - 6, h)]], colWidths=[w], rowHeights=[h + 6])
    box.setStyle(
        TableStyle(
            [
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F7F8F6")),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return [box, Spacer(1, 3), r.P(t("cap", lang, ix=ix.upper(), d=stx.date(m["date"], lang), m=n(m.get("mean"), 2)), cap, w), Spacer(1, 2), leg]


def maps_section(r, st, maps: dict, lang: str, order=(("ndvi", 1), ("ndvi", 0), ("ndmi", 0)), h: float = 50 * mm) -> list:
    """Up to three maps in a row: by default NDVI before, NDVI now, NDMI now (whatever exists)."""
    picks = [(ix, maps[ix][i]) for ix, i in order if ix in maps and len(maps[ix]) > i]
    if not picks:
        return []
    gap = 5 * mm
    w = (CW - gap * (len(picks) - 1)) / len(picks) if len(picks) > 1 else 70 * mm
    cells, widths = [], []
    for k, (ix, m) in enumerate(picks):
        if k:
            cells.append("")
            widths.append(gap)
        cells.append(_panel(r, st, lang, ix, m, w, h))
        widths.append(w)
    g = _grid(r, cells, widths)
    g.hAlign = r.start
    return _section(r, st, t("maps", lang)) + [g]


def _swatch(hex_: str) -> Drawing:
    d = Drawing(10, 10)
    d.add(Rect(0.5, 0.5, 9, 9, rx=2, ry=2, fillColor=colors.HexColor(hex_), strokeColor=None))
    return d


def zones_section(r, st, zones: dict | None, lang: str, focus: str = "ndvi", title: str | None = None) -> list:
    """The zone map and a table comparing the zones; `focus="ndmi"` puts leaf moisture first (water reports)."""
    if not zones or not zones.get("rows"):
        return []
    rows = zones["rows"]
    nz = zones["n"]
    total = sum(x["area_ha"] for x in rows) or 1
    ar = r.rtl
    cell = ParagraphStyle("zc", parent=st["cell"], fontSize=8.2, leading=10.5)
    head = [t("c_zone", lang), t("c_area", lang)]
    live = zones.get("live")
    if live:
        head += [t("c_ndmi", lang), t("c_ndvi", lang), t("c_d", lang)] if focus == "ndmi" else [t("c_ndvi", lang), t("c_d", lang), t("c_ndmi", lang)]
    else:
        head += [t("c_level", lang), t("c_uniform", lang), t("c_stable", lang)]
    body = []
    for x in rows:
        k = x["zone"]
        tag = f" · {t('z_low', lang)}" if k == 1 and nz > 1 else f" · {t('z_high', lang)}" if k == nz and nz > 1 else ""
        name = _grid(r, [_swatch(zones["colors"][k - 1]), r.P(t("z", lang, k=k) + tag, cell, 30 * mm)], [5 * mm, 31 * mm], "MIDDLE")
        area = f"{n(x['area_ha'], 1)} · {n(x['area_ha'] / total * 100, 0)} %"
        if live:
            d = x.get("d_ndvi")
            dd = n(d, 2, sign=True) if d is not None else "—"
            vals = [n(x.get("ndmi_now"), 2), n(x.get("ndvi_now"), 2), dd] if focus == "ndmi" else [n(x.get("ndvi_now"), 2), dd, n(x.get("ndmi_now"), 2)]
        else:
            vals = [n(x.get("mean_value"), 2), f"{n(x['homogeneity_pct'], 0)} %" if x.get("homogeneity_pct") is not None else "—", f"{n(x['stable_pct'], 0)} %" if x.get("stable_pct") is not None else "—"]
        body.append([name, area, *vals])
    map_w = 56 * mm if zones.get("png") else 0
    tw = CW - map_w - (6 * mm if map_w else 0)
    widths = [37 * mm, 27 * mm]
    widths += [(tw - sum(widths)) / 3] * 3
    tb = _table(r, st, head, body, widths, num={1, 2, 3, 4}, bold=None)

    # what the table says, in words
    notes = []
    key = "ndvi_now" if live else "mean_value"
    have = [x for x in rows if x.get(key) is not None]
    if len(have) >= 2:
        lo, hi = min(have, key=lambda x: x[key]), max(have, key=lambda x: x[key])
        gap = hi[key] - lo[key]
        if gap > 0:
            notes.append(t("gap", lang, hi=hi["zone"], lo=lo["zone"], g=n(gap, 2), p=n(gap / max(abs(lo[key]), 0.01) * 100, 0)))
    moved = [x for x in rows if x.get("d_ndvi") is not None]
    if live and moved and zones.get("before"):
        m = max(moved, key=lambda x: abs(x["d_ndvi"]))
        if abs(m["d_ndvi"]) >= 0.02:
            notes.append(t("moved", lang, d=stx.date(zones["before"], lang), k=m["zone"], v=n(m["d_ndvi"], 2, sign=True)))
    wet = [x for x in rows if x.get("ndmi_now") is not None]
    if live and len(wet) >= 2:
        dry = min(wet, key=lambda x: x["ndmi_now"])
        if max(x["ndmi_now"] for x in wet) - dry["ndmi_now"] >= 0.05:
            notes.append(t("dry", lang, k=dry["zone"], v=n(dry["ndmi_now"], 2)))
    src = (
        t("live", lang, a=stx.date(zones["date"], lang), b=t("and_before", lang, d=stx.date(zones["before"], lang)) if zones.get("before") else "") if live else t("from_map", lang, name=zones.get("name") or "")
    )
    right = [tb, Spacer(1, 5)] + [r.P(x, st["body"], tw) for x in notes] + [Spacer(1, 3), r.P(src, st["small"], tw)]
    _ = ar
    if not map_w:
        return _section(r, st, title or t("zones", lang)) + right
    left = [_img(zones["png"], map_w, 62 * mm)]
    return _section(r, st, title or t("zones", lang)) + [_grid(r, [left, "", right], [map_w, 6 * mm, tw])]


def zones_sheet(wb, zones: dict | None, lang: str) -> None:
    """An Excel sheet with the zone table (the same columns as the PDF), when the field has zones."""
    if not zones or not zones.get("rows"):
        return
    from openpyxl.styles import Font, PatternFill

    ar = lang == "ar"
    ws = wb.create_sheet(("المناطق" if ar else "Zones")[:31])
    ws.sheet_view.rightToLeft = ar
    live = zones.get("live")
    ws.append([zones.get("name") or "", t("live", lang, a=zones.get("date") or "", b="") if live else t("from_map", lang, name=zones.get("name") or "")])
    ws["A1"].font = Font(bold=True, size=13, color="1B4329")
    ws.append([])
    head = [t("c_zone", lang), "هكتار" if ar else "ha", "%"]
    head += [t("c_ndvi", lang), f"NDVI {zones.get('before') or ''}".strip(), t("c_d", lang), t("c_ndmi", lang), t("c_clear", lang)] if live else [t("c_level", lang), t("c_uniform", lang), t("c_stable", lang)]
    ws.append(head)
    for c in ws[ws.max_row]:
        c.font, c.fill = Font(bold=True, color="667085"), PatternFill("solid", fgColor="F2F4F7")
    total = sum(x["area_ha"] or 0 for x in zones["rows"]) or 1
    for x in zones["rows"]:
        row = [x["zone"], x["area_ha"], round(100 * (x["area_ha"] or 0) / total, 1)]
        row += [x.get("ndvi_now"), x.get("ndvi_before"), x.get("d_ndvi"), x.get("ndmi_now"), x.get("clear_pct")] if live else [x.get("mean_value"), x.get("homogeneity_pct"), x.get("stable_pct")]
        ws.append(row)
    for i in range(len(head)):
        ws.column_dimensions[chr(65 + i)].width = 14

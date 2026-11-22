"""Farm records as A4 pages: irrigation and water use, and the spray and application record."""

from __future__ import annotations

import io

from reportlab.graphics.shapes import Drawing, Line, Rect, String
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Spacer, Table, TableStyle

from app.services.records.spray import wind_ok
from app.services.records.texts import t
from app.services.records.water import summarise
from app.services.report_blocks import maps_section, zones_section
from app.services.season_report import texts as stx
from app.services.season_report.pdf import CW, STATUS, C, R, _register, _row_of_tiles, _section, _styles, _table, branded_doc
from app.services.weekly_brief.view import ltr

n = stx.n
WATER = colors.HexColor("#1F6FB2")
NEED = colors.HexColor("#D0D5DD")


def _verdict(r, st, head: str, why: str, status: str):
    col, bg = STATUS[status]
    hs = ParagraphStyle("vh", parent=st["lead"], fontName="Plex-B", fontSize=12.5, leading=16, textColor=col if status != "nodata" else C["INK"])
    v = Table([r.row(["", [r.P(head, hs, CW - 16 * mm), Spacer(1, 2), r.P(why, st["body"], CW - 16 * mm)]])], colWidths=r.row([3, CW - 3]))
    v.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), bg),
                ("BACKGROUND", (1 if r.rtl else 0, 0), (1 if r.rtl else 0, 0), col),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("LEFTPADDING" if not r.rtl else "RIGHTPADDING", (1 if not r.rtl else 0, 0), (1 if not r.rtl else 0, 0), 11),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
            ]
        )
    )
    return v


def _bars(weeks: list[dict], w: float, h: float, rtl: bool) -> Drawing:
    d = Drawing(w, h)
    top = max([max(x["need"], x["applied"]) for x in weeks] + [1])
    pad_b, pad_l = 12, 22
    ph, pw = h - pad_b - 4, w - pad_l - 4
    for k in range(3):
        y = pad_b + ph * k / 2
        d.add(Line(pad_l, y, w - 4, y, strokeColor=C["LINE"], strokeWidth=0.4))
        d.add(String(pad_l - 3, y - 2.5, n(top * k / 2, 0), fontName="Plex", fontSize=6.5, fillColor=C["MUTED"], textAnchor="end"))
    slot = pw / max(len(weeks), 1)
    bw = min(9, slot * 0.32)
    for i, x in enumerate(weeks):
        j = len(weeks) - 1 - i if rtl else i
        cx = pad_l + slot * (j + 0.5)
        for k, (v, col) in enumerate(((x["need"], NEED), (x["applied"], WATER))):
            bh = ph * v / top
            d.add(Rect(cx - bw - 0.6 + k * (bw + 1.2), pad_b, bw, max(bh, 0.4), fillColor=col, strokeColor=None, rx=1.2, ry=1.2))
        d.add(String(cx, 2, x["start"][8:10] + "/" + x["start"][5:7], fontName="Plex", fontSize=6.3, fillColor=C["MUTED"], textAnchor="middle"))
    return d


def water_pdf(d: dict, lang: str = "en") -> bytes:
    _register()
    r = R(lang)
    st = _styles(r.rtl)
    ar = r.rtl
    s = summarise(d)
    dt = stx.date
    f = d["field"]
    buf = io.BytesIO()
    doc = branded_doc(buf, r, t("w_title", lang), t("w_sub", lang, field=f["name"], d=dt(d["start"], lang)), t("w_run", lang, field=f["name"]), t("footer", lang, org=d["org"], d=dt(d["today"], lang)))
    mm_ = "مم" if ar else "mm"
    m3 = "م³" if ar else "m³"
    if not d["events"]:
        status, head, why = "nodata", t("w_none", lang), t("w_none_why", lang, need=n(s["need_mm"], 0), d=dt(d["start"], lang))
    elif s["ratio"] is not None and s["ratio"] < 0.8:
        status, head, why = "watch", t("w_under", lang, a=n(s["applied_mm"], 0), n=n(s["need_mm"], 0), p=n(s["ratio"] * 100, 0)), t("w_under_why", lang, gap=n(s["need_mm"] - s["applied_mm"], 0))
    elif s["ratio"] is not None and s["ratio"] > 1.15:
        x = s["applied_mm"] - s["need_mm"]
        status, head, why = "watch", t("w_over", lang, p=n(s["ratio"] * 100, 0)), t("w_over_why", lang, x=n(x, 0), m3=n(x * f["area_ha"] * 10 / max(d["efficiency"], 0.01), -1))
    else:
        status, head, why = "good", t("w_ok", lang, p=n((s["ratio"] or 0) * 100, 0)), t("w_ok_why", lang, a=n(s["applied_mm"], 0), n=n(s["need_mm"], 0), d=dt(d["start"], lang))
    story: list = [r.P(f["name"], st["title"], CW), Spacer(1, 3 * mm), _verdict(r, st, head, why, status), Spacer(1, 5 * mm)]
    tiles = [
        {"label": t("k_need", lang), "value": f"{n(s['need_mm'], 0)} {mm_}", "sub": t("k_need_sub", lang, e=n(s["etc_mm"], 0), r=n(s["eff_rain_mm"], 0)), "tone": None},
        {"label": t("k_applied", lang), "value": f"{n(s['applied_mm'], 0)} {mm_}", "sub": t("k_applied_sub", lang, n=s["irrigations"]), "tone": None},
        {"label": t("k_match", lang), "value": f"{n((s['ratio'] or 0) * 100, 0)} %" if s["ratio"] is not None else "—", "sub": t("k_match_sub", lang), "tone": status if status in ("good", "watch") else None},
        {
            "label": t("k_pumped", lang),
            "value": f"{n(s['gross_m3'], 0)} {m3}",
            "sub": t("k_wp_sub", lang, k=n(s["kg_per_m3"], 2)) if s["kg_per_m3"] else t("k_pumped_sub", lang, e=n(d["efficiency"] * 100, 0)),
            "tone": None,
        },
    ]
    story.append(_row_of_tiles(r, st, tiles, CW, size=16))
    wk = s["weeks"][-12:]
    if wk:
        story += _section(r, st, t("weeks", lang))
        story += [_bars(wk, CW, 46 * mm, ar), Spacer(1, 2), r.P(t("chart_key", lang), st["small"], CW), Spacer(1, 4)]
        rows = []
        for x in wk[-8:][::-1]:
            bal = x["applied"] - x["need"]
            rows.append([dt(x["start"], lang), n(x["etc"], 0), n(x["rain"], 0), n(x["need"], 0), n(x["applied"], 0), ltr(n(bal, 0, sign=True)) if ar else n(bal, 0, sign=True)])
        widths = [34 * mm] + [(CW - 34 * mm) / 5] * 5
        story.append(_table(r, st, [t("c_week", lang), t("c_etc", lang), t("c_rain", lang), t("c_need", lang), t("c_applied", lang), t("c_bal", lang)], rows, widths, num={1, 2, 3, 4, 5}, bold=None))
    p = d.get("plan")
    if p:
        w = p["week"]
        story += _section(r, st, t("next", lang))
        story.append(r.P(t("next_line", lang, g=n(w["gross_mm"], 0), v=n(w["volume_m3"], 0), e=n(w["etc_mm"], 0), r=n(w["eff_rain_mm"], 0)), st["body"], CW))
    maps = d.get("maps") or {}
    page2 = maps_section(r, st, maps.get("index") or {}, lang, order=(("ndmi", 1), ("ndmi", 0), ("ndvi", 0))) + zones_section(r, st, maps.get("zones"), lang, focus="ndmi")
    kc = t("kc_ndvi", lang) if d["kc_source"] == "ndvi" else t("kc_manual" if d["kc_source"] == "manual" else "kc_fao", lang, k=n(d["kc_default"], 2))
    story += [Spacer(1, 5 * mm), r.P(t("w_src", lang, kc=kc, e=n(d["efficiency"] * 100, 0)), st["small"], CW)]
    if page2:
        story += [PageBreak(), *page2]
    doc.build(story)
    return buf.getvalue()


def spray_pdf(d: dict, lang: str = "en") -> bytes:
    _register()
    r = R(lang)
    st = _styles(r.rtl)
    ar = r.rtl
    dt = stx.date
    f = d["field"]
    crop = stx.crop(d["crop"]["crop"], lang) if d.get("crop") and d["crop"].get("crop") else "—"
    buf = io.BytesIO()
    doc = branded_doc(buf, r, t("s_title", lang), t("s_sub", lang, field=f["name"], crop=crop), t("s_run", lang, field=f["name"]), t("footer", lang, org=d["org"], d=dt(d["today"], lang)))
    rows = d["rows"]
    if not rows:
        status, head, why = "nodata", t("s_none", lang), t("s_none_why", lang)
    elif d["harvest_from"]:
        status, head, why = "watch", t("s_open", lang, d=dt(d["harvest_from"], lang)), t("s_open_why", lang)
    else:
        status, head, why = "good", t("s_clear", lang), t("s_clear_why", lang, n=len(rows))
    story: list = [r.P(f["name"], st["title"], CW), Spacer(1, 3 * mm), _verdict(r, st, head, why, status)]
    if rows:
        story += _section(r, st, t("s_title", lang))
        cell = ParagraphStyle("c", parent=st["cell"], fontSize=8, leading=10.5)
        widths = [23 * mm, 0, 22 * mm, 14 * mm, 25 * mm, 23 * mm, 15 * mm, 22 * mm]
        widths[1] = CW - sum(widths)
        body = []
        for x in rows:
            ok = wind_ok(x["wind_kmh"])
            wx = "—" if x["wind_kmh"] is None else f"{'' if ok else '! '}{n(x['wind_kmh'], 0)} {'كم/س' if ar else 'km/h'} · {n(x['temp_c'], 0)}°"
            prod = x["product"] + (f" · {x['target']}" if x["target"] else "") + (f" ({t('fert', lang)})" if x["kind"] == "fertilizing" else "")
            body.append(
                [
                    dt(x["date"], lang),
                    r.P(prod, cell, widths[1] - 6),
                    f"{n(x['rate'], 2 if float(x['rate']) < 10 else 0) if x['rate'] is not None else '—'} {x['unit']}",
                    n(x["area_ha"], 1),
                    ltr(wx) if ar else wx,
                    dt(x["harvest_from"], lang) if x["harvest_from"] else "—",
                    f"{x['reentry_h']} h" if x["reentry_h"] is not None else "—",
                    r.P(x["operator"] or "—", cell, widths[7] - 6),
                ]
            )
        story.append(
            _table(r, st, [t("c_date", lang), t("c_product", lang), t("c_rate", lang), t("c_area", lang), t("c_wx", lang), t("c_phi", lang), t("c_rei", lang), t("c_by", lang)], body, widths, num={2, 3}, bold=1)
        )
        story += [Spacer(1, 4), r.P(t("s_key", lang), st["small"], CW)]
    doc.build(story)
    return buf.getvalue()

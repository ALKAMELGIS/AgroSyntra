"""Scouting sheet: the page a farmer takes into the field after a "vegetation dropped" alert — where the drop is, the
places to walk to (numbered, with coordinates), what to check for that pattern, and room to write what was found."""

from __future__ import annotations

import io

from reportlab.graphics.shapes import Drawing, Rect
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, PageBreak, Spacer, Table, TableStyle

from app.services.report_blocks import maps_section, zones_section
from app.services.season_report import texts as stx
from app.services.season_report.pdf import CW, STATUS, C, R, _badge, _flat_png, _pill, _register, _section, _styles, _table, branded_doc
from app.services.weekly_brief.view import ltr

n = stx.n

T: dict[str, dict[str, str]] = {
    "title": {"en": "Scouting sheet", "ar": "ورقة الكشف الميداني"},
    "subtitle": {"en": "{field} · {a} → {b}", "ar": "{field} · {a} ← {b}"},
    "running": {"en": "Scouting sheet · {field}", "ar": "ورقة الكشف · {field}"},
    "footer": {"en": "AgroSyntra · {org} · alert of {d}", "ar": "AgroSyntra · {org} · تنبيه {d}"},
    "head_vegetation_drop": {"en": "Vegetation dropped on {a} ha ({s} % of the field)", "ar": "تراجع النمو على {a} هكتار ({s} % من الحقل)"},
    "head_moisture_drop": {"en": "Leaf moisture dropped on {a} ha ({s} % of the field)", "ar": "تراجعت رطوبة الأوراق على {a} هكتار ({s} % من الحقل)"},
    "lead": {"en": "{ix} fell by {thr} or more between {a} and {b}; field average {d}. The shape of the drop: {p}.", "ar": "انخفض {ix} بمقدار {thr} أو أكثر بين {a} و{b}؛ متوسط الحقل {d}. شكل التراجع: {p}."},
    "sev_critical": {"en": "Visit now", "ar": "زُر الآن"},
    "sev_warning": {"en": "Visit this week", "ar": "زُر هذا الأسبوع"},
    "sev_info": {"en": "Note", "ar": "ملاحظة"},
    "p_whole": {"en": "the whole field", "ar": "الحقل كله"},
    "p_edge": {"en": "along the outer edge", "ar": "على الحافة الخارجية"},
    "p_strip": {"en": "a long, straight strip", "ar": "شريط طويل مستقيم"},
    "p_patches": {"en": "separate patches", "ar": "بقع متفرقة"},
    "map": {"en": "Where it dropped", "ar": "أين حدث التراجع"},
    "map_key": {"en": "Red: dropped · green: the rest of the field · numbers: places to visit", "ar": "الأحمر: تراجع · الأخضر: بقية الحقل · الأرقام: أماكن الزيارة"},
    "places": {"en": "Places to visit", "ar": "أماكن الزيارة"},
    "col_n": {"en": "#", "ar": "#"},
    "col_area": {"en": "Area", "ar": "المساحة"},
    "col_where": {"en": "Coordinates (lat, lon)", "ar": "الإحداثيات (عرض، طول)"},
    "no_points": {"en": "Walk the field across the dropped area; the image was too coarse to mark single places.", "ar": "امشِ في الحقل عبر منطقة التراجع؛ الصورة لم تسمح بتحديد أماكن منفردة."},
    "maps_tip": {"en": "Open on the phone: paste the coordinates in Google Maps, or open the alert in AgroSyntra.", "ar": "على الهاتف: الصق الإحداثيات في خرائط Google، أو افتح التنبيه في AgroSyntra."},
    "check": {"en": "What to check", "ar": "ماذا تفحص"},
    "notes": {"en": "What you found", "ar": "ما وجدته"},
    "col_seen": {"en": "What you saw", "ar": "ما شاهدته"},
    "col_photo": {"en": "Photo", "ar": "صورة"},
    "col_action": {"en": "Action", "ar": "الإجراء"},
    "sources": {"en": "Sources: Sentinel-2 clear images of {a} and {b}, compared pixel by pixel (10 m).", "ar": "المصادر: صورتا Sentinel-2 صافيتان في {a} و{b}، مقارنة بكسل ببكسل (10 م)."},
}

CHECKS: dict[str, list[tuple[str, str]]] = {
    "edge": [
        ("End gun and the last span's nozzles: blocked, worn or the wrong size", "مدفع النهاية وفوهات البرج الأخير: مسدودة أو متآكلة أو بمقاس خاطئ"),
        ("Pressure at the end of the pivot while it runs", "الضغط عند نهاية الـPivot أثناء التشغيل"),
        ("Wheel tracks, sand or wind damage on the outer rows", "آثار العجلات أو الرمل أو أضرار الرياح على الأطراف"),
        ("Weeds coming in from the field border", "حشائش داخلة من حدود الحقل"),
    ],
    "strip": [
        ("A blocked nozzle or lateral along the line", "فوهة أو خط ري مسدود على امتداد الشريط"),
        ("A missed or doubled pass of fertiliser or herbicide", "تمريرة سماد أو مبيد حشائش فائتة أو مكررة"),
        ("Machinery tracks or a buried pipe or drain", "آثار آليات أو أنبوب أو مصرف مدفون"),
        ("Compare the plants on both sides of the strip", "قارن النباتات على جانبي الشريط"),
    ],
    "patches": [
        ("Insects under the leaves and on the stems (aphids, worms)", "حشرات تحت الأوراق وعلى السيقان (من، ديدان)"),
        ("Leaf spots, rust or wilting (disease)", "بقع أو صدأ أو ذبول على الأوراق (مرض)"),
        ("White crust or burnt leaf tips (salinity)", "قشرة بيضاء أو احتراق أطراف الأوراق (ملوحة)"),
        ("Standing water in low spots, or dry sandy spots", "ماء راكد في المواقع المنخفضة، أو بقع رملية جافة"),
        ("Weed patches competing with the crop", "بقع حشائش تنافس المحصول"),
    ],
    "whole": [
        ("Soil moisture at 20 cm: dig and squeeze a handful", "رطوبة التربة على عمق 20 سم: احفر واضغط حفنة"),
        ("Pale or yellow lower leaves (nitrogen)", "اصفرار الأوراق السفلية (نقص آزوت)"),
        ("Heat or wind damage after the last hot days", "أضرار حرارة أو رياح بعد الأيام الحارة الأخيرة"),
        ("The crop is ripening, or was cut or harvested", "المحصول ينضج، أو حُش أو حُصد"),
    ],
}
ALWAYS = [
    ("A photo at each place, and one of a healthy spot nearby to compare", "صورة في كل مكان، وصورة لموقع سليم قريب للمقارنة"),
]


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def _box() -> Drawing:
    d = Drawing(9, 9)
    d.add(Rect(0.5, 0.5, 8, 8, rx=1.5, ry=1.5, fillColor=None, strokeColor=C["MUTED"], strokeWidth=0.8))
    return d


def render(a: dict, lang: str = "en") -> bytes:
    """`a`: {field, org, kind, severity, created, data{share_pct, area_ha, mean_delta, index, date, prev_date, pattern, points}, png}."""
    _register()
    ar = lang == "ar"
    r = R(lang)
    st = _styles(r.rtl)
    d = a["data"]
    dt = stx.date
    buf = io.BytesIO()
    doc = branded_doc(
        buf,
        r,
        t("title", lang),
        t("subtitle", lang, field=a["field"], a=dt(d.get("prev_date"), lang), b=dt(d.get("date"), lang)),
        t("running", lang, field=a["field"]),
        t("footer", lang, org=a["org"], d=dt(a["created"], lang)),
    )
    story: list = []
    status = {"critical": "alert", "warning": "watch"}.get(a["severity"], "nodata")
    col, bg = STATUS[status]
    pat = d.get("pattern") or ("whole" if (d.get("share_pct") or 0) >= 60 else "patches")
    head = Table([r.row([r.P(a["field"], st["title"], CW - 46 * mm), _pill(r, t(f"sev_{a['severity']}", lang), status, size=8.6, min_w=26 * mm)])], colWidths=r.row([CW - 46 * mm, 46 * mm]))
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
    key = "head_moisture_drop" if a["kind"] == "moisture_drop" else "head_vegetation_drop"
    hs = ParagraphStyle("vh", parent=st["lead"], fontName="Plex-B", fontSize=12.5, leading=16, textColor=col)
    lead = t(
        "lead",
        lang,
        ix=(d.get("index") or "ndvi").upper(),
        thr=n(d.get("threshold") or 0.10, 2),
        a=dt(d.get("prev_date"), lang),
        b=dt(d.get("date"), lang),
        d=ltr(n(d.get("mean_delta"), 2, sign=True)) if ar else n(d.get("mean_delta"), 2, sign=True),
        p=t(f"p_{pat}", lang),
    )
    verdict = Table([r.row(["", [r.P(t(key, lang, a=n(d.get("area_ha"), 1), s=n(d.get("share_pct"), 0)), hs, CW - 16 * mm), Spacer(1, 2), r.P(lead, st["body"], CW - 16 * mm)]])], colWidths=r.row([3, CW - 3]))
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
            ]
        )
    )
    story += [head, Spacer(1, 4 * mm), verdict]

    # ---- map | what to check for this pattern
    pts = d.get("points") or []
    map_w, gap = 62 * mm, 8 * mm
    right_w = CW - map_w - gap
    left: list = [r.P(t("map", lang), st["th"], map_w), Spacer(1, 3)]
    if a.get("png"):
        b, (iw, ih) = _flat_png(a["png"])
        h = min(map_w * ih / iw, 58 * mm)
        left += [Image(b, h * iw / ih, h), Spacer(1, 3), r.P(t("map_key", lang), st["small"], map_w)]
    items = CHECKS[pat] + ALWAYS
    ck = Table([r.row([_box(), r.P(x[1] if ar else x[0], st["body"], right_w - 12 * mm)]) for x in items], colWidths=r.row([8 * mm, right_w - 8 * mm]))
    ck.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("LINEBELOW", (0, 0), (-1, -2), 0.4, C["LINE"]),
            ]
        )
    )
    right: list = [r.P(t("check", lang), st["th"], right_w), Spacer(1, 3), ck]
    grid = Table([r.row([left, "", right])], colWidths=r.row([map_w, gap, right_w]))
    grid.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
    story += [Spacer(1, 6 * mm), grid]

    # ---- the places, each with room to write what was found
    story += _section(r, st, t("places", lang))
    if pts:
        ha = "هكتار" if ar else "ha"
        rows = [[_badge(i), f"{n(p['area_ha'], 2)} {ha}", ltr(f"{p['lat']:.5f}, {p['lon']:.5f}") if ar else f"{p['lat']:.5f}, {p['lon']:.5f}", "", _box()] for i, p in enumerate(pts, 1)]
        widths = [10 * mm, 20 * mm, 40 * mm, CW - 10 * mm - 20 * mm - 40 * mm - 14 * mm, 14 * mm]
        tb = _table(r, st, [t("col_n", lang), t("col_area", lang), t("col_where", lang), t("col_seen", lang), t("col_photo", lang)], rows, widths, num={0, 1, 2, 4}, bold=None)
        tb.setStyle(TableStyle([("TOPPADDING", (0, 1), (-1, -1), 9), ("BOTTOMPADDING", (0, 1), (-1, -1), 9)]))
        story += [tb, Spacer(1, 3), r.P(t("maps_tip", lang), st["small"], CW)]
    else:
        story.append(r.P(t("no_points", lang), st["body"], CW))
    story += [Spacer(1, 4 * mm), r.P(t("sources", lang, a=dt(d.get("prev_date"), lang), b=dt(d.get("date"), lang)), st["small"], CW)]
    # page 2: the index maps before and after, and how each zone moved
    maps = a.get("maps") or {}
    ix = "ndmi" if a.get("kind") == "moisture_drop" else "ndvi"
    other = "ndvi" if ix == "ndmi" else "ndmi"
    page2 = maps_section(r, st, maps.get("index") or {}, lang, order=((ix, 1), (ix, 0), (other, 0))) + zones_section(r, st, maps.get("zones"), lang, focus=ix)
    if page2:
        story += [PageBreak(), *page2]
    doc.build(story)
    return buf.getvalue()

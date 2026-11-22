"""Cut planner as one A4 page: when to cut next, whether the hay will dry, the regrowth since the last cut and every
cut of the season; and the same rows as Excel."""

from __future__ import annotations

import io
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from reportlab.graphics.shapes import Circle, Drawing, Line, PolyLine, String
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import Spacer, TableStyle

from app.services.records.pdf import _verdict
from app.services.season_report import texts as stx
from app.services.season_report.pdf import CW, C, R, _register, _row_of_tiles, _section, _styles, _table, branded_doc

n = stx.n
GREEN = colors.HexColor("#12865A")
CUT = colors.HexColor("#B4580F")

T: dict[str, dict[str, str]] = {
    "title": {"en": "Cut planner", "ar": "مخطط الحشّ"},
    "sub": {"en": "{field} · {crop}", "ar": "{field} · {crop}"},
    "run": {"en": "Cut planner · {field}", "ar": "مخطط الحشّ · {field}"},
    "footer": {"en": "AgroSyntra · {org} · prepared {d}", "ar": "AgroSyntra · {org} · أُعدّ في {d}"},
    "none": {"en": "Log the last cut to plan the next one", "ar": "سجّل آخر حشّة ليُخطَّط للحشّة التالية"},
    "none_why": {
        "en": "{crop} is usually cut every {a}–{b} days. One tap on the field page (Log work ▸ Cut) with the date and the bales or tonnes.",
        "ar": "يُحشّ {crop} عادة كل {a}–{b} يوماً. ضغطة واحدة من صفحة الحقل (سجّل عملاً ▸ حشّة) مع التاريخ وعدد البالات أو الأطنان.",
    },
    "due": {"en": "Ready to cut — dry from {a} to {b}", "ar": "جاهز للحشّ — جفاف من {a} إلى {b}"},
    "due_wet": {"en": "Ready to cut — but rain is forecast", "ar": "جاهز للحشّ — لكن المطر متوقع"},
    "next": {"en": "Next cut around {d}", "ar": "الحشّة التالية نحو {d}"},
    "why": {
        "en": "{days} days and {gdd} °C·d since the cut on {last}; {target}.",
        "ar": "{days} يوماً و{gdd} °م·يوم منذ حشّة {last}؛ {target}.",
    },
    "why_nogdd": {"en": "{days} days since the cut on {last}; {target}.", "ar": "{days} يوماً منذ حشّة {last}؛ {target}."},
    "t_own_gdd": {"en": "this field usually regrows for {g} °C·d (median of {k} cuts)", "ar": "هذا الحقل يُحشّ عادة بعد {g} °م·يوم (وسيط {k} حشّات)"},
    "t_own_days": {"en": "this field is usually cut every {d} days (median of {k} cuts)", "ar": "هذا الحقل يُحشّ عادة كل {d} يوماً (وسيط {k} حشّات)"},
    "t_usual": {"en": "{crop} is usually cut every {a}–{b} days", "ar": "يُحشّ {crop} عادة كل {a}–{b} يوماً"},
    "wet_note": {"en": " No three dry days in the forecast after it: wait, or cut for silage.", "ar": " لا ثلاثة أيام جافة في التوقعات بعده: انتظر، أو احشّ للسيلاج."},
    "later_note": {"en": " The forecast does not reach that far yet: the drying days will show here nearer the time.", "ar": " التوقعات لا تصل إلى ذلك التاريخ بعد: ستظهر أيام التجفيف هنا مع اقترابه."},
    "k_dry_later": {"en": "not in forecast yet", "ar": "خارج التوقعات بعد"},
    "k_since": {"en": "Since the last cut", "ar": "منذ آخر حشّة"},
    "k_since_v": {"en": "{d} days", "ar": "{d} يوماً"},
    "k_next": {"en": "Next cut", "ar": "الحشّة التالية"},
    "k_next_sub_own": {"en": "from this field's cuts", "ar": "من حشّات هذا الحقل"},
    "k_next_sub_usual": {"en": "usual interval for the crop", "ar": "الفترة المعتادة للمحصول"},
    "k_dry": {"en": "Drying window", "ar": "نافذة التجفيف"},
    "k_dry_none": {"en": "none in forecast", "ar": "لا توجد في التوقعات"},
    "k_dry_sub": {"en": "3 days, rain < 0.5 mm", "ar": "3 أيام، مطر < 0.5 مم"},
    "k_yield": {"en": "Yield per cut", "ar": "الإنتاج لكل حشّة"},
    "k_yield_sub": {"en": "mean of {k} cuts · last {l}", "ar": "متوسط {k} حشّات · الأخيرة {l}"},
    "k_count": {"en": "Cuts this year", "ar": "حشّات هذا العام"},
    "k_count_sub": {"en": "{k} by this date last year", "ar": "{k} حتى هذا التاريخ العام الماضي"},
    "regrowth": {"en": "Regrowth seen from space", "ar": "إعادة النمو من الفضاء"},
    "regrowth_line": {
        "en": "NDVI {v} on {d}: {p} % of the {b} it had before the last cut (lowest after the cut {lo}).",
        "ar": "NDVI {v} في {d}: {p} % من {b} قبل آخر حشّة (أدنى قيمة بعد الحشّ {lo}).",
    },
    "chart_key": {"en": "Green: field NDVI · orange lines: cuts", "ar": "الأخضر: NDVI الحقل · الخطوط البرتقالية: الحشّات"},
    "cuts": {"en": "Cuts this season", "ar": "حشّات الموسم"},
    "c_date": {"en": "Date", "ar": "التاريخ"},
    "c_days": {"en": "Days", "ar": "الأيام"},
    "c_gdd": {"en": "°C·d", "ar": "°م·يوم"},
    "c_amount": {"en": "Taken off", "ar": "المحصود"},
    "c_ha": {"en": "Per ha", "ar": "للهكتار"},
    "c_ndvi": {"en": "NDVI before", "ar": "NDVI قبلها"},
    "days": {"en": "The next days", "ar": "الأيام القادمة"},
    "c_day": {"en": "Day", "ar": "اليوم"},
    "c_tmax": {"en": "High °C", "ar": "العظمى °م"},
    "c_rain": {"en": "Rain mm", "ar": "المطر مم"},
    "c_prob": {"en": "Chance %", "ar": "الاحتمال %"},
    "c_dry": {"en": "Hay", "ar": "للدريس"},
    "dry": {"en": "dry", "ar": "جاف"},
    "wet": {"en": "wet", "ar": "رطب"},
    "src": {
        "en": "Degree-days from daily archive temperatures (base {b} °C); NDVI from clear Sentinel-2 images; forecast {p}. Cuts and amounts as logged on the farm. {u}.",
        "ar": "الدرجات اليومية من درجات الحرارة اليومية المؤرشفة (أساس {b} °م)؛ NDVI من صور Sentinel-2 الصافية؛ التوقعات {p}. الحشّات وكمياتها كما سُجّلت في المزرعة. {u}.",
    },
}
TIGHT = [("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
UNIT_AR = {"bales": "بالة", "t": "طن", "t DM": "طن مادة جافة", "t/ha": "طن/هكتار", "t DM/ha": "طن م.ج/هكتار", "bales/ha": "بالة/هكتار"}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def _u(unit: str, lang: str) -> str:
    return UNIT_AR.get(unit, unit) if lang == "ar" else unit


def _crop(d: dict, lang: str) -> str:
    c = stx.crop(d.get("crop") or d["kind"], lang) if (d.get("crop") or d.get("kind")) else ""
    return c[:1].upper() + c[1:]


def _target_text(d: dict, lang: str) -> str:
    tg = d.get("target") or {}
    if tg.get("by") == "own_gdd":
        return t("t_own_gdd", lang, g=n(tg["gdd"], 0), k=tg["n"])
    if tg.get("by") == "own_days":
        return t("t_own_days", lang, d=tg["days"], k=tg["n"])
    a, b = d["usual_days"]
    return t("t_usual", lang, crop=_crop(d, lang), a=a, b=b)


def verdict(d: dict, lang: str) -> tuple[str, str, str]:
    dt = stx.date
    if not d.get("last_cut"):
        a, b = d["usual_days"]
        return "nodata", t("none", lang), t("none_why", lang, crop=_crop(d, lang), a=a, b=b)
    why = (
        t("why", lang, days=d["since_days"], gdd=n(d["since_gdd"], 0), last=dt(d["last_cut"], lang), target=_target_text(d, lang))
        if d.get("since_gdd") is not None
        else t("why_nogdd", lang, days=d["since_days"], last=dt(d["last_cut"], lang), target=_target_text(d, lang))
    )
    dry = d.get("dry")
    due = (d.get("progress") or 0) >= 1 or d["eta"] <= d["today"]
    if due:
        if dry:
            return "good", t("due", lang, a=dt(dry["start"], lang), b=dt(dry["end"], lang)), why
        return "watch", t("due_wet", lang), why + t("wet_note", lang)
    head = t("next", lang, d=dt(d["eta"], lang))
    if dry or not d.get("forecast") or d.get("beyond_forecast"):
        return "good", head, why + (t("later_note", lang) if d.get("beyond_forecast") else "")
    return "watch", head, why + t("wet_note", lang)


def _chart(ndvi: list[dict], cuts: list[dict], w: float, h: float, rtl: bool) -> Drawing:
    d = Drawing(w, h)
    pts = [x for x in ndvi if x.get("mean") is not None]
    if len(pts) < 2:
        return d
    d0, d1 = date.fromisoformat(pts[0]["date"]), date.fromisoformat(pts[-1]["date"])
    span = max((d1 - d0).days, 1)
    pad_l, pad_b = 22, 12
    pw, ph = w - pad_l - 6, h - pad_b - 4

    def x(day: str) -> float:
        f = (date.fromisoformat(day) - d0).days / span
        return pad_l + pw * ((1 - f) if rtl else f)

    def y(v: float) -> float:
        return pad_b + ph * max(0.0, min(1.0, v))

    for k in range(5):
        yy = pad_b + ph * k / 4
        d.add(Line(pad_l, yy, w - 6, yy, strokeColor=C["LINE"], strokeWidth=0.4))
        d.add(String(pad_l - 3, yy - 2.5, n(k / 4, 2), fontName="Plex", fontSize=6.5, fillColor=C["MUTED"], textAnchor="end"))
    for c in cuts:
        if d0.isoformat() <= c["date"] <= d1.isoformat():
            cx = x(c["date"])
            d.add(Line(cx, pad_b, cx, pad_b + ph, strokeColor=CUT, strokeWidth=0.9, strokeDashArray=[2, 2]))
    d.add(PolyLine([v for p in pts for v in (x(p["date"]), y(p["mean"]))], strokeColor=GREEN, strokeWidth=1.6, fillColor=None))
    last = pts[-1]
    d.add(Circle(x(last["date"]), y(last["mean"]), 2.4, fillColor=GREEN, strokeColor=colors.white, strokeWidth=0.8))
    for day in (pts[0]["date"], pts[len(pts) // 2]["date"], pts[-1]["date"]):
        d.add(String(x(day), 1, f"{day[8:10]}/{day[5:7]}", fontName="Plex", fontSize=6.3, fillColor=C["MUTED"], textAnchor="middle"))
    return d


def pdf(d: dict, lang: str = "en") -> bytes:
    _register()
    r = R(lang)
    st = _styles(r.rtl)
    ar = r.rtl
    dt = stx.date
    f = d["field"]
    buf = io.BytesIO()
    doc = branded_doc(buf, r, t("title", lang), t("sub", lang, field=f["name"], crop=_crop(d, lang)), t("run", lang, field=f["name"]), t("footer", lang, org=d["org"], d=dt(d["today"], lang)))
    status, head, why = verdict(d, lang)
    story: list = [r.P(f["name"], st["title"], CW), Spacer(1, 3 * mm), _verdict(r, st, head, why, status), Spacer(1, 5 * mm)]
    tg = d.get("target") or {}
    dry = d.get("dry") or (None if d.get("beyond_forecast") else d.get("dry_any"))
    y = d.get("yield")
    tiles = [
        {
            "label": t("k_since", lang),
            "value": t("k_since_v", lang, d=d["since_days"]) if d.get("since_days") is not None else "—",
            "sub": f"{n(d['since_gdd'], 0)} {'°م·يوم' if ar else '°C·d'}" if d.get("since_gdd") is not None else "",
            "tone": None,
        },
        {
            "label": t("k_next", lang),
            "value": dt(d["eta"], lang) if d.get("eta") else "—",
            "sub": t("k_next_sub_own" if tg.get("by", "").startswith("own") else "k_next_sub_usual", lang) if d.get("eta") else "",
            "tone": None,
        },
        {
            "label": t("k_dry", lang),
            "value": t("k_dry_later", lang) if d.get("beyond_forecast") and not d.get("dry") else f"{dt(dry['start'], lang)}" if dry else t("k_dry_none", lang),
            "sub": t("k_dry_sub", lang),
            "tone": "good" if d.get("dry") else "watch" if d.get("forecast") and not d.get("beyond_forecast") else None,
        },
        {"label": t("k_yield", lang), "value": f"{n(y['mean'], 1)} {_u(y['unit'], lang)}", "sub": t("k_yield_sub", lang, k=y["n"], l=n(y["last"], 1)), "tone": None}
        if y
        else {"label": t("k_count", lang), "value": str(d.get("this_year", 0)), "sub": t("k_count_sub", lang, k=d.get("last_year_to_date", 0)), "tone": None},
    ]
    story.append(_row_of_tiles(r, st, tiles, CW, size=15))
    rg = d.get("regrowth")
    if d.get("ndvi") and len(d["ndvi"]) >= 2:
        story += _section(r, st, t("regrowth", lang))
        story += [_chart(d["ndvi"], d["cuts"], CW, 34 * mm, ar), Spacer(1, 2), r.P(t("chart_key", lang), st["small"], CW)]
        if rg and rg.get("share"):
            story += [Spacer(1, 3), r.P(t("regrowth_line", lang, v=n(rg["ndvi"], 2), d=dt(rg["date"], lang), p=n(rg["share"] * 100, 0), b=n(rg["before_cut"], 2), lo=n(rg["low"], 2)), st["body"], CW)]
    if d["cuts"]:
        story += _section(r, st, t("cuts", lang))
        rows = []
        for c in d["cuts"][::-1][:6]:
            amt = f"{n(c['amount'], 0 if float(c['amount']).is_integer() else 1)} {_u(c['unit'], lang)}" if c.get("amount") is not None else "—"
            per = f"{n(c['per_ha'], 1)} {_u(c['unit_ha'], lang)}" if c.get("per_ha") is not None else "—"
            rows.append([dt(c["date"], lang), str(c.get("interval_days") or "—"), n(c["interval_gdd"], 0) if c.get("interval_gdd") else "—", amt, per, n(c["ndvi_before"], 2) if c.get("ndvi_before") else "—"])
        widths = [32 * mm, 18 * mm, 20 * mm, 36 * mm, 36 * mm]
        widths.append(CW - sum(widths))
        ct = _table(r, st, [t("c_date", lang), t("c_days", lang), t("c_gdd", lang), t("c_amount", lang), t("c_ha", lang), t("c_ndvi", lang)], rows, widths, num={1, 2, 3, 4, 5}, bold=None)
        ct.setStyle(TableStyle(TIGHT))
        story.append(ct)
    fc = (d.get("forecast") or [])[:10]
    if fc:
        story += _section(r, st, t("days", lang))
        ok = [(x.get("rain_mm") or 0) < 0.5 and (x.get("rain_prob") or 0) < 40 for x in fc]
        head = [f"{stx.date(x['date'], lang).rsplit(' ', 1)[0]}" for x in fc]
        rows = [
            [f"{n(x.get('tmax'), 0)}°" for x in fc],
            [n(x.get("rain_mm") or 0, 1) for x in fc],
            [n(x.get("rain_prob"), 0) if x.get("rain_prob") is not None else "—" for x in fc],
            [t("dry" if o else "wet", lang) for o in ok],
        ]
        lab = [t("c_tmax", lang), t("c_rain", lang), t("c_prob", lang), t("c_dry", lang)]
        w0 = 24 * mm
        tb = _table(r, st, [""] + head, [[lab[i], *rows[i]] for i in range(4)], [w0] + [(CW - w0) / len(fc)] * len(fc), num=set(range(1, len(fc) + 1)), bold=None)
        eta = d.get("eta")
        dry = d.get("dry") or {}
        marks = []
        for j, x in enumerate(fc):
            col = j + 1
            if r.rtl:
                col = len(fc) - j - 1
            if dry and dry.get("start", "") <= x["date"] <= dry.get("end", ""):
                marks.append(("BACKGROUND", (col, 1), (col, 4), colors.HexColor("#ECFDF3")))
            if eta and x["date"] == eta:
                marks.append(("LINEABOVE", (col, 0), (col, 0), 1.6, GREEN))
        tb.setStyle(TableStyle(TIGHT + marks))
        story.append(tb)
    u = _target_text(d, lang)
    src = t("src", lang, b=n(d["base"], 0), p=d.get("weather_provider") or "—", u=u[:1].upper() + u[1:])
    story += [Spacer(1, 3 * mm), r.P(src, st["small"], CW)]
    doc.build(story)
    return buf.getvalue()


def xlsx(d: dict, lang: str = "en") -> bytes:
    ar = lang == "ar"
    wb = Workbook()
    ws = wb.active
    ws.title = t("cuts", lang)[:31]
    ws.sheet_view.rightToLeft = ar
    status, head, why = verdict(d, lang)
    for line in (f"{d['field']['name']} · {head}", why, ""):
        ws.append([line])
    ws["A1"].font = Font(bold=True, size=13, color="1B4329")
    hd = [t("c_date", lang), t("c_days", lang), t("c_gdd", lang), t("c_amount", lang), "unit", "ha", t("c_ha", lang), "unit/ha", t("c_ndvi", lang)]
    ws.append(hd)
    for c in ws[ws.max_row]:
        c.font, c.fill = Font(bold=True, color="667085"), PatternFill("solid", fgColor="F2F4F7")
    for c in d["cuts"]:
        ws.append([c["date"], c.get("interval_days"), c.get("interval_gdd"), c.get("amount"), c.get("unit"), c.get("area_ha"), c.get("per_ha"), c.get("unit_ha"), c.get("ndvi_before")])
    for i in range(len(hd)):
        ws.column_dimensions[chr(65 + i)].width = 14
    ws2 = wb.create_sheet(t("regrowth", lang)[:31])
    ws2.sheet_view.rightToLeft = ar
    ws2.append([t("c_date", lang), "NDVI"])
    for x in d.get("ndvi") or []:
        ws2.append([x["date"], x["mean"]])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

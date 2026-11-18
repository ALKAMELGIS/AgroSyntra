# ruff: noqa: E501 - each sentence stays whole on one line, English and Arabic side by side
"""What the weather report says, in English or Arabic: titles, the summary tiles, one block per element (chart and its
figures), the advice, the monthly table and how the numbers were made."""

from __future__ import annotations

from datetime import date

from app.services.season_report import texts as stx
from app.services.weather_report import advice
from app.services.weather_report.catalog import ELEMENTS
from app.services.weather_report.charts import chart, step_of

TOPIC_NAME = {
    "weather": ("Weather", "الطقس"),
    "irrigation": ("Irrigation", "الري"),
    "crop": ("The crop", "المحصول"),
    "soil": ("Soil", "التربة"),
    "disease": ("Diseases and pests", "الأمراض والآفات"),
}
STATUS_LABEL = {"alert": ("Act", "تصرّف"), "watch": ("Watch", "انتبه"), "good": ("Note", "ملاحظة"), "nodata": ("Missing", "ناقص")}


def build(d: dict, lang: str = "en") -> dict:
    ar = lang == "ar"

    def L(en: str, a: str) -> str:  # noqa: N802
        return a if ar else en

    def dt(iso):
        return stx.date(iso, lang)

    n = stx.n
    f, ev, st = d["field"], d["events"], d["stats"]
    period = f"{dt(d['start'])} – {dt(d['end'])}"
    n_days = ev["days"]
    crop = stx.crop(d["crop"]["text"], lang) if d["crop"]["text"] else L("not set", "غير محدد")
    deg = L("°C", "°م")
    mm = L("mm", "مم")

    def tile(label, value, sub, tone=None):
        return {"label": label, "value": value, "sub": sub, "tone": tone}

    tx, tn, rn, e0, g = st.get("tmax"), st.get("tmin"), st.get("rain"), st.get("et0"), st.get("gdd")
    tm = st.get("tmean")
    tiles = [
        tile(L("Mean temperature", "متوسط الحرارة"), f"{n(tm['mean'], 1)} {deg}" if tm else "—", L(f"{n_days} days", f"{n_days} يوماً")),
        tile(L("Highest", "العظمى"), f"{n(tx['max'], 1)} {deg}" if tx else "—", dt(tx["max_date"]) if tx else " ", "watch" if tx and tx["max"] >= 40 else None),
        tile(L("Lowest", "الصغرى"), f"{n(tn['min'], 1)} {deg}" if tn else "—", dt(tn["min_date"]) if tn else " ", "watch" if tn and tn["min"] <= 0 else None),
        tile(L("Rainfall", "الأمطار"), f"{n(rn['sum'], 1)} {mm}" if rn else "—", L(f"{ev['rain_days']} rain days", f"{ev['rain_days']} أيام ممطرة")),
        tile("ET₀", f"{n(e0['sum'], 0)} {mm}" if e0 else "—", L(f"{n(e0['sum'] / max(1, n_days), 1)} mm a day", f"{n(e0['sum'] / max(1, n_days), 1)} مم يومياً") if e0 else " "),
        tile(L("Degree days", "الوحدات الحرارية"), n(g["max"], 0) if g else "—", L(f"base {n(d['base_temp'], 0)} °C", f"أساس {n(d['base_temp'], 0)} °م")),
    ]
    counts = [
        (L("Days at 40 °C or more", "أيام 40 °م فأكثر"), ev["hot40"], "alert" if ev["hot40"] else "good"),
        (L("Days at 35 °C or more", "أيام 35 °م فأكثر"), ev["hot35"], "watch" if ev["hot35"] else "good"),
        (L("Frost nights (0 °C or less)", "ليالي الصقيع (0 °م أو أقل)"), ev["frost"], "alert" if ev["frost"] else "good"),
        (L("Rain days (1 mm or more)", "أيام ممطرة (1 مم فأكثر)"), ev["rain_days"], "good"),
        (L("Heavy rain days (20 mm or more)", "أيام مطر غزير (20 مم فأكثر)"), ev["heavy_rain"], "watch" if ev["heavy_rain"] else "good"),
        (L("Gusts of 50 km/h or more", "هبّات 50 كم/س فأكثر"), ev["windy"], "watch" if ev["windy"] else "good"),
        (L("Days that suit spraying", "أيام مناسبة للرش"), ev["spray_ok"], "good"),
        (L("Days that favour leaf diseases", "أيام تناسب أمراض الأوراق"), ev["disease"], "watch" if ev["disease"] >= 3 else "good"),
    ]

    step = step_of(n_days)
    per = {"day": L("one point a day", "نقطة لكل يوم"), "week": L("one point a week", "نقطة لكل أسبوع"), "month": L("one point a month", "نقطة لكل شهر")}[step]
    blocks = []
    for k in d["elements"]:
        e = ELEMENTS[k]
        png = chart(k, d["days"], lang)
        unit = e["unit_ar"] if ar else e["unit"]
        main = e["keys"][-1] if e["kind"] == "band" else e["keys"][0]
        s = st.get(main)
        figs = []
        if s:
            if e["kind"] == "cum":
                figs = [
                    (L("At the end", "في النهاية"), f"{n(d['days'][-1].get(main), 1)} {unit}"),
                    (L("Lowest", "الأدنى"), f"{n(s['min'], 1)} {unit} · {dt(s['min_date'])}"),
                    (L("Highest", "الأعلى"), f"{n(s['max'], 1)} {unit} · {dt(s['max_date'])}"),
                ]
            else:
                if e["kind"] == "band":
                    hi_s, lo_s = st.get(e["keys"][0]), st.get(e["keys"][1])
                    figs = [
                        (L("Mean", "المتوسط"), f"{n(s['mean'], 1)} {unit}"),
                        (L("Highest", "الأعلى"), f"{n(hi_s['max'], 1)} {unit} · {dt(hi_s['max_date'])}"),
                        (L("Lowest", "الأدنى"), f"{n(lo_s['min'], 1)} {unit} · {dt(lo_s['min_date'])}"),
                    ]
                else:
                    figs = [
                        (L("Mean a day", "المتوسط اليومي"), f"{n(s['mean'], 2 if s['mean'] < 1 else 1)} {unit}"),
                        (L("Highest", "الأعلى"), f"{n(s['max'], 2 if s['max'] < 1 else 1)} {unit} · {dt(s['max_date'])}"),
                    ]
                    if e["agg"] == "sum":
                        figs.insert(0, (L("Total", "المجموع"), f"{n(s['sum'], 1)} {unit}"))
                    else:
                        figs.append((L("Lowest", "الأدنى"), f"{n(s['min'], 2 if s['max'] < 1 else 1)} {unit} · {dt(s['min_date'])}"))
        blocks.append({"key": k, "title": f"{e['ar'] if ar else e['en']} ({unit})", "what": e["what_ar"] if ar else e["what_en"], "chart": png, "figures": figs})

    adv = advice.build(d, lang)
    advice_rows = [{"topic": TOPIC_NAME[t_][1 if ar else 0], "items": [{**a, "label": STATUS_LABEL[a["status"]][1 if ar else 0]} for a in adv[t_]]} for t_ in advice.TOPICS if adv[t_]]

    months = stx.MONTHS["ar" if ar else "en"]
    month_rows = [[f"{months[int(m['month'][5:7]) - 1]} {m['month'][:4]}", n(m["tmax"], 1), n(m["tmin"], 1), n(m["rain"], 1), n(m["et0"], 0), n(m["rh"], 0), n(m["gdd"], 0)] for m in d["months"]]
    fc_days = ev["forecast_days"]
    meta = " · ".join(
        x
        for x in [
            L(f"{n(f['area_ha'], 1)} ha", f"{n(f['area_ha'], 1)} هكتار"),
            L(f"Crop: {crop}", f"المحصول: {crop}"),
            f"{f['lat']:.4f}, {f['lon']:.4f}",
            L(f"{n_days} days", f"{n_days} يوماً") + (L(f", {fc_days} of them forecast", f"، منها {fc_days} توقعات") if fc_days else ""),
        ]
        if x
    )
    notes = [
        L(
            "Source: Open-Meteo. Past days are the ERA5 reanalysis of ECMWF (about 9–25 km), the latest days and the days ahead come from weather forecast models. Values are for the field's location, not a station on the farm.",
            "المصدر: Open-Meteo. الأيام الماضية من إعادة التحليل ERA5 من المركز الأوروبي (دقة 9–25 كم تقريباً)، والأيام الأخيرة والقادمة من نماذج التنبؤ الجوي. القيم لموقع الحقل وليست من محطة في المزرعة.",
        ),
        L(f"Days are in the field's local time. Charts show {per} for this period.", f"الأيام بالتوقيت المحلي للحقل. الرسوم تعرض {per} لهذه الفترة."),
        L(
            f"Crop water use = Kc × ET₀ (Kc {n(d['kc'], 2)}, FAO-56 mid-season). Effective rain = 75% of rain above 2 mm a day.",
            f"استهلاك المحصول = Kc × ET₀ (Kc {n(d['kc'], 2)}، منتصف الموسم حسب FAO-56). المطر الفعّال = 75% من المطر فوق 2 مم يومياً.",
        ),
        L(f"Degree days = mean of the day's highest and lowest minus {n(d['base_temp'], 0)} °C, never below zero.", f"الوحدات الحرارية = متوسط العظمى والصغرى ناقص {n(d['base_temp'], 0)} °م، ولا تقل عن الصفر."),
        L(
            "Wet-leaf hours are hours with humidity at 90% or more. Spraying days: strongest wind under 15 km/h, no rain, not above 30 °C.",
            "ساعات ابتلال الأوراق هي ساعات الرطوبة 90% فأكثر. أيام الرش: أقوى رياح أقل من 15 كم/س، بلا مطر، والحرارة لا تتجاوز 30 °م.",
        ),
        L(
            "Advice is worked out from these numbers and the platform's crop and pest tables. Check in the field and follow local extension advice before acting.",
            "النصائح محسوبة من هذه الأرقام ومن جداول المحاصيل والآفات في المنصة. تحقق في الحقل واتبع إرشاد الجهات الزراعية المحلية قبل التنفيذ.",
        ),
    ]
    title = L("Weather report", "تقرير الطقس")
    return {
        "title": title,
        "subtitle": f"{d['org']} · {f['name']} · {period} · {L('generated', 'أُعدّ في')} {dt(d['generated'])}",
        "running": f"{title} · {f['name']} · {period}",
        "footer": stx.t("footer", lang),
        "field": f["name"],
        "meta": meta,
        "lead": _lead(d, lang),
        "tiles": tiles,
        "counts": counts,
        "blocks": blocks,
        "advice": advice_rows,
        "month_head": [
            L("Month", "الشهر"),
            L("Mean high °C", "متوسط العظمى °م"),
            L("Mean low °C", "متوسط الصغرى °م"),
            L("Rain mm", "المطر مم"),
            L("ET₀ mm", "ET₀ مم"),
            L("Humidity %", "الرطوبة %"),
            L("Degree days", "وحدات حرارية"),
        ],
        "month_rows": month_rows,
        "notes": notes,
        "h": {
            "summary": L("The period at a glance", "الفترة في لمحة"),
            "counts": L("Days that matter", "أيام مهمة"),
            "advice": L("Advice", "النصائح"),
            "elements": L("Weather elements", "عناصر الطقس"),
            "months": L("Month by month", "شهراً بشهر"),
            "method": L("How the numbers were made", "كيف حُسبت الأرقام"),
            "count": L("Days", "أيام"),
            "no_chart": L("No data for this element in this period.", "لا توجد بيانات لهذا العنصر في هذه الفترة."),
        },
        "today": date.today().isoformat(),
    }


def _lead(d: dict, lang: str) -> str:
    """One sentence that sums the period up."""
    ar = lang == "ar"
    ev, st = d["events"], d["stats"]
    tm, rn = st.get("tmean"), st.get("rain")
    if not tm:
        return "لا توجد بيانات طقس لهذه الفترة." if ar else "No weather data for this period."
    n = stx.n
    parts_en = [f"Mean {n(tm['mean'], 1)} °C", f"{n(rn['sum'] if rn else 0, 1)} mm of rain"]
    parts_ar = [f"متوسط الحرارة {n(tm['mean'], 1)} °م", f"{n(rn['sum'] if rn else 0, 1)} مم مطر"]
    if ev["hot40"]:
        parts_en.append(f"{ev['hot40']} days at 40 °C or more")
        parts_ar.append(f"{ev['hot40']} أيام 40 °م فأكثر")
    if ev["frost"]:
        parts_en.append(f"{ev['frost']} frost nights")
        parts_ar.append(f"{ev['frost']} ليالي صقيع")
    return ("، ".join(parts_ar) + ".") if ar else (", ".join(parts_en) + ".")

# ruff: noqa: E501 - each sentence stays whole on one line, English and Arabic side by side
"""Plain advice from the report's numbers: weather, irrigation, the crop, the soil and diseases.

Every sentence is built from the period's own figures (counts, totals, dates) and the platform's crop and pest tables;
nothing is guessed. Each item carries a status for its colour: alert, watch, good or nodata.
"""

from __future__ import annotations

from app.services import crops, knowledge
from app.services.season_report import texts as stx

TOPICS = ["weather", "irrigation", "crop", "soil", "disease"]


def _n(v, d=0, sign=False):
    return stx.n(v, d, sign)


def build(d: dict, lang: str) -> dict[str, list[dict]]:
    ar = lang == "ar"

    def L(en: str, a: str) -> str:  # noqa: N802
        return a if ar else en

    def dt(iso):
        return stx.date(iso, lang)

    ev, st, days = d["events"], d["stats"], d["days"]
    n_days = max(1, ev["days"])
    crop_name = stx.crop(d["crop"]["text"], lang) if d["crop"]["text"] else ""
    if not ar and crop_name:
        crop_name = crop_name[0].lower() + crop_name[1:]  # it sits mid-sentence
    out: dict[str, list[dict]] = {k: [] for k in TOPICS}

    def add(topic, status, text):
        out[topic].append({"status": status, "text": text})

    # ---------------------------------------------------------------- weather
    tx = st.get("tmax")
    if ev["hot40"]:
        add(
            "weather",
            "alert",
            L(
                f"{ev['hot40']} days reached 40 °C or more, the hottest {_n(tx['max'], 1)} °C on {dt(tx['max_date'])}. Irrigate at night or early in the morning, and don't spray or spread fertiliser in the midday heat.",
                f"وصلت الحرارة إلى 40 °م أو أكثر في {ev['hot40']} يوماً، وأعلاها {_n(tx['max'], 1)} °م في {dt(tx['max_date'])}. اسقِ ليلاً أو في الصباح الباكر، ولا ترش أو تنثر السماد في حر الظهيرة.",
            ),
        )
    elif ev["hot35"]:
        add(
            "weather",
            "watch",
            L(
                f"{ev['hot35']} days reached 35 °C or more (highest {_n(tx['max'], 1)} °C on {dt(tx['max_date'])}). Watch for heat stress at flowering and keep the soil moist on those days.",
                f"وصلت الحرارة إلى 35 °م أو أكثر في {ev['hot35']} يوماً (أعلاها {_n(tx['max'], 1)} °م في {dt(tx['max_date'])}). راقب إجهاد الحرارة وقت الإزهار وحافظ على رطوبة التربة في تلك الأيام.",
            ),
        )
    tn = st.get("tmin")
    if ev["frost"]:
        add(
            "weather",
            "alert",
            L(
                f"{ev['frost']} nights fell to 0 °C or below (lowest {_n(tn['min'], 1)} °C on {dt(tn['min_date'])}). Irrigate the evening before a frost night and cover sensitive crops and seedlings.",
                f"انخفضت الحرارة إلى 0 °م أو أقل في {ev['frost']} ليلة (أدناها {_n(tn['min'], 1)} °م في {dt(tn['min_date'])}). اسقِ مساء اليوم الذي يسبق ليلة الصقيع وغطِّ المحاصيل والشتلات الحساسة.",
            ),
        )
    gs = st.get("gust_max")
    if ev["windy"] and gs:
        add(
            "weather",
            "watch",
            L(
                f"{ev['windy']} days had gusts of 50 km/h or more (strongest {_n(gs['max'])} km/h on {dt(gs['max_date'])}). Don't spray on those days, and check pivots, shade nets and greenhouses.",
                f"هبّت رياح بسرعة 50 كم/س أو أكثر في {ev['windy']} يوماً (أقواها {_n(gs['max'])} كم/س في {dt(gs['max_date'])}). لا ترش في تلك الأيام، وافحص الرشاشات المحورية وشبك التظليل والبيوت المحمية.",
            ),
        )
    pct = round(100 * ev["spray_ok"] / n_days)
    add(
        "weather",
        "good" if pct >= 40 else "watch",
        L(
            f"{ev['spray_ok']} of {ev['days']} days ({pct}%) suited spraying all day: wind under 15 km/h, no rain and not above 30 °C.",
            f"{ev['spray_ok']} من {ev['days']} يوماً ({pct}%) كانت مناسبة للرش طوال اليوم: رياح أقل من 15 كم/س، بلا مطر، والحرارة لا تتجاوز 30 °م.",
        ),
    )
    ahead = [x for x in days if x["forecast"] and (x.get("wind_max") or 99) < 15 and (x.get("rain") or 0) < 0.2 and (x.get("tmax") or 99) <= 30]
    if ev["forecast_days"]:
        if ahead:
            add(
                "weather",
                "good",
                L("Next days that suit spraying (forecast): " + ", ".join(dt(x["date"]) for x in ahead[:5]) + ".", "الأيام القادمة المناسبة للرش (توقعات): " + "، ".join(dt(x["date"]) for x in ahead[:5]) + "."),
            )
        else:
            add("weather", "watch", L("No day in the forecast suits spraying all day; look for calm early mornings.", "لا يوجد يوم في التوقعات مناسب للرش طوال اليوم؛ ابحث عن الصباح الباكر الهادئ."))
    rn = st.get("rain")
    if rn and rn["sum"] >= 1:
        add(
            "weather",
            "good",
            L(
                f"Rain: {_n(rn['sum'], 1)} mm on {ev['rain_days']} days, the most {_n(rn['max'], 1)} mm on {dt(rn['max_date'])}.",
                f"الأمطار: {_n(rn['sum'], 1)} مم في {ev['rain_days']} يوماً، وأكثرها {_n(rn['max'], 1)} مم في {dt(rn['max_date'])}.",
            ),
        )
        if ev["heavy_rain"]:
            add(
                "weather",
                "watch",
                L(
                    f"{ev['heavy_rain']} days brought 20 mm or more: check drainage and let the soil dry before machines go in.",
                    f"هطل 20 مم أو أكثر في {ev['heavy_rain']} يوماً: افحص الصرف واترك التربة تجف قبل دخول الآليات.",
                ),
            )
    elif rn:
        add("weather", "nodata", L("No useful rain in the period: the crop's water came from irrigation alone.", "لم يهطل مطر مفيد في هذه الفترة: ماء المحصول كله من الري."))
    if ev["high_vpd"] and ev["high_vpd"] / n_days >= 0.2:
        add(
            "weather",
            "watch",
            L(
                f"On {ev['high_vpd']} days the air was very dry (vapour pressure deficit above 2.5 kPa): crops close their stomata at midday and grow less. Shorter, more frequent irrigations and windbreaks help.",
                f"كان الهواء جافاً جداً في {ev['high_vpd']} يوماً (عجز ضغط البخار فوق 2.5 كيلوباسكال): تغلق المحاصيل ثغورها ظهراً ويقل نموها. يفيد الري الأقصر والأكثر تكراراً ومصدات الرياح.",
            ),
        )

    # ---------------------------------------------------------------- irrigation
    et0, etc, eff = st.get("et0"), st.get("etc"), st.get("eff_rain")
    if et0:
        need = max(0.0, (etc["sum"] if etc else 0) - (eff["sum"] if eff else 0))
        area = d["field"]["area_ha"]
        if not d["crop"]["text"]:
            add(
                "irrigation",
                "nodata",
                L(
                    "No crop is set on this field, so the figures use ET₀ as it is (Kc = 1). Set the crop in the field's season for the crop's own numbers.",
                    "لم يُحدد محصول لهذا الحقل، لذا الأرقام تستخدم ET₀ كما هو (Kc = 1). حدد المحصول في موسم الحقل لتحصل على أرقامه الخاصة.",
                ),
            )
        add(
            "irrigation",
            "watch" if need > 0 else "good",
            L(
                f"The crop used about {_n(etc['sum'])} mm of water ({_n(d['kc'], 2)} × ET₀ {_n(et0['sum'])} mm) and effective rain covered {_n(eff['sum'] if eff else 0)} mm. Irrigation had to supply about {_n(need)} mm net: {_n(need * 10)} m³ per hectare, {_n(need * 10 * area)} m³ for the field's {_n(area, 1)} ha, before the system's losses.",
                f"استهلك المحصول نحو {_n(etc['sum'])} مم من الماء ({_n(d['kc'], 2)} × ET₀ {_n(et0['sum'])} مم) وغطى المطر الفعّال {_n(eff['sum'] if eff else 0)} مم. كان على الري أن يوفر نحو {_n(need)} مم صافية: {_n(need * 10)} م³ للهكتار، و{_n(need * 10 * area)} م³ لمساحة الحقل {_n(area, 1)} هكتار، قبل فواقد نظام الري.",
            ),
        )
        avg = etc["sum"] / n_days if etc else 0
        if etc and etc["max"]:
            add(
                "irrigation",
                "good",
                L(
                    f"Daily use averaged {_n(avg, 1)} mm and peaked at {_n(etc['max'], 1)} mm on {dt(etc['max_date'])}: the system should deliver at least that on the hottest days.",
                    f"بلغ متوسط الاستهلاك اليومي {_n(avg, 1)} مم وأعلاه {_n(etc['max'], 1)} مم في {dt(etc['max_date'])}: يجب أن يوفر نظام الري هذه الكمية على الأقل في أشد الأيام حراً.",
                ),
            )
        taw = d["awc"] * d["root_m"]
        raw = d["p_frac"] * taw
        if avg > 0.2:
            soil = d["field"]["soil_type"] or L("loam (assumed: no soil type set)", "طميية (افتراض: لم يُحدد نوع التربة)")
            add(
                "irrigation",
                "good",
                L(
                    f"With {soil} soil (about {_n(d['awc'])} mm of water per metre) and roots to {_n(d['root_m'], 1)} m, the crop can use about {_n(raw)} mm between irrigations: about every {_n(max(1, raw / avg))} days at this period's use.",
                    f"مع تربة {soil} (نحو {_n(d['awc'])} مم ماء لكل متر) وجذور حتى {_n(d['root_m'], 1)} م، يستطيع المحصول استهلاك نحو {_n(raw)} مم بين ريّتين: أي كل {_n(max(1, raw / avg))} أيام تقريباً بمعدل استهلاك هذه الفترة.",
                ),
            )
        fut = [x for x in days if x["forecast"]]
        if fut:
            fu = sum(x["etc"] for x in fut)
            fr = sum(x["rain"] or 0 for x in fut)
            add(
                "irrigation",
                "watch",
                L(
                    f"Next {len(fut)} days (forecast): the crop will use about {_n(fu)} mm, with {_n(fr, 1)} mm of rain expected.",
                    f"الأيام الـ{len(fut)} القادمة (توقعات): سيستهلك المحصول نحو {_n(fu)} مم، والمطر المتوقع {_n(fr, 1)} مم.",
                ),
            )
    else:
        add("irrigation", "nodata", L("No evapotranspiration figures for this period.", "لا توجد أرقام للتبخر-نتح في هذه الفترة."))

    # ---------------------------------------------------------------- crop
    facts = d["crop"]["facts"]
    if facts:
        lo, hi = facts.get("temp") or [None, None]
        means = [x["tmean"] for x in days if x.get("tmean") is not None]
        if lo is not None and means:
            inside = sum(1 for v in means if lo <= v <= hi)
            above = sum(1 for v in means if v > hi)
            below = sum(1 for v in means if v < lo)
            share = round(100 * inside / len(means))
            add(
                "crop",
                "good" if share >= 60 else "watch",
                L(
                    f"The mean temperature was in {crop_name}'s best range ({lo}–{hi} °C) on {share}% of days; {above} days were warmer and {below} cooler.",
                    f"كان متوسط الحرارة ضمن المدى الأفضل لـ{crop_name} ({lo}–{hi} °م) في {share}% من الأيام؛ {above} يوماً كانت أدفأ و{below} أبرد.",
                ),
            )
        g = st.get("gdd")
        if g:
            add(
                "crop",
                "good",
                L(f"The crop received {_n(g['max'])} growing degree days above {_n(d['base_temp'])} °C over the period.", f"استقبل المحصول {_n(g['max'])} وحدة حرارية فوق {_n(d['base_temp'])} °م خلال الفترة."),
            )
        reg = (facts.get("regions") or {}).get(d["region"])
        if reg:
            rname = crops.REGION_NAME[lang].get(d["region"], "")
            note = reg.get("note_ar" if ar else "note_en")
            add(
                "crop",
                "good",
                L(
                    f"In the {rname} region {crop_name} is usually sown in {crops._span(reg['sow'], lang)} and harvested in {crops._span(reg['harvest'], lang)}."
                    + (f" {note[0].upper() + note[1:]}." if note else ""),
                    f"في منطقة {rname} يُزرع {crop_name} عادة في {crops._span(reg['sow'], lang)} ويُحصد في {crops._span(reg['harvest'], lang)}." + (f" {note}." if note else ""),
                ),
            )
        wm = facts.get("water_mm")
        if wm:
            add("crop", "good", L(f"A full season of {crop_name} needs about {wm[0]}–{wm[1]} mm of water.", f"يحتاج موسم كامل من {crop_name} إلى نحو {wm[0]}–{wm[1]} مم من الماء."))
    elif d["crop"]["text"]:
        add(
            "crop",
            "nodata",
            L(f"{crop_name[:1].upper() + crop_name[1:]} is not in the crop tables yet, so there is no crop-specific advice.", f"{crop_name} غير موجود في جداول المحاصيل بعد، لذا لا توجد نصائح خاصة به."),
        )
    else:
        add("crop", "nodata", L("Set the field's crop in its season to get advice for that crop.", "حدد محصول الحقل في موسمه لتحصل على نصائح خاصة به."))

    # ---------------------------------------------------------------- soil
    stype = d["field"]["soil_type"]
    if stype:
        sandy = "sand" in stype.lower()
        add(
            "soil",
            "watch" if sandy else "good",
            L(
                f"Soil: {stype}, holding about {_n(d['awc'])} mm of water per metre." + (" Sandy soil drains fast: water little and often, and split fertiliser into several doses." if sandy else ""),
                f"التربة: {stype}، وتحتفظ بنحو {_n(d['awc'])} مم ماء لكل متر." + (" التربة الرملية تصرف الماء بسرعة: اسقِ كميات قليلة ومتكررة، وقسّم السماد على عدة دفعات." if sandy else ""),
            ),
        )
    else:
        add("soil", "nodata", L("The field has no soil type set: add it in the field's settings for better irrigation figures.", "لم يُحدد نوع تربة الحقل: أضفه في إعدادات الحقل لأرقام ري أدق."))
    stt = st.get("soil_t")
    if stt:
        add(
            "soil",
            "good",
            L(
                f"Topsoil temperature averaged {_n(stt['mean'], 1)} °C, from {_n(stt['min'], 1)} to {_n(stt['max'], 1)} °C (weather model).",
                f"بلغ متوسط حرارة سطح التربة {_n(stt['mean'], 1)} °م، من {_n(stt['min'], 1)} إلى {_n(stt['max'], 1)} °م (نموذج طقس).",
            ),
        )
    lab = d["lab"]
    ec = lab.get("ece", lab.get("ec"))
    salt = (facts or {}).get("salt")
    if ec is not None and salt:
        thr, slope = salt
        if ec > thr:
            loss = min(100, slope * (ec - thr))
            add(
                "soil",
                "alert",
                L(
                    f"Soil salinity {_n(ec, 1)} dS/m is above {crop_name}'s threshold of {_n(thr, 1)} dS/m: expect about {_n(loss)}% less yield. Leach with extra water, and drip irrigation keeps salt away from the roots.",
                    f"ملوحة التربة {_n(ec, 1)} ديسيسيمنز/م أعلى من حد تحمل {crop_name} ({_n(thr, 1)}): توقع نقصاً في الإنتاج بنحو {_n(loss)}%. اغسل التربة بماء إضافي، والري بالتنقيط يبعد الملح عن الجذور.",
                ),
            )
        else:
            add("soil", "good", L(f"Soil salinity {_n(ec, 1)} dS/m is within {crop_name}'s tolerance ({_n(thr, 1)} dS/m).", f"ملوحة التربة {_n(ec, 1)} ديسيسيمنز/م ضمن حد تحمل {crop_name} ({_n(thr, 1)})."))
    ph = lab.get("ph")
    if ph is not None and (ph < 5.5 or ph > 8.5):
        add(
            "soil",
            "watch",
            L(
                f"Soil pH {_n(ph, 1)} limits some nutrients: ask about {'lime' if ph < 5.5 else 'sulphur and acid-forming fertilisers'}.",
                f"حموضة التربة {_n(ph, 1)} تحد من امتصاص بعض العناصر: استشر بشأن {'الجير' if ph < 5.5 else 'الكبريت والأسمدة الحمضية'}.",
            ),
        )
    if not lab:
        add(
            "soil",
            "nodata",
            L("No soil lab results on this field yet: a sampling plan gives salinity, pH and nutrients.", "لا توجد نتائج مختبر للتربة في هذا الحقل بعد: خطة العينات تعطي الملوحة والحموضة والعناصر."),
        )

    # ---------------------------------------------------------------- diseases and pests
    k = ev["disease"]
    level = "alert" if k >= 10 or k / n_days >= 0.25 else "watch" if k >= 3 or k / n_days >= 0.08 else "good"
    lv = {"alert": L("high", "مرتفع"), "watch": L("moderate", "متوسط"), "good": L("low", "منخفض")}[level]
    add(
        "disease",
        level,
        L(
            f"The weather favoured fungal leaf diseases on {k} days (leaves wet for 10 hours or more at 15–30 °C): risk {lv}."
            + (" Scout the lower leaves after such nights and spray a registered fungicide at the first signs." if level != "good" else ""),
            f"كان الطقس مناسباً لأمراض الأوراق الفطرية في {k} يوماً (أوراق مبتلة 10 ساعات أو أكثر عند 15–30 °م): الخطر {lv}."
            + (" افحص الأوراق السفلية بعد هذه الليالي ورش مبيداً فطرياً مسجلاً عند أول الأعراض." if level != "good" else ""),
        ),
    )
    if d["crop"]["key"]:
        ids = set(facts.get("pests") or []) if facts else set()
        ents = [
            e
            for e in knowledge.entries()
            if e["kind"] in ("disease", "pest") and (e["id"] in ids or d["crop"]["key"] in (e.get("crops") or [])) and (d["region"] in (e.get("regions") or []) or d["region"] == "global")
        ]
        for e in ents[:5]:
            name = crops.PEST_AR.get(e["id"], e["title"]) if ar else e["title"]
            short = (e.get("short_ar" if ar else "short_en") or "").replace("\n", " ")
            if short:
                add("disease", "watch", f"{name}: {short}")
    return out

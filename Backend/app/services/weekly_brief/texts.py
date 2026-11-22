"""Weekly field brief wording (English / Arabic): short sentences that say what to do, where and when."""

from __future__ import annotations

T: dict[str, dict[str, str]] = {
    "title": {"en": "Weekly field brief", "ar": "الموجز الأسبوعي للحقل"},
    "subtitle": {"en": "{field} · week {w} · {a} – {b}", "ar": "{field} · الأسبوع {w} · {a} – {b}"},
    "running": {"en": "Weekly field brief · {field}", "ar": "الموجز الأسبوعي · {field}"},
    "footer": {"en": "AgroSyntra · {org} · prepared {d}", "ar": "AgroSyntra · {org} · أُعدّ في {d}"},
    "this_week": {"en": "This week", "ar": "هذا الأسبوع"},
    "the_field": {"en": "The field now", "ar": "الحقل الآن"},
    "where": {"en": "Latest image", "ar": "آخر صورة"},
    "next7": {"en": "Next 7 days", "ar": "الأيام السبعة القادمة"},
    "sources": {"en": "Sources", "ar": "المصادر"},
    # verdicts
    "v_water_stress": {"en": "Water stress now", "ar": "إجهاد مائي الآن"},
    "v_water_now": {"en": "Needs water this week", "ar": "يحتاج ماءً هذا الأسبوع"},
    "v_water_soon": {"en": "Water within two days", "ar": "الري خلال يومين"},
    "v_check": {"en": "Walk the field this week", "ar": "افحص الحقل هذا الأسبوع"},
    "v_ok": {"en": "On track", "ar": "على المسار"},
    "v_nodata": {"en": "Waiting for clear images", "ar": "بانتظار صور صافية"},
    "why_water_stress": {"en": "The root zone has used most of its water; every day without irrigation now costs yield.", "ar": "استهلكت منطقة الجذور معظم مائها؛ كل يوم بلا ري الآن يكلّف إنتاجاً."},
    "why_water_now": {"en": "Soil water is at the refill line and the crop needs {etc} mm in the next 7 days.", "ar": "رطوبة التربة عند خط إعادة الري، ويحتاج المحصول {etc} مم في الأيام السبعة القادمة."},
    "why_water_soon": {"en": "Soil water reaches the refill line on {d}.", "ar": "تصل رطوبة التربة إلى خط إعادة الري يوم {d}."},
    "why_ok": {"en": "Water and vegetation are where they should be; keep the plan below.", "ar": "الماء والنمو في وضعهما الطبيعي؛ تابع الخطة أدناه."},
    "why_nodata": {"en": "No clear satellite image in the last weeks; the plan uses the weather and soil model only.", "ar": "لا صورة صافية في الأسابيع الأخيرة؛ الخطة مبنية على الطقس ونموذج التربة فقط."},
    # tasks
    "t_irrigate_pivot": {"en": "Irrigate {mm} mm this week: {passes}{speed}", "ar": "ري {mm} مم هذا الأسبوع: {passes}{speed}"},
    "passes_1": {"en": "one pass", "ar": "دورة واحدة"},
    "passes_2": {"en": "two passes", "ar": "دورتان"},
    "passes_n": {"en": "{n} passes", "ar": "{n} دورات"},
    "st_alert": {"en": "Act now", "ar": "تصرّف الآن"},
    "st_watch": {"en": "This week", "ar": "هذا الأسبوع"},
    "st_good": {"en": "On track", "ar": "على المسار"},
    "st_nodata": {"en": "No images", "ar": "لا صور"},
    "t_speed": {"en": " at {s} % speed", "ar": " بسرعة {s} %"},
    "t_irrigate_daily": {"en": "Irrigate {mm} mm a day{hours}", "ar": "ري {mm} مم يومياً{hours}"},
    "t_hours": {"en": " ({h} h of pumping)", "ar": " ({h} ساعة ضخ)"},
    "t_irrigate_why": {
        "en": "Crop needs {etc} mm over 7 days (ETc), rain gives {rain} mm; refill {refill} mm now",
        "ar": "حاجة المحصول {etc} مم خلال 7 أيام، والمطر يعطي {rain} مم؛ إعادة تعبئة {refill} مم الآن",
    },
    "t_no_irrigation": {"en": "No irrigation needed before {d}", "ar": "لا حاجة للري قبل {d}"},
    "t_no_irrigation_why": {"en": "Soil water {p} %, refill line {r} %", "ar": "رطوبة التربة {p} %، وخط إعادة الري {r} %"},
    "t_spray": {"en": "Best spray window: {day} {a}–{b}", "ar": "أفضل وقت للرش: {day} من {a} إلى {b}"},
    "t_spray_why": {"en": "Calm, dry and mild; {n} suitable hours this week", "ar": "هادئ وجاف ومعتدل؛ {n} ساعة مناسبة هذا الأسبوع"},
    "t_no_spray": {"en": "No good spray window this week", "ar": "لا وقت مناسب للرش هذا الأسبوع"},
    "t_no_spray_why": {"en": "Wind, rain or heat every day; check again on the next forecast", "ar": "رياح أو مطر أو حرارة كل يوم؛ راجع التوقعات القادمة"},
    "t_scout": {"en": "Walk the field", "ar": "تفقّد الحقل"},
    "t_stage": {"en": "Get ready for {stage}", "ar": "استعد لمرحلة {stage}"},
    "t_stage_why": {"en": "Expected around {d} ({gdd} °C·d); plan this stage's work", "ar": "متوقعة حوالي {d} ({gdd} °م·يوم)؛ خطط لأعمال هذه المرحلة"},
    "t_image": {"en": "Order a fresh image check", "ar": "انتظر صورة جديدة"},
    "t_image_why": {"en": "Last clear image is {n} days old", "ar": "آخر صورة صافية عمرها {n} يوماً"},
    "when_now": {"en": "Now", "ar": "الآن"},
    "when_week": {"en": "This week", "ar": "هذا الأسبوع"},
    # tiles
    "k_stage": {"en": "Crop stage", "ar": "مرحلة المحصول"},
    "k_ndvi": {"en": "Vegetation (NDVI)", "ar": "النمو (NDVI)"},
    "k_soil": {"en": "Soil water", "ar": "رطوبة التربة"},
    "k_week": {"en": "Rain · ET₀ next 7 days", "ar": "المطر · ET₀ للأيام السبعة"},
    "sown_days": {"en": "{n} days since sowing", "ar": "{n} يوماً منذ الزراعة"},
    "gdd_since": {"en": "{g} °C·d since sowing", "ar": "{g} °م·يوم منذ الزراعة"},
    "next_eta": {"en": "{s} ≈ {d}", "ar": "{s} ≈ {d}"},
    "no_crop": {"en": "Add the crop and sowing date", "ar": "أضف المحصول وتاريخ الزراعة"},
    "vs_week": {"en": "{v} vs last week", "ar": "{v} عن الأسبوع الماضي"},
    "vs_year": {"en": "{v} vs {y}", "ar": "{v} عن {y}"},
    "img_date": {"en": "image {d}", "ar": "صورة {d}"},
    "refill_at": {"en": "refill line {r} %", "ar": "خط إعادة الري {r} %"},
    "dry_week": {"en": "dry week ahead", "ar": "أسبوع جاف قادم"},
    "wet_week": {"en": "{n} rainy days", "ar": "{n} أيام ممطرة"},
    "sown": {"en": "Sown", "ar": "مزروع"},
    "before_stage": {"en": "Before {s}", "ar": "قبل {s}"},
    # weather table
    "spray_ok": {"en": "spray", "ar": "رش"},
    "legend": {
        "en": "Green bar: hours good for spraying · figures are the day's high and low, rain and reference evapotranspiration",
        "ar": "الشريط الأخضر: ساعات مناسبة للرش · الأرقام: العظمى والصغرى والمطر والتبخر المرجعي",
    },
    "src": {
        "en": "Sentinel-2 clear image {img} · weather {wx} · soil water: FAO-56 model with Kc from {kc} · stages: {st}",
        "ar": "صورة Sentinel-2 صافية {img} · الطقس {wx} · رطوبة التربة: نموذج FAO-56 بمعامل محصول من {kc} · المراحل: {st}",
    },
    "no_forecast": {"en": "Forecast unavailable", "ar": "التوقعات غير متاحة"},
    "no_image": {"en": "No clear image of this field yet", "ar": "لا توجد صورة صافية لهذا الحقل بعد"},
    "wa_head": {"en": "{field} · {verdict}", "ar": "{field} · {verdict}"},
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s

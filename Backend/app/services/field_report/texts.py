"""Field report wording (English / Arabic) — plain sentences a farmer acts on. Shares palette, numbers and dates with the season report."""
from __future__ import annotations

from app.services.season_report.texts import n

T: dict[str, dict[str, str]] = {
    "title": {"en": "Field report", "ar": "تقرير الحقل"},
    "generated": {"en": "Generated {d}", "ar": "أُعدّ في {d}"},
    "all_seasons": {"en": "Last 12 months", "ar": "آخر 12 شهراً"},
    "status_good": {"en": "On track", "ar": "على المسار"}, "status_watch": {"en": "Check soon", "ar": "افحص قريباً"},
    "status_alert": {"en": "Needs attention", "ar": "يحتاج تدخلاً"}, "status_nodata": {"en": "No images yet", "ar": "لا صور بعد"},
    "lead_ok": {"en": "No problems detected in the latest satellite images.", "ar": "لا مشكلات ظاهرة في آخر صور الأقمار الصناعية."},
    "lead_nodata": {"en": "No clear satellite images for this field yet — results appear after the first cloud-free pass.",
                    "ar": "لا توجد صور واضحة لهذا الحقل بعد — تظهر النتائج بعد أول مرور للقمر الصناعي بلا غيوم."},
    "sown": {"en": "Sown {d}", "ar": "زُرع في {d}"},
    "at_a_glance": {"en": "The field today", "ar": "الحقل اليوم"},
    "ndvi_tile": {"en": "Crop vigour (NDVI)", "ar": "قوة النمو (NDVI)"},
    "ndmi_tile": {"en": "Leaf moisture (NDMI)", "ar": "رطوبة الأوراق (NDMI)"},
    "rain_tile": {"en": "Rain this season", "ar": "أمطار الموسم"},
    "gdd_tile": {"en": "Heat units (GDD)", "ar": "الوحدات الحرارية (GDD)"},
    "rising": {"en": "rising {v} every 10 days", "ar": "يرتفع {v} كل 10 أيام"},
    "falling": {"en": "falling {v} every 10 days", "ar": "ينخفض {v} كل 10 أيام"},
    "steady": {"en": "steady", "ar": "مستقر"},
    "on_date": {"en": "on {d}", "ar": "في {d}"},
    "since": {"en": "since {d}", "ar": "منذ {d}"},
    "base": {"en": "base {t} °C", "ar": "أساس {t} °م"},
    "no_weather": {"en": "weather unavailable", "ar": "الطقس غير متاح"},
    "condition": {"en": "Crop condition this season", "ar": "حالة المحصول هذا الموسم"},
    "latest_map": {"en": "Latest image · {d}", "ar": "آخر صورة · {d}"},
    "chart_title": {"en": "Crop vigour over the season (NDVI)", "ar": "قوة النمو خلال الموسم (NDVI)"},
    "chart_key": {"en": "Line: field average · band: weakest to strongest 10% of the field · amber dot: sudden drop",
                  "ar": "الخط: متوسط الحقل · الشريط: من أضعف إلى أقوى 10% من الحقل · النقطة البرتقالية: هبوط مفاجئ"},
    "weak": {"en": "weak", "ar": "ضعيف"}, "strong": {"en": "strong", "ar": "قوي"},
    "todo": {"en": "What to do", "ar": "ماذا نفعل"},
    "todo_none": {"en": "Nothing urgent — keep monitoring with each new image.", "ar": "لا شيء عاجل — تابع المراقبة مع كل صورة جديدة."},
    "sev_critical": {"en": "Act now", "ar": "تصرّف الآن"}, "sev_warning": {"en": "Check", "ar": "افحص"}, "sev_info": {"en": "Note", "ar": "ملاحظة"},
    "zones": {"en": "Productivity zones", "ar": "المناطق الإنتاجية"},
    "zones_none": {"en": "No zone map yet — build one from the Zones tab to manage the field by zone.",
                   "ar": "لا توجد خريطة مناطق بعد — أنشئها من تبويب المناطق لإدارة الحقل حسب المنطقة."},
    "col_zone": {"en": "Zone", "ar": "المنطقة"}, "col_area": {"en": "Area, ha", "ar": "المساحة، هكتار"}, "col_share": {"en": "Share", "ar": "النسبة"},
    "col_level": {"en": "Productivity (field = 1.00)", "ar": "الإنتاجية (الحقل = 1.00)"}, "col_uniform": {"en": "Uniformity", "ar": "التجانس"},
    "zone_name": {"en": "Zone {k}", "ar": "المنطقة {k}"}, "lowest": {"en": "weakest", "ar": "الأضعف"}, "highest": {"en": "strongest", "ar": "الأقوى"},
    "soil": {"en": "Soil test", "ar": "تحليل التربة"},
    "soil_sub": {"en": "mean of {k} samples", "ar": "متوسط {k} عينات"},
    "ops": {"en": "Operations", "ar": "العمليات"},
    "ops_none": {"en": "No operations recorded for this field.", "ar": "لا توجد عمليات مسجّلة لهذا الحقل."},
    "col_date": {"en": "Date", "ar": "التاريخ"}, "col_op": {"en": "Operation", "ar": "العملية"}, "col_status": {"en": "Status", "ar": "الحالة"},
    "col_inputs": {"en": "Inputs", "ar": "المُدخلات"}, "col_cost": {"en": "Cost", "ar": "التكلفة"},
    "op_planned": {"en": "Planned", "ar": "مخطّطة"}, "op_in_progress": {"en": "In progress", "ar": "جارية"}, "op_done": {"en": "Done", "ar": "منجزة"},
    "op_cancelled": {"en": "Cancelled", "ar": "ملغاة"},
    "how_to_read": {"en": "How to read this report", "ar": "كيف تقرأ هذا التقرير"},
    "note_1": {"en": "NDVI measures how green and dense the crop is: under 0.3 bare soil or a weak crop, 0.3–0.6 developing, over 0.6 a dense, healthy canopy.",
               "ar": "يقيس NDVI مدى خضرة المحصول وكثافته: أقل من 0.3 تربة مكشوفة أو محصول ضعيف، من 0.3 إلى 0.6 محصول في طور النمو، أكثر من 0.6 غطاء كثيف وسليم."},
    "note_2": {"en": "NDMI shows water in the leaves; values under 0 point to water stress.", "ar": "يُظهر NDMI الماء في الأوراق؛ القيم الأقل من 0 تشير إلى إجهاد مائي."},
    "note_3": {"en": "Images come from the Sentinel-2 satellites every few days; cloudy images are left out.",
               "ar": "الصور من أقمار Sentinel-2 كل بضعة أيام؛ تُستبعد الصور الغائمة."},
    "note_4": {"en": "Advice is rule-based and transparent — always confirm in the field before acting.",
               "ar": "التوصيات مبنية على قواعد واضحة — تأكّد دائماً ميدانياً قبل التنفيذ."},
    "summary_sheet": {"en": "Summary", "ar": "الملخص"}, "series_sheet": {"en": "Vigour by date", "ar": "النمو حسب التاريخ"},
    "zones_sheet": {"en": "Zones", "ar": "المناطق"}, "ops_sheet": {"en": "Operations", "ar": "العمليات"},
    "col_mean": {"en": "Average", "ar": "المتوسط"}, "col_p10": {"en": "Weakest 10%", "ar": "أضعف 10%"}, "col_p90": {"en": "Strongest 10%", "ar": "أقوى 10%"},
    "col_cover": {"en": "Clear area, %", "ar": "المساحة الصافية، %"}, "col_flag": {"en": "Flag", "ar": "تنبيه"}, "drop": {"en": "Sudden drop", "ar": "هبوط مفاجئ"},
    "comment": {"en": "Comment", "ar": "تعليق"},
    "past_drops": {"en": "Earlier this season vigour dropped suddenly {k} times ({dates}); the field has recovered since — check the yield map at harvest for lasting damage.",
                   "ar": "تراجعت قوة النمو فجأة {k} مرات في وقت سابق من الموسم ({dates})؛ وتعافى الحقل بعدها — راجع خريطة الإنتاج عند الحصاد لرصد أي ضرر دائم."},
    "past_drop": {"en": "Earlier this season vigour dropped suddenly on {dates}; the field has recovered since.",
                  "ar": "تراجعت قوة النمو فجأة في {dates} في وقت سابق من الموسم؛ وتعافى الحقل بعدها."},
}

ADVICE: dict[str, dict[str, str]] = {
    "vegetation_drop": {"en": "Crop vigour dropped to {value} on {date} (about {expected} expected). Walk the field to check for stress, pests or lodging.",
                        "ar": "تراجعت قوة النمو إلى {value} في {date} (المتوقع حوالي {expected}). افحص الحقل ميدانياً بحثاً عن إجهاد أو آفات أو رقاد."},
    "declining_vigor": {"en": "Vigour is falling ({trend} NDVI every 10 days). Normal close to harvest — otherwise check the field.",
                        "ar": "قوة النمو تتراجع ({trend} NDVI كل 10 أيام). طبيعي قرب الحصاد — وإلا فافحص الحقل."},
    "active_growth": {"en": "The crop is growing well ({trend} NDVI every 10 days).", "ar": "المحصول ينمو جيداً ({trend} NDVI كل 10 أيام)."},
    "moisture_stress": {"en": "Leaves are short of water (NDMI {ndmi}). Check irrigation and soil moisture.",
                        "ar": "الأوراق تعاني نقص الماء (NDMI {ndmi}). راجع الري ورطوبة التربة."},
    "heterogeneity": {"en": "The field is uneven ({cv}% variation). Variable-rate application is likely to pay — build productivity zones.",
                      "ar": "الحقل غير متجانس (تباين {cv}%). التطبيق بمعدل متغير مُجدٍ غالباً — أنشئ مناطق إنتاجية."},
    "low_zone_share": {"en": "{share}% of the field is in the weakest zone — take soil samples there first.",
                       "ar": "{share}% من الحقل في المنطقة الأضعف — ابدأ أخذ عينات التربة منها."},
    "liming": {"en": "The soil is acidic (average pH {ph}; {low} samples under 6.0) — consider variable-rate liming.",
               "ar": "التربة حامضية (متوسط pH {ph}؛ {low} عينة أقل من 6.0) — فكّر في إضافة الجير بمعدل متغير."},
    "alkalinity": {"en": "The soil is alkaline (average pH {ph}) — watch iron, zinc and manganese.",
                   "ar": "التربة قلوية (متوسط pH {ph}) — راقب الحديد والزنك والمنغنيز."},
    "organic_matter": {"en": "Organic matter is under 2% — keep crop residues and consider cover crops.",
                       "ar": "المادة العضوية أقل من 2% — احتفظ بمخلفات المحصول وفكّر في محاصيل التغطية."},
    "phosphorus": {"en": "Phosphorus is low (under 15 mg/kg) — plan a build-up phosphorus application.",
                   "ar": "الفوسفور منخفض (أقل من 15 ملغ/كغ) — خطّط لتسميد فوسفوري بنائي."},
    "potassium": {"en": "Potassium is low (under 120 mg/kg) — apply potassium by zone.", "ar": "البوتاسيوم منخفض (أقل من 120 ملغ/كغ) — أضف البوتاسيوم حسب المنطقة."},
    "nitrogen": {"en": "Soil nitrate is low (under 10 mg/kg) — plan nitrogen and size the rate to your yield goal and the lab's method.",
                 "ar": "نترات التربة منخفضة (أقل من 10 ملغ/كغ) — خطّط للتسميد النيتروجيني وحدّد المعدل حسب الإنتاج المستهدف وطريقة المختبر."},
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def advice(rec: dict, lang: str, fmt_date) -> str:
    """Translate one recommendation; anything unknown keeps the engine's English message."""
    tpl = ADVICE.get(rec.get("topic") or "")
    if not tpl:
        return rec.get("message", "")
    p = dict(rec.get("params") or {})
    if "trend" in p:
        p["trend"] = n(p["trend"], 3, sign=True)
    for k in ("value", "expected", "ndmi"):
        if k in p:
            p[k] = n(p[k], 2)
    if "date" in p:
        p["date"] = fmt_date(p["date"], lang)
    try:
        return (tpl.get(lang) or tpl["en"]).format(**p)
    except (KeyError, IndexError):
        return rec.get("message", "")

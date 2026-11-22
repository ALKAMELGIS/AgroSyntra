"""Wording of the farm-record reports (English / Arabic)."""

from __future__ import annotations

T: dict[str, dict[str, str]] = {
    # water
    "w_title": {"en": "Irrigation and water use", "ar": "الري واستهلاك الماء"},
    "w_sub": {"en": "{field} · since {d}", "ar": "{field} · منذ {d}"},
    "w_run": {"en": "Water use · {field}", "ar": "استهلاك الماء · {field}"},
    "footer": {"en": "AgroSyntra · {org} · prepared {d}", "ar": "AgroSyntra · {org} · أُعدّ في {d}"},
    "w_none": {"en": "No irrigation logged yet", "ar": "لم يُسجَّل أي ري بعد"},
    "w_none_why": {
        "en": "The crop needed {need} mm since {d}. Log each irrigation (one tap on the field page) to compare.",
        "ar": "احتاج المحصول {need} مم منذ {d}. سجّل كل رية (بضغطة من صفحة الحقل) لتظهر المقارنة.",
    },
    "w_under": {"en": "Under-watered: {a} of {n} mm ({p} %)", "ar": "ري أقل من الحاجة: {a} من {n} مم ({p} %)"},
    "w_under_why": {
        "en": "The crop used {gap} mm more than it was given; the soil made up the rest. Expect stress if it goes on.",
        "ar": "استهلك المحصول {gap} مم أكثر مما أُعطي؛ وعوّضت التربة الباقي. توقّع إجهاداً إن استمر.",
    },
    "w_ok": {"en": "Water matched the crop's need ({p} %)", "ar": "الماء طابق حاجة المحصول ({p} %)"},
    "w_ok_why": {"en": "{a} mm applied against {n} mm needed since {d}.", "ar": "أُضيف {a} مم مقابل حاجة {n} مم منذ {d}."},
    "w_over": {"en": "More water than the crop used ({p} %)", "ar": "ماء أكثر مما استهلكه المحصول ({p} %)"},
    "w_over_why": {
        "en": "About {x} mm ({m3} m³) went past the roots: cut the run time or skip a pass when the soil is wet.",
        "ar": "نحو {x} مم ({m3} م³) تجاوزت منطقة الجذور: قلّل زمن التشغيل أو تجاوز دورة عندما تكون التربة رطبة.",
    },
    "k_need": {"en": "Crop need", "ar": "حاجة المحصول"},
    "k_need_sub": {"en": "ETc {e} − rain {r} mm", "ar": "ETc {e} − مطر {r} مم"},
    "k_applied": {"en": "Applied (net)", "ar": "المُضاف (صافٍ)"},
    "k_applied_sub": {"en": "{n} irrigations logged", "ar": "{n} ريات مسجّلة"},
    "k_match": {"en": "Match", "ar": "المطابقة"},
    "k_match_sub": {"en": "applied ÷ need", "ar": "المضاف ÷ الحاجة"},
    "k_pumped": {"en": "Water pumped", "ar": "الماء المضخوخ"},
    "k_pumped_sub": {"en": "at {e} % efficiency", "ar": "بكفاءة {e} %"},
    "k_wp_sub": {"en": "{k} kg of crop per m³", "ar": "{k} كغ محصول لكل م³"},
    "weeks": {"en": "Week by week", "ar": "أسبوعاً بأسبوع"},
    "chart_key": {"en": "Grey: the crop's need · blue: applied", "ar": "الرمادي: حاجة المحصول · الأزرق: المُضاف"},
    "c_week": {"en": "Week of", "ar": "أسبوع"},
    "c_etc": {"en": "ETc mm", "ar": "ETc مم"},
    "c_rain": {"en": "Rain mm", "ar": "مطر مم"},
    "c_need": {"en": "Need mm", "ar": "الحاجة مم"},
    "c_applied": {"en": "Applied mm", "ar": "المضاف مم"},
    "c_bal": {"en": "Balance mm", "ar": "الفرق مم"},
    "next": {"en": "Next 7 days", "ar": "الأيام السبعة القادمة"},
    "next_line": {"en": "Apply {g} mm ({v} m³) — the crop will use {e} mm, rain gives {r} mm.", "ar": "أضف {g} مم ({v} م³) — سيستهلك المحصول {e} مم، والمطر يعطي {r} مم."},
    "w_src": {
        "en": "Method: FAO-56. ET0 by Hargreaves from ERA5 temperatures; Kc {kc}; effective rain = 80 % of rain above 5 mm; irrigation efficiency {e} %.",
        "ar": "الطريقة: FAO-56. ET0 بطريقة Hargreaves من حرارة ERA5؛ معامل المحصول {kc}؛ المطر الفعّال = 80 % مما يزيد عن 5 مم؛ كفاءة الري {e} %.",
    },
    "kc_ndvi": {"en": "from the field's NDVI, day by day", "ar": "من NDVI الحقل يوماً بيوم"},
    "kc_fao": {"en": "{k} (FAO-56 table, no images)", "ar": "{k} (جدول FAO-56، بلا صور)"},
    "kc_manual": {"en": "{k} (set by hand)", "ar": "{k} (محدد يدوياً)"},
    # spray
    "s_title": {"en": "Spray and application record", "ar": "سجل الرش والمعاملات"},
    "s_sub": {"en": "{field} · {crop}", "ar": "{field} · {crop}"},
    "s_run": {"en": "Spray record · {field}", "ar": "سجل الرش · {field}"},
    "s_open": {"en": "Harvest allowed from {d}", "ar": "الحصاد مسموح ابتداءً من {d}"},
    "s_open_why": {"en": "The waiting period (pre-harvest interval) of the last spray ends then.", "ar": "تنتهي فترة الأمان قبل الحصاد لآخر رشة في هذا التاريخ."},
    "s_clear": {"en": "No waiting period open", "ar": "لا توجد فترة أمان مفتوحة"},
    "s_clear_why": {"en": "{n} applications this season; every pre-harvest interval has ended.", "ar": "{n} معاملة هذا الموسم؛ انتهت كل فترات الأمان."},
    "s_none": {"en": "No spray or fertiliser logged this season", "ar": "لم يُسجَّل رش أو تسميد هذا الموسم"},
    "s_none_why": {"en": "Log each application from the field page: product, rate and the waiting period on its label.", "ar": "سجّل كل معاملة من صفحة الحقل: المنتج والمعدل وفترة الأمان المكتوبة على ملصقه."},
    "c_date": {"en": "Date", "ar": "التاريخ"},
    "c_product": {"en": "Product · target", "ar": "المنتج · الهدف"},
    "c_rate": {"en": "Rate", "ar": "المعدل"},
    "c_area": {"en": "Area ha", "ar": "المساحة هكتار"},
    "c_wx": {"en": "Wind · temp", "ar": "الرياح · الحرارة"},
    "c_phi": {"en": "Harvest from", "ar": "الحصاد من"},
    "c_rei": {"en": "Re-entry", "ar": "العودة للحقل"},
    "c_by": {"en": "By", "ar": "المنفّذ"},
    "s_key": {
        "en": "Wind 3–15 km/h is right for spraying; ! marks a spray outside it. Weather recorded when the spray was logged on the day.",
        "ar": "الرياح 3–15 كم/س مناسبة للرش؛ علامة ! لرشة خارجها. الطقس يُسجَّل عند تسجيل الرشة في يومها.",
    },
    "fert": {"en": "fertiliser", "ar": "سماد"},
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s

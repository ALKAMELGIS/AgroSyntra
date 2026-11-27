"""Report wording in English and Arabic — short, plain sentences an owner reads in seconds."""

from __future__ import annotations

import re
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[2] / "assets"
FONT_DIR = ASSETS / "fonts"
LOGO = ASSETS / "brand" / "agrosyntra-mark.png"
LOGO_WHITE = ASSETS / "brand" / "agrosyntra-mark-white.png"
# the full logo (mark and name, as on the site) for PDF and Word reports
LOGO_FULL = ASSETS / "brand" / "agrosyntra-logo.png"

# palette (logo green + app accents)
BRAND = "#1B4329"
GREEN = "#12B76A"
GREEN_BG = "#ECFDF3"
AMBER = "#DC6803"
AMBER_BG = "#FFFAEB"
RED = "#D92D20"
RED_BG = "#FEF3F2"
GREY = "#98A2B3"
GREY_BG = "#F2F4F7"
INK = "#101828"
MUTED = "#667085"
LINE = "#E4E7EC"

T: dict[str, dict[str, str]] = {
    "title": {"en": "Season report", "ar": "تقرير الموسم"},
    "all_seasons": {"en": "All seasons", "ar": "كل المواسم"},
    "generated": {"en": "Generated {d}", "ar": "أُعدّ في {d}"},
    "at_a_glance": {"en": "The season at a glance", "ar": "الموسم في لمحة"},
    "production": {"en": "Production", "ar": "الإنتاج"},
    "avg_yield": {"en": "Average yield", "ar": "متوسط الإنتاج"},
    "input_saved": {"en": "Input saved", "ar": "المُدخلات الموفَّرة"},
    "vra_earned": {"en": "Earned by variable rate", "ar": "ربح المعدل المتغير"},
    "harvested_of": {"en": "{h} of {n} fields harvested · {a} ha", "ar": "حُصد {h} من {n} حقول · {a} هكتار"},
    "across_harvested": {"en": "across harvested fields", "ar": "على الحقول المحصودة"},
    "per_ha": {"en": "{v} per ha", "ar": "{v} للهكتار"},
    "vs_uniform": {"en": "vs a uniform rate", "ar": "مقارنة بالمعدل الموحّد"},
    "needs_trial": {"en": "needs strip trials and crop prices", "ar": "يحتاج شرائط تجربة وأسعار المحاصيل"},
    "no_rx": {"en": "no variable-rate prescriptions", "ar": "لا توجد وصفات معدل متغير"},
    "field_results": {"en": "Results by field", "ar": "النتائج حسب الحقل"},
    "next_season": {"en": "Next season: what to do", "ar": "الموسم القادم: ماذا نفعل"},
    "activity": {"en": "Work done", "ar": "العمل المنجز"},
    "ops_done": {"en": "{n} operations recorded", "ar": "{n} عملية مسجّلة"},
    "machine_hours": {"en": "{h} machine hours in fields · {a} ha covered", "ar": "{h} ساعة آليات في الحقول · {a} هكتار مغطّى"},
    "col_field": {"en": "Field", "ar": "الحقل"},
    "col_crop": {"en": "Crop", "ar": "المحصول"},
    "col_area": {"en": "Area, ha", "ar": "المساحة، هكتار"},
    "col_yield": {"en": "Yield, t/ha", "ar": "الإنتاج، طن/هكتار"},
    "col_result": {"en": "Result", "ar": "النتيجة"},
    "col_zone": {"en": "Zone", "ar": "المنطقة"},
    "col_rate": {"en": "Rate", "ar": "المعدل"},
    "col_margin": {"en": "Margin / ha", "ar": "الهامش / هكتار"},
    "col_vs_field": {"en": "vs field", "ar": "مقابل الحقل"},
    "col_next": {"en": "Next season", "ar": "الموسم القادم"},
    "col_trial": {"en": "Trial difference", "ar": "فرق التجربة"},
    "harvested_on": {"en": "Harvested {d}", "ar": "حُصد في {d}"},
    "yield_map": {"en": "Yield map", "ar": "خريطة الإنتاج"},
    "low": {"en": "low", "ar": "منخفض"},
    "high": {"en": "high", "ar": "مرتفع"},
    "total": {"en": "Total", "ar": "الإجمالي"},
    "prescription": {"en": "Prescription applied", "ar": "الوصفة المطبّقة"},
    "guessed": {"en": "(guessed from dates)", "ar": "(مستنتجة من التواريخ)"},
    "uniform": {"en": "Uniform rate — no prescription", "ar": "معدل موحّد — بلا وصفة"},
    "used_vs_flat": {"en": "{p}: {u} {q} used · {d}% vs uniform", "ar": "{p}: استُخدم {u} {q} · {d}% مقارنة بالموحّد"},
    "trial_result": {"en": "Strip trial: variable rate {s} t/ha vs control", "ar": "شرائط التجربة: المعدل المتغير {s} طن/هكتار مقابل القياسي"},
    "indicative": {"en": "(few data — indicative)", "ar": "(بيانات قليلة — استرشادي)"},
    "zones_title": {"en": "Zones", "ar": "المناطق"},
    "status_good": {"en": "Good", "ar": "جيد"},
    "status_watch": {"en": "Watch", "ar": "انتبه"},
    "status_nodata": {"en": "No data", "ar": "لا بيانات"},
    "msg_nodata": {"en": "No yield data this season.", "ar": "لا توجد بيانات إنتاج هذا الموسم."},
    "msg_vra_gain": {"en": "Variable rate earned {v} {cur}/ha.", "ar": "ربح المعدل المتغير {v} {cur}/هكتار."},
    "msg_vra_loss": {"en": "Variable rate cost {v} {cur}/ha — adjust the rates.", "ar": "كلّف المعدل المتغير {v} {cur}/هكتار — عدّل المعدلات."},
    "msg_vs_expected": {"en": "{mean} t/ha, {pct}% vs expected.", "ar": "{mean} طن/هكتار، {pct}% مقارنة بالمتوقع."},
    "msg_yield_only": {"en": "{mean} t/ha.", "ar": "{mean} طن/هكتار."},
    "act_increase": {"en": "{field}, zone {zone}: raise {product} {from} → {to} {unit}", "ar": "{field}، المنطقة {zone}: ارفع {product} من {from} إلى {to} {unit}"},
    "act_decrease": {"en": "{field}, zone {zone}: cut {product} {from} → {to} {unit}", "ar": "{field}، المنطقة {zone}: خفّض {product} من {from} إلى {to} {unit}"},
    "act_trial": {"en": "{field}: add trial strips to the prescription to measure what the variable rate earns", "ar": "{field}: أضف شرائط تجربة إلى الوصفة لقياس ربح المعدل المتغير"},
    "act_upload": {"en": "{field}: upload the yield data (or connect the combine) to get results", "ar": "{field}: ارفع بيانات المحصول (أو اربط الحصادة) للحصول على النتائج"},
    "act_none": {"en": "Keep the current plan — no change is backed by this season's data.", "ar": "استمر على الخطة الحالية — لا تغيير تدعمه بيانات هذا الموسم."},
    "adv_increase": {"en": "Raise to {r}", "ar": "ارفع إلى {r}"},
    "adv_decrease": {"en": "Cut to {r}", "ar": "خفّض إلى {r}"},
    "adv_keep": {"en": "Keep", "ar": "أبقِ"},
    "adv_test": {"en": "Test with strips", "ar": "اختبر بالشرائط"},
    "how_to_read": {"en": "How to read this report", "ar": "كيف تقرأ هذا التقرير"},
    "note_1": {
        "en": "Yields come from the yield monitor, cleaned of start/stop and edge errors and averaged on a 10 m grid.",
        "ar": "الإنتاج من حسّاس الحصادة، بعد تنظيف أخطاء التوقف والبدء والحواف وتجميعه على شبكة 10 م.",
    },
    "note_2": {
        "en": "The money earned by variable rate is measured only where control strips (standard rate) sit next to the variable rate inside the same zone.",
        "ar": "ربح المعدل المتغير يُقاس فقط حيث توجد شرائط قياسية (المعدل الثابت) بجانب المعدل المتغير داخل نفس المنطقة.",
    },
    "note_3": {
        "en": "Advice changes a rate by half a step at a time and never leaves the product's minimum–maximum rate.",
        "ar": "التوصية تغيّر المعدل بنصف خطوة في كل مرة ولا تتجاوز الحد الأدنى والأقصى للمنتج.",
    },
    "prices_used": {"en": "Crop prices used: {p}", "ar": "أسعار المحاصيل المستخدمة: {p}"},
    "no_prices": {"en": "No crop prices given — money figures need them.", "ar": "لم تُدخل أسعار المحاصيل — الأرقام المالية تحتاجها."},
    "page": {"en": "Page {n}", "ar": "صفحة {n}"},
    "footer": {"en": "AgroSyntra · precision agriculture", "ar": "AgroSyntra · الزراعة الدقيقة"},
    "summary_sheet": {"en": "Summary", "ar": "الملخص"},
    "fields_sheet": {"en": "Fields", "ar": "الحقول"},
    "zones_sheet": {"en": "Zones", "ar": "المناطق"},
    "actions_sheet": {"en": "Next season", "ar": "الموسم القادم"},
    "col_harvest": {"en": "Harvest date", "ar": "تاريخ الحصاد"},
    "col_expected": {"en": "Expected, t/ha", "ar": "المتوقع، طن/هكتار"},
    "col_vs_expected": {"en": "vs expected, %", "ar": "مقابل المتوقع، %"},
    "col_input_vs_uniform": {"en": "Input vs uniform, %", "ar": "المُدخل مقابل الموحّد، %"},
    "col_production": {"en": "Production, t", "ar": "الإنتاج، طن"},
    "col_rx": {"en": "Prescription", "ar": "الوصفة"},
    "col_vra": {"en": "Earned by VRA / ha", "ar": "ربح المعدل المتغير / هكتار"},
    "col_status": {"en": "Status", "ar": "الحالة"},
    "col_message": {"en": "Comment", "ar": "تعليق"},
    "col_action": {"en": "Action", "ar": "الإجراء"},
    "col_reason": {"en": "Why", "ar": "السبب"},
    "col_item": {"en": "Item", "ar": "البند"},
    "col_value": {"en": "Value", "ar": "القيمة"},
    "page_of": {"en": "Page {n} of {m}", "ar": "صفحة {n} من {m}"},
    "act_trial_many": {"en": "{fields}: add trial strips to the prescription to measure what the variable rate earns", "ar": "{fields}: أضف شرائط تجربة إلى الوصفة لقياس ربح المعدل المتغير"},
    "act_upload_many": {"en": "{fields}: upload the yield data (or connect the combine) to get results", "ar": "{fields}: ارفع بيانات الحصاد (أو اربط الحصادة) للحصول على النتائج"},
    "of_flat": {"en": "{p}: {s} {u} of {f} {u}", "ar": "{p}: {s} من {f} {u}"},
    "same_as_uniform": {"en": "{p}: same total as a uniform rate", "ar": "{p}: نفس كمية المعدل الموحّد"},
    "ops_tile": {"en": "Operations recorded", "ar": "العمليات المسجّلة"},
    "hours_tile": {"en": "Machine hours in fields", "ar": "ساعات الآليات في الحقول"},
    "covered_tile": {"en": "Area worked by machines", "ar": "المساحة التي عملت عليها الآليات"},
    "from_tracks": {"en": "from machine tracks", "ar": "من مسارات الآليات"},
    "none_recorded": {"en": "none recorded", "ar": "لا شيء مسجّل"},
    "map_unit": {"en": "t/ha", "ar": "طن/هكتار"},
    "notes_title": {"en": "Notes", "ar": "ملاحظات"},
    "advice_title": {"en": "Why this advice", "ar": "سبب التوصية"},
    "contents_fields": {"en": "Field pages follow — one page per harvested field.", "ar": "تليها صفحة لكل حقل محصود."},
}

OPS = {
    "tillage": ("Tillage", "حراثة"),
    "planting": ("Planting", "زراعة"),
    "fertilizing": ("Fertilizing", "تسميد"),
    "spraying": ("Spraying", "رش"),
    "irrigation": ("Irrigation", "ري"),
    "harvest": ("Harvest", "حصاد"),
    "scouting": ("Scouting", "استكشاف"),
    "other": ("Other", "أخرى"),
}
CURRENCY_AR = {
    "AED": "درهم",
    "SAR": "ريال",
    "QAR": "ريال قطري",
    "OMR": "ريال عماني",
    "KWD": "دينار كويتي",
    "BHD": "دينار بحريني",
    "JOD": "دينار أردني",
    "EGP": "جنيه",
    "MAD": "درهم مغربي",
    "USD": "دولار",
    "EUR": "يورو",
}
MONTHS = {
    "en": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    "ar": ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
}

CROPS_AR = {
    "wheat": "قمح",
    "wheat, winter": "قمح شتوي",
    "wheat, spring": "قمح ربيعي",
    "barley": "شعير",
    "maize": "ذرة",
    "corn": "ذرة",
    "alfalfa": "برسيم حجازي",
    "rhodes grass": "حشيشة رودس",
    "date palm": "نخيل التمر",
    "sorghum": "ذرة رفيعة",
    "potato": "بطاطس",
    "tomato": "طماطم",
    "cotton": "قطن",
    "soybean": "فول الصويا",
    "sunflower": "عباد الشمس",
    "rice": "أرز",
    "onion": "بصل",
}
REASONS_AR = {
    "Not enough trial data in this zone to measure the response": "بيانات التجربة في هذه المنطقة غير كافية لقياس الاستجابة",
    "Same rate as the control strips — vary it next season to measure the response": "نفس معدل الشرائط القياسية — غيّره الموسم القادم لقياس الاستجابة",
    "Each extra unit paid back well — try a little more": "كل وحدة إضافية أعادت عائداً جيداً — جرّب زيادة طفيفة",
    "The extra input paid for itself — keep this rate": "غطّى المُدخل الإضافي تكلفته — أبقِ هذا المعدل",
    "The extra input did not pay back — go back towards the standard rate": "لم يغطِّ المُدخل الإضافي تكلفته — عُد نحو المعدل القياسي",
    "Cutting the rate cost no measurable yield — try cutting a little more": "خفض المعدل لم يُفقد إنتاجاً ملحوظاً — جرّب خفضاً إضافياً طفيفاً",
    "The saving was worth more than the yield lost — keep this rate": "التوفير فاق قيمة الإنتاج المفقود — أبقِ هذا المعدل",
    "The yield lost cost more than the input saved — go back towards the standard rate": "الإنتاج المفقود كلّف أكثر من التوفير — عُد نحو المعدل القياسي",
}
UNITS_AR = {
    "kg/ha": "كغ/هكتار",
    "l/ha": "لتر/هكتار",
    "seeds/ha": "بذرة/هكتار",
    "t/ha": "طن/هكتار",
    "kg": "كغ",
    "l": "لتر",
    "seeds": "بذرة",
    "t": "طن",
    "mm": "مم",
    "m3": "م³",
    "plants/ha": "نبتة/هكتار",
    "plants": "نبتة",
}


_NUM = re.compile(r"[+\-]?\d[\d,.]*%?")
_ARABIC = re.compile("[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]")
_LATIN = re.compile("[A-Za-z]")


def isolate_numbers(text: str) -> str:
    """Wrap numbers in Arabic text in LTR isolates so "+0.16" / "-16%" keep their sign in front and lists of dates keep their order.
    A number that follows a Latin word ("Pivot 1", "Urea 46% N") is left alone: it already reads with that word."""

    def rep(m):
        before = next((c for c in reversed(text[: m.start()]) if _ARABIC.match(c) or _LATIN.match(c)), "")
        return m.group(0) if before and _LATIN.match(before) else f"\u2066{m.group(0)}\u2069"

    return _NUM.sub(rep, text)


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def cur(code: str, lang: str) -> str:
    return CURRENCY_AR.get(code or "", code or "") if lang == "ar" else (code or "")


def money(v, code: str, lang: str, sign: bool = False) -> str:
    return "—" if v is None else f"{n(v, 0, sign=sign)} {cur(code, lang)}".strip()


def date(iso: str | None, lang: str) -> str:
    if not iso:
        return ""
    y, m, d = (int(x) for x in iso[:10].split("-"))
    return f"{d} {MONTHS['ar' if lang == 'ar' else 'en'][m - 1]} {y}"


def op(kind: str, lang: str) -> str:
    e, a = OPS.get(kind, (kind.title(), kind))
    return a if lang == "ar" else e


def crop(name: str, lang: str) -> str:
    return CROPS_AR.get((name or "").lower(), name) if lang == "ar" else name


def unit(u: str, lang: str) -> str:
    return UNITS_AR.get(u, u) if lang == "ar" else u


def reason(r: str, lang: str) -> str:
    return REASONS_AR.get(r, r) if lang == "ar" else r


def n(v, d: int = 1, sign: bool = False) -> str:
    if v is None:
        return "—"
    if d < 0:  # n(4321, -1) -> "4,320": rounded to tens, hundreds…
        v, d = round(v, d), 0
    if abs(v) < 0.5 * 10**-d:
        v = 0
    s = f"{v:,.{d}f}"
    return f"+{s}" if sign and v > 0 else s


def message(row: dict, lang: str) -> str:
    key, kw = row["message"]
    if key == "nodata":
        return t("msg_nodata", lang)
    if key in ("vra_gain", "vra_loss"):
        return t(f"msg_{key}", lang, v=n(abs(kw["v"]) if key == "vra_loss" else kw["v"], 0, sign=key == "vra_gain"), cur=cur(kw["cur"], lang))
    if key == "vs_expected":
        return t("msg_vs_expected", lang, mean=n(kw["mean"], 2), pct=n(kw["pct"], 0, sign=True))
    return t("msg_yield_only", lang, mean=n(kw["mean"], 2))


def action_text(a: dict, lang: str) -> str:
    if a["action"] in ("increase", "decrease"):
        return t(f"act_{a['action']}", lang, field=a["field"], zone=a["zone"], product=a["product"], **{"from": n(a["from"], 0), "to": n(a["to"], 0)}, unit=unit(a["unit"], lang))
    return t(f"act_{a['action']}", lang, field=a["field"])


def advice_text(adv: dict, u: str, lang: str) -> str:
    if adv["action"] in ("increase", "decrease"):
        return t(f"adv_{adv['action']}", lang, r=f"{n(adv['suggested_rate'], 0)} {unit(u, lang)}")
    return t(f"adv_{adv['action']}", lang)

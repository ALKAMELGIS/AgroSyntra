"""The weather elements a report can show: what each is, its unit, how its chart is drawn and how a long period is
summarised (a week or a month per point)."""

from __future__ import annotations

# kind: "band" (max/min area and a mean line), "line", "bars", "cum" (running total line)
# agg: how days fold into a week or month for the chart and the monthly table: mean, sum, max, min
# keys: the daily values the element draws (see data.DAY_KEYS)
ELEMENTS: dict[str, dict] = {
    "temperature": {
        "en": "Air temperature",
        "ar": "درجة حرارة الهواء",
        "unit": "°C",
        "unit_ar": "°م",
        "kind": "band",
        "keys": ["tmax", "tmin", "tmean"],
        "agg": "mean",
        "color": "#D92D20",
        "default": True,
        "what_en": "Daily highest, lowest and mean at 2 m",
        "what_ar": "العظمى والصغرى والمتوسط اليومي على ارتفاع 2 م",
    },
    "precipitation": {
        "en": "Rainfall",
        "ar": "الأمطار",
        "unit": "mm",
        "unit_ar": "مم",
        "kind": "bars",
        "keys": ["rain"],
        "agg": "sum",
        "color": "#1570EF",
        "default": True,
        "what_en": "Total per day (per week or month on long periods)",
        "what_ar": "المجموع اليومي (أسبوعي أو شهري في الفترات الطويلة)",
    },
    "humidity": {
        "en": "Relative humidity",
        "ar": "الرطوبة النسبية",
        "unit": "%",
        "unit_ar": "%",
        "kind": "band",
        "keys": ["rh_max", "rh_min", "rh_mean"],
        "agg": "mean",
        "color": "#0E9384",
        "default": True,
        "what_en": "Daily highest, lowest and mean",
        "what_ar": "العظمى والصغرى والمتوسط اليومي",
    },
    "wind": {
        "en": "Wind",
        "ar": "الرياح",
        "unit": "km/h",
        "unit_ar": "كم/س",
        "kind": "line",
        "keys": ["wind_max", "gust_max"],
        "agg": "max",
        "color": "#475467",
        "default": True,
        "what_en": "Strongest hourly wind and strongest gust of the day at 10 m",
        "what_ar": "أقوى رياح وأقوى هبّة في اليوم على ارتفاع 10 م",
    },
    "et0": {
        "en": "Reference evapotranspiration (ET₀)",
        "ar": "التبخر-نتح المرجعي (ET₀)",
        "unit": "mm",
        "unit_ar": "مم",
        "kind": "bars",
        "keys": ["et0"],
        "agg": "sum",
        "color": "#DC6803",
        "default": True,
        "what_en": "Water a reference grass loses per day (FAO-56 Penman-Monteith)",
        "what_ar": "الماء الذي يفقده العشب المرجعي يومياً (FAO-56 بنمان-مونتيث)",
    },
    "gdd": {
        "en": "Growing degree days (cumulative)",
        "ar": "الوحدات الحرارية التراكمية",
        "unit": "°C·d",
        "unit_ar": "°م·يوم",
        "kind": "cum",
        "keys": ["gdd"],
        "agg": "sum",
        "color": "#12B76A",
        "default": True,
        "what_en": "Heat the crop has received above its base temperature",
        "what_ar": "الحرارة التي استقبلها المحصول فوق درجة أساسه",
    },
    "water_balance": {
        "en": "Water balance (cumulative)",
        "ar": "الميزان المائي التراكمي",
        "unit": "mm",
        "unit_ar": "مم",
        "kind": "cum",
        "keys": ["balance"],
        "agg": "sum",
        "color": "#1570EF",
        "default": True,
        "what_en": "Effective rain minus crop water use; below zero is water irrigation must supply",
        "what_ar": "المطر الفعّال ناقص استهلاك المحصول؛ ما تحت الصفر ماء يجب أن يوفره الري",
    },
    "radiation": {
        "en": "Solar radiation",
        "ar": "الإشعاع الشمسي",
        "unit": "MJ/m²",
        "unit_ar": "ميغاجول/م²",
        "kind": "line",
        "keys": ["radiation"],
        "agg": "mean",
        "color": "#F79009",
        "default": False,
        "what_en": "Total shortwave radiation per day",
        "what_ar": "مجموع الإشعاع قصير الموجة في اليوم",
    },
    "sunshine": {
        "en": "Sunshine duration",
        "ar": "ساعات سطوع الشمس",
        "unit": "h",
        "unit_ar": "ساعة",
        "kind": "bars",
        "keys": ["sunshine"],
        "agg": "mean",
        "color": "#FDB022",
        "default": False,
        "what_en": "Hours of bright sunshine per day",
        "what_ar": "ساعات الشمس الساطعة في اليوم",
    },
    "dew_point": {
        "en": "Dew point",
        "ar": "نقطة الندى",
        "unit": "°C",
        "unit_ar": "°م",
        "kind": "line",
        "keys": ["dew_mean"],
        "agg": "mean",
        "color": "#2E90FA",
        "default": False,
        "what_en": "Daily mean; close to the air temperature means dew on leaves",
        "what_ar": "المتوسط اليومي؛ اقترابها من حرارة الهواء يعني ندى على الأوراق",
    },
    "vpd": {
        "en": "Vapour pressure deficit",
        "ar": "عجز ضغط البخار",
        "unit": "kPa",
        "unit_ar": "كيلوباسكال",
        "kind": "line",
        "keys": ["vpd_max"],
        "agg": "max",
        "color": "#B54708",
        "default": False,
        "what_en": "Daily highest; above about 2.5 kPa most crops close their stomata",
        "what_ar": "أعلى قيمة يومية؛ فوق 2.5 كيلوباسكال تقريباً تغلق معظم المحاصيل ثغورها",
    },
    "leaf_wetness": {
        "en": "Wet-leaf hours",
        "ar": "ساعات ابتلال الأوراق",
        "unit": "h",
        "unit_ar": "ساعة",
        "kind": "bars",
        "keys": ["wet_hours"],
        "agg": "sum",
        "color": "#0E9384",
        "default": False,
        "what_en": "Hours with humidity at 90% or more, an estimate of dew on leaves",
        "what_ar": "ساعات الرطوبة 90% فأكثر، تقدير لوجود الندى على الأوراق",
    },
    "soil_temperature": {
        "en": "Soil temperature",
        "ar": "حرارة التربة",
        "unit": "°C",
        "unit_ar": "°م",
        "kind": "line",
        "keys": ["soil_t"],
        "agg": "mean",
        "color": "#93370D",
        "default": False,
        "what_en": "Daily mean near the surface (model)",
        "what_ar": "المتوسط اليومي قرب السطح (نموذج)",
    },
    "soil_moisture": {
        "en": "Soil moisture",
        "ar": "رطوبة التربة",
        "unit": "m³/m³",
        "unit_ar": "م³/م³",
        "kind": "line",
        "keys": ["soil_m"],
        "agg": "mean",
        "color": "#6172F3",
        "default": False,
        "what_en": "Daily mean near the surface (model, not a field sensor)",
        "what_ar": "المتوسط اليومي قرب السطح (نموذج، وليس حساساً في الحقل)",
    },
}

# names of the band and multi-line series
SERIES_NAMES = {
    "tmax": ("Highest", "العظمى"),
    "tmin": ("Lowest", "الصغرى"),
    "tmean": ("Mean", "المتوسط"),
    "rh_max": ("Highest", "العظمى"),
    "rh_min": ("Lowest", "الصغرى"),
    "rh_mean": ("Mean", "المتوسط"),
    "wind_max": ("Wind", "الرياح"),
    "gust_max": ("Gusts", "الهبّات"),
}

MAX_DAYS = 5 * 366  # five years per report


def public() -> list[dict]:
    """The catalogue for the app's picker."""
    return [{"key": k, "en": e["en"], "ar": e["ar"], "unit": e["unit"], "unit_ar": e["unit_ar"], "what_en": e["what_en"], "what_ar": e["what_ar"], "default": e["default"]} for k, e in ELEMENTS.items()]


def pick(keys: list[str] | None) -> list[str]:
    """The asked elements in catalogue order; the defaults when none are asked."""
    if not keys:
        return [k for k, e in ELEMENTS.items() if e["default"]]
    want = {k.strip() for k in keys}
    return [k for k in ELEMENTS if k in want]

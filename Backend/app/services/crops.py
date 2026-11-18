"""Crop facts per region (``app/data/crops.json``) and the short, practical answers built from them.

A farmer asks "when do I sow wheat in Sudan?", "how much does tomato yield?", "how much water does alfalfa need?":
the answer is a few lines with the numbers that matter, in the farmer's language, never an article.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "crops.json"
MONTHS = {
    "en": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    "ar": ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
}
REGION_NAME = {
    "en": {"gulf": "Gulf", "sudan": "Sudan", "egypt": "Egypt", "north_africa": "North Africa", "global": ""},
    "ar": {"gulf": "الخليج", "sudan": "السودان", "egypt": "مصر", "north_africa": "شمال أفريقيا", "global": ""},
}
REGION_WORDS = {
    "sudan": ("sudan", "سودان", "الجزيرة", "القضارف", "كردفان", "دارفور"),
    "egypt": ("egypt", "مصر", "الدلتا", "الصعيد"),
    "gulf": ("uae", "emirates", "gulf", "saudi", "oman", "qatar", "kuwait", "bahrain", "الإمارات", "الامارات", "الخليج", "السعودية", "عمان", "قطر", "الكويت", "البحرين", "العين", "أبوظبي", "ابوظبي", "دبي"),
    "north_africa": ("morocco", "algeria", "tunisia", "libya", "maghreb", "المغرب", "الجزائر", "تونس", "ليبيا"),
}
YIELD_KIND = {
    "en": {"irrigated": "irrigated", "rainfed": "rainfed", "greenhouse": "greenhouse", "kg_per_palm": "per palm"},
    "ar": {"irrigated": "مروي", "rainfed": "مطري", "greenhouse": "بيوت محمية", "kg_per_palm": "للنخلة"},
}
UNIT_AR = {
    "t/ha": "طن/هكتار",
    "t/ha seed cotton": "طن قطن زهر/هكتار",
    "t/ha pods": "طن قرون/هكتار",
    "t/ha/year dry matter": "طن مادة جافة/هكتار/سنة",
    "t/ha green fodder": "طن علف أخضر/هكتار",
    "t/ha fresh (4-6 cuts)": "طن أخضر/هكتار (4–6 حشّات)",
    "t/ha paddy": "طن أرز شعير/هكتار",
    "t/ha cane": "طن قصب/هكتار",
}


@lru_cache(maxsize=1)
def table() -> dict:
    return json.loads(PATH.read_text(encoding="utf-8"))


def _norm(s: str) -> str:
    s = re.sub("[إأآ]", "ا", s.lower())
    return s.replace("ة", "ه").replace("ى", "ي")


def _words(s: str) -> str:
    """Normalized text with the Arabic article dropped from every word ("القمح" -> "قمح", "البرسيم الحجازي" -> "برسيم حجازي")."""
    out = []
    for w in re.findall(r"[\w\u0600-\u06FF]+", _norm(s)):
        for pre in ("وال", "بال", "لل", "ال", "فال"):
            if w.startswith(pre) and len(w) - len(pre) >= 2:
                w = w[len(pre) :]
                break
        out.append(w)
    return " " + " ".join(out) + " "


def find(text: str) -> str | None:
    """The crop a question names (longest alias wins: "ذرة شامية" over "ذرة", "برسيم حجازي" over "برسيم")."""
    t = _words(text)
    best, size = None, 0
    for key, c in table()["crops"].items():
        for a in c["aliases"]:
            na = _words(a).strip()
            if na and f" {na} " in t and len(na) > size:
                best, size = key, len(na)
    return best


def region_in(text: str) -> str | None:
    t = _norm(text)
    for r, words in REGION_WORDS.items():
        if any(_norm(w) in t for w in words):
            return r
    return None


def _span(m: list[int], lang: str) -> str:
    names = MONTHS[lang]
    a, b = names[m[0] - 1], names[m[1] - 1]
    if m == [1, 12]:
        return "طوال السنة" if lang == "ar" else "all year"
    return a if a == b else f"{a}–{b}"


def _num(x: float) -> str:
    return f"{x:g}"


def _yield(r: dict, crop: dict, lang: str) -> str:
    unit = r.get("unit") or "t/ha"
    parts = []
    for kind, (lo, hi) in r.get("yield", {}).items():
        u = ("kg" if lang == "en" else "كغ") if kind == "kg_per_palm" else (UNIT_AR.get(unit, unit) if lang == "ar" else unit)
        parts.append(f"{_num(lo)}–{_num(hi)} {u} ({YIELD_KIND[lang].get(kind, kind)})")
    return "، ".join(parts) if lang == "ar" else ", ".join(parts)


PEST_AR = {
    "dis-black-scorch": "اللفحة السوداء",
    "dis-downy-mildew": "البياض الزغبي",
    "dis-early-blight": "اللفحة المبكرة",
    "dis-late-blight": "اللفحة المتأخرة",
    "dis-powdery-mildew": "البياض الدقيقي",
    "dis-tylcv": "فيروس تجعد واصفرار الأوراق",
    "dis-wheat-rusts": "الأصداء",
    "pest-date-mite": "عنكبوت الغبار",
    "pest-dubas-bug": "الدوباس",
    "pest-fall-armyworm": "دودة الحشد الخريفية",
    "pest-nematodes": "نيماتودا تعقد الجذور",
    "pest-orobanche": "الهالوك",
    "pest-red-palm-weevil": "سوسة النخيل الحمراء",
    "pest-spider-mites": "العنكبوت الأحمر",
    "pest-striga": "البودا (سترايجا)",
    "pest-thrips": "التربس",
    "pest-tuta": "توتا أبسلوتا",
    "pest-whitefly-cotton": "الذبابة البيضاء",
}

PEST_NAMES = {  # words that name the pest itself (not "pest" or "disease" in general)
    "pest-red-palm-weevil": ("red palm weevil", "palm weevil", "rhynchophorus", "سوسة", "سوسه"),
    "pest-dubas-bug": ("dubas", "دوباس"),
    "pest-date-mite": ("date mite", "عنكبوت غبار", "بو فروة", "ابو فروة", "حلم نخيل"),
    "dis-black-scorch": ("black scorch", "لفحة سوداء", "مجنونة"),
    "dis-bayoud": ("bayoud", "بيوض"),
    "dis-wheat-rusts": ("rust", "صدأ", "صدا"),
    "pest-fall-armyworm": ("armyworm", "دودة حشد", "حشد"),
    "pest-desert-locust": ("locust", "جراد"),
    "pest-tuta": ("tuta", "leafminer", "leaf miner", "توتا", "حافرة"),
    "dis-tylcv": ("tylcv", "leaf curl", "curl virus", "تجعد", "تجعيد"),
    "dis-late-blight": ("late blight", "phytophthora", "لفحة متأخرة", "ندوة متأخرة"),
    "dis-early-blight": ("early blight", "alternaria", "لفحة مبكرة", "ندوة مبكرة"),
    "dis-powdery-mildew": ("powdery mildew", "بياض دقيقي"),
    "dis-downy-mildew": ("downy mildew", "بياض زغبي"),
    "pest-nematodes": ("nematode", "nematodes", "نيماتودا", "نيماتود", "تعقد جذور"),
    "pest-striga": ("striga", "witchweed", "بودا", "عدار"),
    "pest-spider-mites": ("spider mite", "spider mites", "عنكبوت احمر", "حلم"),
    "pest-thrips": ("thrips", "تربس", "تريبس"),
    "pest-whitefly-cotton": ("whitefly", "ذبابة بيضاء", "ذباب ابيض"),
    "pest-orobanche": ("broomrape", "orobanche", "هالوك", "جعفيل"),
}


def find_pest(text: str) -> str | None:
    """The pest or disease a question names by name (longest name wins)."""
    t = _words(text)
    best, size = None, 0
    for key, names in PEST_NAMES.items():
        for n in names:
            nn = _words(n).strip()
            if f" {nn}" in t and len(nn) > size:  # prefix match on words: "nematodes" finds "nematode"
                best, size = key, len(nn)
    return best


INTENTS = {
    "sow": ("sow", "plant", "when", "calendar", "متى", "موعد", "زرع", "ازرع", "أزرع", "نزرع", "زراعة", "اغرس", "شتل"),
    "harvest": ("harvest", "pick", "حصاد", "احصد", "جني", "قطف"),
    "yield": ("yield", "production", "productivity", "how much", "tons", "إنتاج", "انتاج", "إنتاجية", "انتاجية", "محصول الهكتار", "كم طن", "طن"),
    "water": ("water", "irrigat", "ري", "سقي", "مياه", "ماء", "يحتاج من الماء"),
    "salt": ("salt", "salinity", "ec", "ملوحة", "مالح", "ملح"),
    "temp": ("temperature", "heat", "cold", "حرارة", "برد", "درجة"),
    "pests": ("pest", "disease", "insect", "آفة", "افة", "آفات", "افات", "أمراض", "امراض", "مرض", "حشرات", "حشرة"),
    "plan": ("plan", "program", "schedule", "خطة", "برنامج", "جدول"),
}


def intents(text: str) -> set[str]:
    t = _norm(text)
    return {k for k, words in INTENTS.items() if any(_norm(w) in t for w in words)}


def answer(crop_key: str, region: str | None, lang: str, wants: set[str]) -> str:
    """A short answer: the crop, the region, then only the lines asked for (or the key facts when nothing specific was asked)."""
    from app.services import knowledge

    ar = lang == "ar"
    c = table()["crops"][crop_key]
    regions = c["regions"]
    reg = region if region in regions else next(iter(regions))
    r = regions[reg]
    name = c["ar"] if ar else crop_key.capitalize()
    head = f"**{name} · {REGION_NAME[lang][reg]}**" if REGION_NAME[lang][reg] else f"**{name}**"
    if region and region not in regions:
        head += f" ({'لا بيانات لـ' if ar else 'no data for'} {REGION_NAME[lang].get(region, region)})"
    sow_word = r.get("sow_label_ar" if ar else "sow_label_en") or ("الزراعة" if ar else "Sow")
    lines = [head]
    show = wants & {"sow", "harvest", "yield", "water", "salt", "temp", "pests", "plan"} or {"sow", "yield", "water", "salt"}
    if "plan" in show:
        return plan(crop_key, reg, lang)
    if show & {"sow", "harvest"}:
        lines.append(f"{sow_word}: {_span(r['sow'], lang)} · {'الحصاد' if ar else 'Harvest'}: {_span(r['harvest'], lang)}")
        note = r.get("note_ar" if ar else "note_en")
        if note:
            lines.append(note)
    if "yield" in show:
        lines.append(f"{'الإنتاجية المعتادة' if ar else 'Typical yield'}: {_yield(r, c, lang)}")
        nat = r.get("national")
        if nat:
            names = table().get("country_ar", {})
            vals = ("، " if ar else ", ").join(f"{names.get(k, k) if ar else k} {_num(v)}" for k, v in nat.items())
            lines.append(f"المتوسط الوطني 2022–24 (FAOSTAT، طن/هكتار): {vals}" if ar else f"National average 2022–24 (FAOSTAT, t/ha): {vals}")
    if "water" in show:
        lo, hi = c["water_mm"]
        lines.append(
            f"الماء: {lo}–{hi} مم للموسم ({lo * 10:,}–{hi * 10:,} م³/هكتار)، معامل المحصول Kc في الذروة {c['kc'][1]}"
            if ar
            else f"Water: {lo}-{hi} mm per season ({lo * 10:,}-{hi * 10:,} m³/ha), peak crop coefficient Kc {c['kc'][1]}"
        )
    if "salt" in show:
        th, loss = c["salt"]
        lines.append(f"الملوحة: يبدأ النقص فوق {th:g} dS/m في التربة، ثم {loss:g}% لكل 1 dS/m" if ar else f"Salinity: yield falls above soil ECe {th:g} dS/m, {loss:g}% per extra dS/m")
    if "temp" in show:
        lo, hi = c["temp"]
        lines.append(f"{'الحرارة المثلى' if ar else 'Best temperature'}: {lo}–{hi} °{'م' if ar else 'C'}")
    if "pests" in show:
        names = [(PEST_AR.get(p) or " ".join(n.get("ar", "").split()[:2])) if ar else n["title"].split(" (")[0] for p in c.get("pests", []) if (n := knowledge.get(p))]
        lines.append(
            f"{'أهم الآفات والأمراض' if ar else 'Main pests and diseases'}: " + ("، ".join(names) if ar else ", ".join(names))
            if names
            else ("لا توجد آفة رئيسية مسجلة لهذا المحصول في المكتبة" if ar else "No main pest listed for this crop")
        )
    return "\n".join(lines)


def plan(crop_key: str, region: str, lang: str) -> str:
    """A season plan in five dated lines."""
    ar = lang == "ar"
    c = table()["crops"][crop_key]
    r = c["regions"][region]
    m = MONTHS[lang]
    s0 = r["sow"][0]
    before = m[(s0 - 2) % 12]
    lo, hi = c["water_mm"]
    name = c["ar"] if ar else crop_key.capitalize()
    reg = REGION_NAME[lang][region]
    if ar:
        return "\n".join(
            [
                f"**خطة {name} · {reg}**",
                f"1. {before}: تحليل التربة والماء (EC وpH وNPK)، وتجهيز الأرض والري.",
                f"2. الزراعة: {_span(r['sow'], lang)}." + (f" {r['note_ar']}." if r.get("note_ar") else ""),
                f"3. الري: {lo}–{hi} مم للموسم، أقل في البداية وأعلى في الذروة (Kc {c['kc'][0]} ثم {c['kc'][1]}).",
                "4. التسميد: نيتروجين على 2–3 دفعات، وفوسفور وبوتاسيوم حسب التحليل.",
                f"5. المتابعة: صورة القمر كل 5 أيام، وزيارة الحقل أسبوعياً · الحصاد: {_span(r['harvest'], lang)}.",
            ]
        )
    return "\n".join(
        [
            f"**{name} plan · {reg}**",
            f"1. {before}: soil and water test (EC, pH, NPK), prepare land and irrigation.",
            f"2. Sow: {_span(r['sow'], lang)}." + (f" {r['note_en']}." if r.get("note_en") else ""),
            f"3. Water: {lo}-{hi} mm for the season, less early, most at peak (Kc {c['kc'][0]} then {c['kc'][1]}).",
            "4. Fertilizer: nitrogen in 2-3 splits; P and K from the soil test.",
            f"5. Watch: satellite image every 5 days, field visit weekly · Harvest: {_span(r['harvest'], lang)}.",
        ]
    )

"""Crop development stages by growing degree-days from sowing (°C·d), from published extension tables — the same
tables as the field page (Frontend/src/features/fields/cropStages.ts). Each crop counts with its own base temperature."""

from __future__ import annotations


def _f2c(dd: float) -> int:  # °F·d → °C·d (same base, converted)
    return round(dd * 5 / 9)


TABLE: dict[str, dict] = {
    # Ohio State AGF-0101, base 50 °F = 10 °C
    "maize": {
        "base": 10.0,
        "source": "Ohio State University Extension, AGF-0101",
        "stages": [
            ("ve", "Emergence", "الإنبات", _f2c(100)),
            ("v6", "Six leaves (V6)", "ست ورقات (V6)", _f2c(592)),
            ("r1", "Tasselling · silking", "التزهير · ظهور الحريرة", _f2c(1420)),
            ("r5", "Dent (R5)", "مرحلة التسنين (R5)", _f2c(2324)),
            ("r6", "Black layer · maturity", "الطبقة السوداء · النضج", _f2c(2650)),
        ],
    },
    # USDA FAS Crop Explorer wheat stage model, base 0 °C
    "wheat": {
        "base": 0.0,
        "source": "USDA FAS Crop Explorer, wheat growth stage model",
        "stages": [
            ("em", "Emergence", "الإنبات", 400),
            ("jo", "Tillering · jointing", "التفريع · الاستطالة", 685),
            ("bo", "Booting", "الانتفاخ", 875),
            ("an", "Flowering", "التزهير", 1075),
            ("wr", "Waxy ripe", "النضج الشمعي", 1575),
            ("ma", "Maturity", "النضج التام", 1825),
        ],
    },
    # Oklahoma State PSS-2134, DD60 (base 60 °F = 15.6 °C), mid-points of the ranges
    "cotton": {
        "base": 15.6,
        "source": "Oklahoma State University Extension, heat units in cotton",
        "stages": [
            ("em", "Emergence", "الإنبات", _f2c(55)),
            ("sq", "First square", "أول برعم زهري", _f2c(505)),
            ("fl", "First flower", "أول زهرة", _f2c(812)),
            ("ob", "First open boll", "أول لوزة متفتحة", _f2c(1712)),
            ("hv", "Ready to harvest", "جاهز للحصاد", _f2c(2400)),
        ],
    },
}


def for_crop(name: str | None) -> dict | None:
    n = (name or "").lower()
    if "corn" in n or "maize" in n or "ذرة" in n:
        return TABLE["maize"]
    if "wheat" in n or "قمح" in n:
        return TABLE["wheat"]
    if "cotton" in n or "قطن" in n:
        return TABLE["cotton"]
    return None


def where(table: dict, gdd: float) -> tuple[tuple | None, tuple | None]:
    """(the last stage reached, the next one) for an accumulated GDD."""
    done = [s for s in table["stages"] if gdd >= s[3]]
    ahead = [s for s in table["stages"] if gdd < s[3]]
    return (done[-1] if done else None, ahead[0] if ahead else None)

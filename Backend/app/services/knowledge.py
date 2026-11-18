"""The Advisor's agronomic knowledge base: crop calendars, pests and diseases, practices — searchable in English and Arabic.

Entries live in ``app/data/agronomy_kb.json`` (general reference with a source per entry; local extension advice and the
product label take precedence). Search is a small keyword ranking (title, Arabic names, crops, tags, text) — no external
service, so it works offline and gives the same answer every time.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

KB_PATH = Path(__file__).resolve().parent.parent / "data" / "agronomy_kb.json"
REGIONS = ("gulf", "sudan", "egypt", "north_africa", "global")

# Arabic → English words people use for crops and problems, so an Arabic question finds English entries too
_AR = {
    "نخيل": "date palm",
    "نخلة": "date palm",
    "تمر": "date palm",
    "برسيم": "alfalfa berseem",
    "قمح": "wheat",
    "شعير": "barley",
    "ذرة": "sorghum maize",
    "دخن": "millet",
    "قطن": "cotton",
    "سمسم": "sesame",
    "طماطم": "tomato",
    "بندورة": "tomato",
    "خيار": "cucumber",
    "بطاطس": "potato",
    "بطاطا": "potato",
    "بصل": "onion",
    "حمضيات": "citrus",
    "ليمون": "citrus",
    "برتقال": "citrus",
    "زيتون": "olive",
    "فول": "faba bean groundnut",
    "أرز": "rice",
    "رز": "rice",
    "قصب": "sugarcane",
    "مانجو": "mango",
    "سوسة": "weevil",
    "دوباس": "dubas",
    "جراد": "locust",
    "صدأ": "rust",
    "لفحة": "blight",
    "ندوة": "blight",
    "بياض": "mildew",
    "نيماتودا": "nematodes",
    "ملوحة": "salinity",
    "مالح": "salinity",
    "ري": "irrigation",
    "تسميد": "fertility",
    "سماد": "fertility",
    "رش": "spray",
    "حرارة": "heat",
    "تربة": "soil",
    "موعد": "calendar sowing",
    "زراعة": "sowing",
    "زرع": "sowing",
    "موسم": "season plan",
    "حصاد": "harvest",
    "اغرس": "planting",
    "أغرس": "planting",
    "خطة": "season plan",
    "مرض": "disease",
    "آفة": "pest",
    "حشرة": "pest",
    "دودة": "armyworm",
    "السودان": "sudan",
    "مصر": "egypt",
    "الإمارات": "gulf",
    "السعودية": "gulf",
    "عمان": "gulf",
    "المغرب": "north_africa",
    "الجزائر": "north_africa",
    "تونس": "north_africa",
}
_WORD = re.compile(r"[\w؀-ۿ]+", re.UNICODE)
_STOP = {"the", "a", "an", "of", "for", "in", "on", "and", "or", "to", "is", "what", "how", "when", "my", "with", "do", "i", "في", "من", "على", "ما", "متى", "كيف", "هل", "عن", "إلى", "الى", "او", "أو", "و"}


@lru_cache(maxsize=1)
def _kb() -> dict:
    return json.loads(KB_PATH.read_text(encoding="utf-8"))


def entries() -> list[dict]:
    return _kb()["entries"]


def _norm(s: str) -> str:
    s = s.lower()
    s = re.sub("[إأآ]", "ا", s)
    return s.replace("ة", "ه").replace("ى", "ي")


def _terms(q: str) -> list[str]:
    out: list[str] = []
    for w in _WORD.findall(q):
        lw = w.lower()
        if lw in _STOP or len(lw) < 2:
            continue
        out.append(_norm(lw))
        base = lw[2:] if lw.startswith("ال") and len(lw) > 4 else lw
        for ar, en in _AR.items():
            if base.startswith(ar) or ar in base:
                out.extend(en.split())
    return list(dict.fromkeys(out))


def search(query: str, crop: str | None = None, region: str | None = None, kind: str | None = None, limit: int = 5, min_score: float = 0.1) -> list[dict]:
    """Best matching entries: id, kind, title, text, source, regions."""
    terms = _terms(query + " " + (crop or ""))
    scored = []
    for e in entries():
        if kind and e["kind"] != kind:
            continue
        hay_title = _norm(e["title"] + " " + e.get("ar", "") + " " + " ".join(e.get("crops", [])))
        hay_text = _norm(e["text"])
        s = 0.0
        crops = [_norm(c) for c in e.get("crops", [])]
        for t in terms:
            if any(t == c or t in c.split() for c in crops):
                s += 4  # the question names this entry's crop
            if t in hay_title:
                s += 3
            if t in hay_text:
                s += 1
        if e["kind"] == "crop" and {"sowing", "calendar", "sow", "plant", "planting", "harvest"} & set(terms):
            s += 3  # a when-to-sow question: the crop's calendar first
        if crop and any(_norm(crop) in _norm(c) or _norm(c) in _norm(crop) for c in e.get("crops", [])):
            s += 4
        if region and (region in e.get("regions", []) or "global" in e.get("regions", [])):
            s += 0.5
        if s >= min_score:
            scored.append((s, e))
    scored.sort(key=lambda x: -x[0])
    return [{k: e[k] for k in ("id", "kind", "title", "text", "source", "regions")} for _, e in scored[:limit]]


def get(entry_id: str) -> dict | None:
    return next((e for e in entries() if e["id"] == entry_id), None)


def crop_entry(crop: str) -> dict | None:
    c = _norm(crop or "")
    for e in entries():
        if e["kind"] == "crop" and any(_norm(x) == c or _norm(x) in c for x in e.get("crops", [])):
            return e
    hits = search(crop, kind="crop", limit=1)
    return get(hits[0]["id"]) if hits else None


def disclaimer() -> str:
    return _kb()["about"]

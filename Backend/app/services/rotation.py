"""Crop rotation: agronomic rules (return periods, crop families, good and bad predecessors) and automatic crop
allocation for a season.

The rules are general field-crop agronomy (break periods against soil-borne diseases and pests such as clubroot,
Sclerotinia, beet cyst nematode, take-all and Fusarium; legumes leaving nitrogen for the next crop). They give
warnings, never block: the grower decides.
"""

from __future__ import annotations

import itertools
from dataclasses import dataclass, field
from datetime import date

# ------------------------------------------------------------------ crop knowledge
# key: lowercase prefix / word of the crop name → (family, min years before the same crop again, max seasons in a row, perennial)
# min_gap 1 = may follow itself; perennial crops (orchards, alfalfa, sugarcane, …) stay for years and are not rotated.
CROPS: dict[str, tuple[str, int, int, bool]] = {
    "wheat": ("small grain", 2, 1, False),
    "barley": ("small grain", 2, 1, False),
    "oats": ("small grain", 3, 1, False),
    "rye": ("small grain", 2, 1, False),
    "triticale": ("small grain", 2, 1, False),
    "buckwheat": ("buckwheat", 2, 1, False),
    "corn": ("maize", 1, 2, False),
    "maize": ("maize", 1, 2, False),
    "sorghum": ("sorghum", 1, 2, False),
    "millet": ("sorghum", 2, 1, False),
    "rice": ("rice", 1, 3, False),
    "sudan": ("forage grass", 1, 3, False),
    "rhodes": ("forage grass", 1, 5, True),
    "sugarcane": ("sugarcane", 1, 6, True),
    "rapeseed": ("brassica", 4, 1, False),
    "canola": ("brassica", 4, 1, False),
    "mustard": ("brassica", 4, 1, False),
    "cabbage": ("brassica", 4, 1, False),
    "sunflower": ("sunflower", 5, 1, False),
    "soy": ("legume", 3, 1, False),
    "pea": ("legume", 5, 1, False),
    "bean": ("legume", 3, 1, False),
    "chickpea": ("legume", 4, 1, False),
    "lentil": ("legume", 4, 1, False),
    "faba": ("legume", 4, 1, False),
    "peanut": ("legume", 3, 1, False),
    "clover": ("legume", 3, 3, True),
    "alfalfa": ("alfalfa", 4, 6, True),
    "potato": ("nightshade", 4, 1, False),
    "tomato": ("nightshade", 4, 1, False),
    "pepper": ("nightshade", 4, 1, False),
    "eggplant": ("nightshade", 4, 1, False),
    "beet": ("beet", 4, 1, False),
    "spinach": ("beet", 3, 1, False),
    "cucumber": ("cucurbit", 3, 1, False),
    "watermelon": ("cucurbit", 4, 1, False),
    "melon": ("cucurbit", 4, 1, False),
    "squash": ("cucurbit", 3, 1, False),
    "onion": ("allium", 4, 1, False),
    "garlic": ("allium", 4, 1, False),
    "carrot": ("carrot", 4, 1, False),
    "lettuce": ("lettuce", 2, 1, False),
    "cotton": ("cotton", 2, 2, False),
    "flax": ("flax", 6, 1, False),
    "date": ("tree", 1, 99, True),
    "olive": ("tree", 1, 99, True),
    "grape": ("tree", 1, 99, True),
    "lemon": ("tree", 1, 99, True),
    "orange": ("tree", 1, 99, True),
    "citrus": ("tree", 1, 99, True),
    "mango": ("tree", 1, 99, True),
    "fallow": ("fallow", 1, 99, False),
}
# families that share soil-borne diseases: a member should not follow another member too soon (years)
FAMILY_GAP = {"brassica": 3, "nightshade": 3, "legume": 2, "cucurbit": 2, "allium": 3, "beet": 3, "sunflower": 3}
# previous family / crop → next family: (level, reason).  level: "risk" (red) or "caution" (amber)
BAD_AFTER: dict[tuple[str, str], tuple[str, str]] = {
    ("maize", "small grain"): ("caution", "Fusarium head blight and mycotoxins carry over from maize residue into small grains"),
    ("sorghum", "small grain"): ("caution", "Fusarium carries over from sorghum residue into small grains"),
    ("small grain", "small grain"): ("caution", "Take-all and other cereal root diseases build up when small grains follow each other"),
    ("brassica", "beet"): ("risk", "Rapeseed and other brassicas host the beet cyst nematode"),
    ("brassica", "sunflower"): ("risk", "Sclerotinia (white mould) builds up: rapeseed and sunflower share it"),
    ("sunflower", "brassica"): ("risk", "Sclerotinia (white mould) builds up: sunflower and rapeseed share it"),
    ("legume", "sunflower"): ("caution", "Soybean, peas and beans also host Sclerotinia"),
    ("sunflower", "legume"): ("caution", "Sunflower and legumes share Sclerotinia"),
    ("sunflower", "sunflower"): ("risk", "Sunflower after sunflower: Sclerotinia, Phomopsis and broomrape build up"),
    ("beet", "brassica"): ("caution", "Brassicas multiply the beet cyst nematode left by beet"),
    ("cucurbit", "nightshade"): ("caution", "Root-knot nematodes thrive on both cucurbits and nightshades"),
    ("nightshade", "cucurbit"): ("caution", "Root-knot nematodes thrive on both nightshades and cucurbits"),
}
GOOD_AFTER: dict[tuple[str, str], str] = {
    ("legume", "small grain"): "Legumes leave nitrogen and break cereal diseases",
    ("legume", "maize"): "Legumes leave nitrogen for maize",
    ("legume", "cotton"): "Legumes leave nitrogen for cotton",
    ("alfalfa", "small grain"): "Alfalfa leaves nitrogen and good soil structure",
    ("alfalfa", "maize"): "Alfalfa leaves nitrogen and good soil structure",
    ("brassica", "small grain"): "Rapeseed is a good break crop before cereals",
    ("nightshade", "small grain"): "Potatoes leave loose, clean soil for cereals",
    ("fallow", "small grain"): "Fallow restores soil water and breaks disease cycles",
}


def current_planting(db, f, day: date | None = None) -> dict | None:
    """The crop on a field on a given day, from its rotation: the latest season that has started, and within it
    (two crops a season) the crop whose planting / harvest dates contain the day, else the last one planted."""
    from app.models import Season  # local: models import nothing from services

    day = day or date.today()
    for fs in f.crops:
        s = db.get(Season, fs.season_id)
        if s is None or s.start_date > day:
            continue
        entries = [{"crop": fs.crop, "variety": fs.variety, "sowing_date": fs.sowing_date, "harvest_date": fs.harvest_date}]
        for e in fs.extra or []:
            entries.append({**e, "sowing_date": date.fromisoformat(e["sowing_date"]) if e.get("sowing_date") else None, "harvest_date": date.fromisoformat(e["harvest_date"]) if e.get("harvest_date") else None})
        growing = [e for e in entries if e["sowing_date"] and e["sowing_date"] <= day and (not e["harvest_date"] or e["harvest_date"] >= day)]
        if growing:
            return growing[-1] | {"season_id": str(s.id), "season": s.name}
        planted = [e for e in entries if e["sowing_date"] and e["sowing_date"] <= day]
        return (planted[-1] if planted else entries[0]) | {"season_id": str(s.id), "season": s.name}
    return None


def record_yield(db, org_id, f, season_id, harvested_on: date | None, crop: str, t_ha: float):
    """Put a harvest's average yield (e.g. from a yield map) into the field's crop rotation: the season given, else the
    one whose dates contain the harvest day; within it the crop that matches (also the second crop of a season, by
    name or by its planting–harvest window), creating the season's crop when none is recorded yet.
    Returns (season_id, crop) written, or (None, None) when no season fits."""
    from sqlalchemy import select

    from app.models import FieldSeason, Season

    if season_id is None and harvested_on:
        season_id = db.scalar(select(Season.id).where(Season.org_id == org_id, Season.start_date <= harvested_on, Season.end_date >= harvested_on).order_by(Season.start_date.desc()))
    if season_id is None:
        return None, None
    s = db.get(Season, season_id)
    if s is None or (f.id and str(f.id) in (s.excluded_fields or [])):
        return None, None
    fs = db.scalar(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.season_id == season_id, FieldSeason.org_id == org_id))
    value = round(float(t_ha), 2)
    if fs is None:
        if not crop.strip():
            return None, None
        fs = FieldSeason(org_id=org_id, field_id=f.id, season_id=season_id, crop=crop.strip()[:80], harvest_date=harvested_on, actual_yield_t_ha=value)
        db.add(fs)
        return season_id, fs.crop
    extra = [dict(e) for e in (fs.extra or [])]
    entries = [{"crop": fs.crop, "sowing_date": fs.sowing_date and fs.sowing_date.isoformat(), "harvest_date": fs.harvest_date and fs.harvest_date.isoformat()}, *extra]
    pick = 0
    if crop.strip():
        named = [i for i, e in enumerate(entries) if same_crop(e["crop"], crop)]
        if named:
            pick = named[0]
    if pick == 0 and harvested_on and extra:
        day = harvested_on.isoformat()
        inside = [i for i, e in enumerate(entries) if e.get("sowing_date") and e["sowing_date"] <= day and (not e.get("harvest_date") or day <= e["harvest_date"] or day[:7] == e["harvest_date"][:7])]
        if inside:
            pick = inside[-1]
    if pick == 0:
        fs.actual_yield_t_ha = value
        if harvested_on and not fs.harvest_date:
            fs.harvest_date = harvested_on
    else:
        e = extra[pick - 1]
        e["actual_yield_t_ha"] = value
        if harvested_on and not e.get("harvest_date"):
            e["harvest_date"] = harvested_on.isoformat()
        fs.extra = extra
    return season_id, entries[pick]["crop"]


def info(crop: str) -> tuple[str, int, int, bool]:
    """(family, min_gap_years, max_in_a_row, perennial) for a crop name; unknown crops are their own family, gap 2."""
    k = crop.strip().lower()
    for key in sorted(CROPS, key=len, reverse=True):
        if k.startswith(key) or f" {key}" in f" {k}" or f"{key}," in k:
            return CROPS[key]
    return (k, 2, 1, False)


def same_crop(a: str, b: str) -> bool:
    """'Wheat, winter' and 'Wheat, spring' are the same crop for rotation."""
    return a.strip().lower().split(",")[0].strip() == b.strip().lower().split(",")[0].strip()


# ------------------------------------------------------------------ checking a field's history
@dataclass
class Planting:
    season_id: str
    start: date
    crop: str


@dataclass
class Note:
    level: str  # risk | caution | good
    code: str
    message: str

    def as_dict(self) -> dict:
        return {"level": self.level, "code": self.code, "message": self.message}


def check(history: list[Planting], idx: int) -> list[Note]:
    """Notes for planting history[idx], judged against the plantings before it (history sorted by time)."""
    cur = history[idx]
    fam, gap, max_row, perennial = info(cur.crop)
    if fam == "fallow":
        return []
    before = history[:idx]
    out: list[Note] = []
    prev = before[-1] if before else None
    if prev:
        pfam = info(prev.crop)[0]
        run = 0
        for p in reversed(before):
            if not same_crop(p.crop, cur.crop):
                break
            run += 1
        if run:
            if run >= max_row:
                name = cur.crop.split(",")[0]
                if perennial:
                    out.append(Note("caution", "monoculture", f"{run + 1} seasons of {name} on this field: an old stand loses yield, plan to renew it"))
                elif max_row == 1:
                    out.append(Note("risk", "monoculture", f"{cur.crop} follows {prev.crop}: grow a different crop in between"))
                else:
                    out.append(Note("risk", "monoculture", f"{run + 1} seasons of {name} in a row: at most {max_row}"))
        else:
            bad = BAD_AFTER.get((pfam, fam))
            if bad:
                out.append(Note(bad[0], "predecessor", f"After {prev.crop}: {bad[1]}"))
            elif (pfam, fam) in GOOD_AFTER:
                out.append(Note("good", "predecessor", f"After {prev.crop}: {GOOD_AFTER[(pfam, fam)]}"))
    # return period: the same crop (not directly before, that is handled above) too soon
    if not perennial and gap > 1:
        k = len(before)
        while k and same_crop(before[k - 1].crop, cur.crop):
            k -= 1  # the run directly before is judged above
        for p in reversed(before[:k]):
            if same_crop(p.crop, cur.crop):
                years = round((cur.start - p.start).days / 365.25)
                if years < gap:
                    out.append(Note("caution" if years >= gap - 1 else "risk", "return", f"{cur.crop.split(',')[0]} again after {years} year{'s' if years != 1 else ''}: leave at least {gap}"))
                break
    # family break (a different crop of the same family too soon)
    fgap = FAMILY_GAP.get(fam)
    if fgap and not any(n.code in ("monoculture", "return") for n in out):
        for p in reversed(before):
            years = round((cur.start - p.start).days / 365.25)
            if years >= fgap:
                break
            if info(p.crop)[0] == fam and not same_crop(p.crop, cur.crop):
                out.append(Note("caution", "family", f"{cur.crop} and {p.crop} are both {fam}s ({years} year{'s' if years != 1 else ''} apart): they share diseases"))
                break
    return out


def field_notes(plantings: list[Planting]) -> dict[str, list[dict]]:
    """season_id → notes of every planting (a season with two crops gets the notes of both)."""
    out: dict[str, list[dict]] = {}
    hist = sorted(plantings, key=lambda p: p.start)
    for i, p in enumerate(hist):
        notes = check(hist, i)
        if notes:
            out.setdefault(p.season_id, []).extend(n.as_dict() for n in notes)
    return out


# ------------------------------------------------------------------ automatic allocation
@dataclass
class FieldIn:
    id: str
    area: float
    history: list[Planting] = field(default_factory=list)  # plantings before the season, sorted by time
    fixed: str | None = None  # keep this crop (already planned and not overwritten)


PENALTY = {"risk": 100.0, "caution": 25.0, "good": -8.0}


def _cost(f: FieldIn, crop: str | None, start: date, season_id: str) -> float:
    if crop is None:
        return 0.0
    notes = check([*f.history, Planting(season_id, start, crop)], len(f.history))
    return sum(PENALTY[n.level] for n in notes)


def allocate(fields: list[FieldIn], targets: dict[str, float], start: date, season_id: str) -> dict[str, str | None]:
    """Give every field one crop (or none) so that each crop gets close to its target area and the rotation stays
    healthy. Deterministic: greedy start, then single moves and pairwise swaps until nothing improves."""
    crops = list(targets)
    total = sum(targets.values()) or 1.0
    options: list[str | None] = [*crops, None]
    free = [f for f in fields if f.fixed is None]
    pen = {(f.id, c): _cost(f, c, start, season_id) for f in free for c in options}
    assign: dict[str, str | None] = {f.id: f.fixed for f in fields if f.fixed is not None}
    area = {c: 0.0 for c in crops}
    for f in fields:
        if f.fixed in area:
            area[f.fixed] += f.area

    def dev(a: dict[str, float]) -> float:
        return 220.0 * sum(abs(a[c] - targets[c]) for c in crops) / total

    # greedy: biggest fields first, each to the crop that needs area most and suits it best
    for f in sorted(free, key=lambda x: (-x.area, x.id)):
        best, best_c = None, None
        for c in options:
            trial = dict(area)
            if c is not None:
                trial[c] += f.area
            v = pen[(f.id, c)] + dev(trial)
            if best is None or v < best - 1e-9:
                best, best_c = v, c
        assign[f.id] = best_c
        if best_c is not None:
            area[best_c] += f.area

    def total_cost() -> float:
        return sum(pen[(f.id, assign[f.id])] for f in free) + dev(area)

    cur = total_cost()
    for _ in range(40):
        improved = False
        for f in free:  # single moves
            old = assign[f.id]
            for c in options:
                if c == old:
                    continue
                if old is not None:
                    area[old] -= f.area
                if c is not None:
                    area[c] += f.area
                assign[f.id] = c
                v = total_cost()
                if v < cur - 1e-6:
                    cur, old, improved = v, c, True
                else:
                    if c is not None:
                        area[c] -= f.area
                    if old is not None:
                        area[old] += f.area
                    assign[f.id] = old
        for a, b in itertools.combinations(free, 2):  # swaps
            ca, cb = assign[a.id], assign[b.id]
            if ca == cb:
                continue
            for c, d, s in ((ca, a, -1), (cb, b, -1), (cb, a, 1), (ca, b, 1)):
                if c is not None:
                    area[c] += s * d.area
            assign[a.id], assign[b.id] = cb, ca
            v = total_cost()
            if v < cur - 1e-6:
                cur, improved = v, True
            else:
                for c, d, s in ((ca, a, 1), (cb, b, 1), (cb, a, -1), (ca, b, -1)):
                    if c is not None:
                        area[c] += s * d.area
                assign[a.id], assign[b.id] = ca, cb
        if not improved:
            break
    return assign

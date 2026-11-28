"""The index colour standard (``app/data/index_classes.json``): every index is drawn in classes of exact ColorBrewer
colours, one scheme per meaning (RdYlGn vigour, YlGn chlorophyll / canopy, RdPu stress pigments, BrBG water in the
canopy, Blues open water, YlOrBr bare soil, YlOrRd salinity). The map tiles, stored images, legends, class statistics,
reports and the advisor all read it, so a colour means the same everywhere.

- Classes: n = the palette's colours, equal steps over the index's display range [lo, hi]; a pixel takes
  palette[min(n - 1, floor(t * n))] with t = (v - lo) / (hi - lo) clamped to 0..1 — never a blend.
- Contrast: the same classes over the field's own p2–p98.
- Names: an index with named classes (``breaks`` + its family's classes) names each colour class by the named class
  its middle falls in ("Moderate"); the others by their values ("0.2 – 0.3").
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "index_classes.json"


@lru_cache(maxsize=1)
def table() -> dict:
    return json.loads(PATH.read_text(encoding="utf-8"))


def _num(v: float) -> str:
    return f"{v:.3f}".rstrip("0").rstrip(".") if abs(v) < 10 else f"{v:.1f}".rstrip("0").rstrip(".")


def _edges(lo: float, hi: float, n: int) -> list[float]:
    return [round(lo + (hi - lo) * i / n, 6) for i in range(n + 1)]


@lru_cache(maxsize=128)
def scheme(index: str) -> dict | None:
    """{family, palette, n, smooth (the palette, low to high), classes: [{en, ar, color, lo, hi}] (low to high; lo / hi
    None at the open ends), range}."""
    t = table()
    spec = t["indices"].get(index)
    if spec is None:
        return None
    fam = t["families"][spec["family"]]
    pal = t["palettes"][spec["palette"]]
    colors = list(reversed(pal["colors"])) if spec.get("flip") else list(pal["colors"])
    n = len(colors)
    lo, hi = (float(x) for x in spec["range"])
    e = _edges(lo, hi, n)
    # named classes (meaning) where the index has them
    named = None
    if spec.get("breaks"):
        cl = list(reversed(fam["classes"])) if spec.get("reverse") else list(fam["classes"])
        b = spec["breaks"]
        assert len(cl) == len(b) + 1, index
        named = (cl, b)

    def name(i: int) -> tuple[str, str]:
        if named:
            mid = (e[i] + e[i + 1]) / 2
            cl, b = named
            k = sum(1 for x in b if mid >= x)
            return cl[k]["en"], cl[k]["ar"]
        v = f"{_num(e[i])} – {_num(e[i + 1])}"
        return v, v

    classes = []
    for i, c in enumerate(colors):
        en, ar = name(i)
        classes.append({"en": en, "ar": ar, "color": c, "lo": None if i == 0 else e[i], "hi": None if i == n - 1 else e[i + 1]})
    return {"family": spec["family"], "family_en": fam["en"], "family_ar": fam["ar"], "palette": spec["palette"], "flip": bool(spec.get("flip")),
            "n": n, "smooth": colors, "classes": classes, "range": (lo, hi), "stops": None}


def label(index: str) -> str:
    """The palette as a legend's tooltip names it: "ColorBrewer BrBG · 10 classes"."""
    s = scheme(index)
    return f"ColorBrewer {s['palette']}{' (reversed)' if s['flip'] else ''} · {s['n']} classes" if s else ""


def _hex(c: str) -> tuple[int, int, int]:
    return int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)


def at_stops(stops: list[tuple[float, str]], v: float) -> str:
    """The colour of a value on a ramp of (value, colour) stops, blended between its two neighbours."""
    if v <= stops[0][0]:
        return stops[0][1]
    for (a, ca), (b, cb) in zip(stops, stops[1:], strict=False):
        if v <= b:
            t = (v - a) / (b - a) if b > a else 0.0
            x, y = _hex(ca), _hex(cb)
            return "#" + "".join(f"{round(x[i] + (y[i] - x[i]) * t):02X}" for i in range(3))
    return stops[-1][1]


def classify(index: str, value: float | None) -> dict | None:
    """The class a value falls in ({en, ar, color, lo, hi}), or None without classes or value."""
    s = scheme(index)
    if value is None or not s or not s["classes"]:
        return None
    for c in s["classes"]:
        if c["hi"] is None or value < c["hi"]:
            return c
    return s["classes"][-1]


STEPS = 255  # a classed ramp: renderers that pick the nearest of these steps give exact class colours


def stepped(index: str, n: int = STEPS) -> list[str] | None:
    """The classes as `n` colours over the display range (t = i / (n - 1)): colour i = palette[min(k - 1, floor(t * k))].
    The same list serves the absolute view (over [lo, hi]) and Contrast (over p2–p98)."""
    s = scheme(index)
    if not s:
        return None
    k = s["n"]
    return [s["smooth"][min(k - 1, int(i / (n - 1) * k))] for i in range(n)]


def legend_colors(index: str) -> list[str]:
    """Colours for a printed legend (low to high): the class colours, or the smooth ramp."""
    s = scheme(index)
    if not s:
        return []
    return [c["color"] for c in s["classes"]] if s["classes"] else s["smooth"]

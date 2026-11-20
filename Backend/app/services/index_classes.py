"""The index colour standard (``app/data/index_classes.json``): four families of named classes, one set of class breaks per
index. The map tiles, stored images, legends, reports and the advisor all read it, so a colour means the same everywhere.

- Classes (the default "absolute" view): every pixel takes the colour of its class.
- Contrast: the family's colours as a smooth ramp stretched over the field's own values.
- Indices with published colour stops (NDMI, NDWI: the Sentinel Hub scripts) are drawn as that continuous ramp in the
  absolute view, exactly as Sentinel Hub draws them; their classes still name the values for legends and the advisor.
Indices without published breaks (RECI, CIgreen, VARI…) use their family's smooth ramp in both views.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "index_classes.json"


@lru_cache(maxsize=1)
def table() -> dict:
    return json.loads(PATH.read_text(encoding="utf-8"))


@lru_cache(maxsize=64)
def scheme(index: str) -> dict | None:
    """{family, classes: [{en, ar, color, lo, hi}] (low to high values; lo/hi None at the open ends) or None, range, smooth}."""
    t = table()
    spec = t["indices"].get(index)
    if spec is None:
        return None
    fam = t["families"][spec["family"]]
    smooth = list(reversed(fam["smooth"])) if spec.get("reverse") else list(fam["smooth"])
    out = {"family": spec["family"], "family_en": fam["en"], "family_ar": fam["ar"], "smooth": smooth, "classes": None, "range": None,
           "stops": [(float(v), c) for v, c in spec["stops"]] if spec.get("stops") else None}
    b = spec.get("breaks")
    if b:
        cl = list(reversed(fam["classes"])) if spec.get("reverse") else list(fam["classes"])
        assert len(cl) == len(b) + 1, index
        edges = [None, *b, None]
        out["classes"] = [{**c, "lo": edges[i], "hi": edges[i + 1]} for i, c in enumerate(cl)]
        # the outer classes are drawn as wide as their neighbours
        lo = b[0] - (b[1] - b[0])
        hi = b[-1] + (b[-1] - b[-2])
        out["range"] = (round(lo, 4), round(hi, 4))
    if out["stops"]:
        out["range"] = (out["stops"][0][0], out["stops"][-1][0])
    return out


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


def stepped(index: str, n: int = 255) -> list[str] | None:
    """The classes as a ramp of `n` colours over the display range: interpolating it gives flat class colours."""
    s = scheme(index)
    if not s or not s["classes"]:
        return None
    lo, hi = s["range"]
    out = []
    for i in range(n):
        v = lo + (hi - lo) * i / (n - 1)
        out.append(at_stops(s["stops"], v) if s["stops"] else classify(index, v)["color"])
    return out


def legend_colors(index: str) -> list[str]:
    """Colours for a printed legend (low to high): the class colours, or the smooth ramp."""
    s = scheme(index)
    if not s:
        return []
    return [c["color"] for c in s["classes"]] if s["classes"] else s["smooth"]

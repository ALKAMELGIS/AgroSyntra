"""Where two zones of a map meet, and how far apart their classes are.

The productivity map draws each boundary in a colour that says how big the jump is between the two neighbours: one
class (Medium next to High), two classes, or three and more (Very low next to Very high). The lines come from the
zones' own shapes, so they work for every map, also the edited ones that have no pixel grid.
"""

from __future__ import annotations

from collections import OrderedDict

from shapely import STRtree
from shapely.geometry import GeometryCollection, LineString, MultiLineString, MultiPolygon, Polygon, mapping
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, unary_union

# ~10 cm in degrees: neighbours built from the same pixels share their vertices exactly, edited ones nearly
_TOL = 1e-6
_CACHE: OrderedDict[str, dict] = OrderedDict()
_CACHE_MAX = 64


def _lines(g) -> list[LineString]:
    if isinstance(g, LineString):
        return [g] if g.length > 3 * _TOL else []  # not the specks where two zones only touch at a corner
    if isinstance(g, MultiLineString | GeometryCollection):
        return [p for part in g.geoms for p in _lines(part)]
    return []


def _outline(g) -> MultiLineString | None:
    """The rings of a zone, outer ones counter-clockwise and holes clockwise: the zone always lies on the left of its
    line, so the map can draw the outline just inside the zone."""
    polys = [g] if isinstance(g, Polygon) else list(g.geoms) if isinstance(g, MultiPolygon) else []
    rings = []
    for p in polys:
        if p.is_empty:
            continue
        p = orient(p, 1.0)
        rings.append(LineString(p.exterior.coords))
        rings.extend(LineString(r.coords) for r in p.interiors)
    return MultiLineString(rings) if rings else None


def edges(zones: list[tuple[int, object]]) -> dict:
    """``zones``: (class, shapely polygon) pairs. Returns a FeatureCollection with one MultiLineString per step
    (properties ``step``: 1, 2 or 3 = three classes or more), the shared boundaries between zones of different
    classes, and one outline per class (properties ``zone``: the class) to draw each zone's edge in its own colour."""
    geoms = [g for _, g in zones]
    classes = [c for c, _ in zones]
    tree = STRtree(geoms)
    by_step: dict[int, list[LineString]] = {1: [], 2: [], 3: []}
    for i, gi in enumerate(geoms):
        if gi.is_empty:
            continue
        bi = gi.boundary
        for j in tree.query(gi.buffer(_TOL)):
            j = int(j)
            if j <= i or classes[j] == classes[i] or geoms[j].is_empty:
                continue
            # shared exactly (zones cut from the same pixels); otherwise nearly (an edited edge a few cm off)
            parts = _lines(bi.intersection(geoms[j].boundary)) or _lines(bi.intersection(geoms[j].buffer(_TOL)))
            if parts:
                by_step[min(3, abs(classes[i] - classes[j]))].extend(parts)
    features = []
    for step, parts in by_step.items():
        if not parts:
            continue
        merged = linemerge(parts)
        features.append({"type": "Feature", "geometry": mapping(merged), "properties": {"step": step}})
    for cls in sorted(set(classes)):
        shape = unary_union([g.buffer(0) for c, g in zones if c == cls and not g.is_empty])
        line = _outline(shape)
        if line is not None:
            features.append({"type": "Feature", "geometry": mapping(line), "properties": {"zone": cls}})
    return {"type": "FeatureCollection", "features": features}


def cached(key: str, zones_of) -> dict:
    """``edges`` of one map version, kept in memory (a map never changes once built; an edit makes a new map)."""
    if key in _CACHE:
        _CACHE.move_to_end(key)
        return _CACHE[key]
    out = edges(zones_of())
    _CACHE[key] = out
    if len(_CACHE) > _CACHE_MAX:
        _CACHE.popitem(last=False)
    return out

"""Manual zone-map editing (merge / split / reclassify / replace) and comparison of two zone maps.

Every edit returns a list of zone rows for a NEW version of the map; the source map is never modified, so
prescriptions built on it stay reproducible."""

from typing import Any

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

from app.core.errors import BadRequest
from app.services import geo
from app.services.zoning import make_coverage


def _mp(g) -> MultiPolygon:
    if isinstance(g, Polygon):
        return MultiPolygon([g])
    polys = [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon) and not p.is_empty]
    return MultiPolygon(polys)


def _weighted(rows: list[dict], key: str) -> float | None:
    vals = [(r[key], r["area_ha"]) for r in rows if r.get(key) is not None]
    a = sum(w for _, w in vals)
    return round(sum(v * w for v, w in vals) / a, 4) if a else None


def apply(rows: list[dict], op: str, *, n_zones: int, field_geom, zone_ids: list[str] | None = None, zone_class: int | None = None, line: dict | None = None, features: list[dict] | None = None) -> list[dict]:
    """rows: [{id, zone_class, geom (WGS84 MultiPolygon), area_ha, mean_value, homogeneity_pct, stable_pct}]."""
    ids = [str(i) for i in (zone_ids or [])]
    by_id = {str(r["id"]): r for r in rows}
    missing = [i for i in ids if i not in by_id]
    if missing:
        raise BadRequest("Unknown zone id(s) for this zone map")
    if zone_class is not None and not 1 <= zone_class <= n_zones:
        raise BadRequest(f"zone_class must be between 1 and {n_zones}")

    if op == "reclassify":
        if not ids or zone_class is None:
            raise BadRequest("reclassify needs zone_ids and zone_class")
        return [{**r, "zone_class": zone_class} if str(r["id"]) in ids else r for r in rows]

    if op == "merge":
        if len(ids) < 2:
            raise BadRequest("Select at least two zones to merge")
        sel = [by_id[i] for i in ids]
        cls = zone_class or max(sel, key=lambda r: r["area_ha"])["zone_class"]
        merged = _mp(unary_union([r["geom"] for r in sel]).buffer(0))
        new = {
            "id": None,
            "zone_class": cls,
            "geom": merged,
            "area_ha": round(geo.area_ha(merged), 4),
            "mean_value": _weighted(sel, "mean_value"),
            "homogeneity_pct": _weighted(sel, "homogeneity_pct"),
            "stable_pct": _weighted(sel, "stable_pct"),
        }
        return [r for r in rows if str(r["id"]) not in ids] + [new]

    if op == "split":
        if len(ids) != 1 or not line:
            raise BadRequest("split needs exactly one zone_id and a line")
        src = by_id[ids[0]]
        try:
            pieces = geo.split_by_line(src["geom"], line)
        except geo.GeometryError as e:
            raise BadRequest(str(e)) from e
        out = [r for r in rows if str(r["id"]) != ids[0]]
        for i, pc in enumerate(sorted(pieces, key=lambda g: -g.area)):
            mp = MultiPolygon([pc])
            out.append({**src, "id": None, "geom": mp, "area_ha": round(geo.area_ha(mp), 4), "zone_class": (zone_class if (zone_class and i > 0) else src["zone_class"])})
        return out

    if op == "replace":
        if not features:
            raise BadRequest("replace needs features")
        boundary_utm, crs = geo.to_utm(field_geom)
        parts = []
        for f in features:
            cls = int((f.get("properties") or {}).get("zone_class") or f.get("zone_class") or 0)
            if not 1 <= cls <= n_zones:
                raise BadRequest(f"Every feature needs zone_class between 1 and {n_zones}")
            try:
                g = shape(f.get("geometry") or f)
            except Exception as e:  # noqa: BLE001
                raise BadRequest(f"Invalid geometry: {e}") from e
            parts.append((cls, geo.project(g, "EPSG:4326", crs)))
        cov = make_coverage(parts, boundary_utm, tolerance=0)
        out = []
        for cls, g in cov:
            mp = _mp(geo.project(g, crs, "EPSG:4326"))
            out.append({"id": None, "zone_class": cls, "geom": mp, "area_ha": round(geo.area_ha(mp), 4), "mean_value": None, "homogeneity_pct": None, "stable_pct": None})
        return out

    raise BadRequest("Unknown edit operation")


def compare(a_rows: list[dict], b_rows: list[dict]) -> dict[str, Any]:
    """Area cross-tab of two zone maps of the same field (class of A × class of B) and their agreement."""
    if not a_rows or not b_rows:
        raise BadRequest("Both zone maps need zones")
    union = unary_union([r["geom"] for r in a_rows])
    crs = geo.utm_crs_for(union)
    pa = [(r["zone_class"], geo.project(r["geom"], "EPSG:4326", crs)) for r in a_rows]
    pb = [(r["zone_class"], geo.project(r["geom"], "EPSG:4326", crs)) for r in b_rows]
    matrix: dict[str, dict[str, float]] = {}
    same = total = 0.0
    for ca, ga in pa:
        for cb, gb in pb:
            if not ga.intersects(gb):
                continue
            a = ga.intersection(gb).area / 10_000
            if a <= 0:
                continue
            matrix.setdefault(str(ca), {})[str(cb)] = round(matrix.get(str(ca), {}).get(str(cb), 0) + a, 4)
            total += a
            same += a if ca == cb else 0
    return {"matrix_ha": matrix, "overlap_ha": round(total, 4), "agreement_pct": round(100 * same / total, 1) if total else None}

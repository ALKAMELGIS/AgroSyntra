"""Soil sampling point generation (grid and zone-based) in a local metric CRS."""

import math

import numpy as np
from shapely.geometry import MultiPolygon, Point, Polygon, box
from shapely.prepared import prep

from app.core.errors import BadRequest
from app.services.geo import project, to_utm


def _serpentine(points: list[tuple[float, float, object]]) -> list:
    """Order points row by row, alternating direction, for a short walking route."""
    if not points:
        return []
    ys = sorted({round(p[1], 1) for p in points}, reverse=True)
    rows = {y: [] for y in ys}
    for p in points:
        rows[round(p[1], 1)].append(p)
    out = []
    for i, y in enumerate(ys):
        out.extend(sorted(rows[y], key=lambda p: p[0], reverse=i % 2 == 1))
    return out


def grid_points(field4326, cell_size_ha: float, buffer_m: float) -> list[dict]:
    if not 0.25 <= cell_size_ha <= 100:
        raise BadRequest("cell_size_ha must be between 0.25 and 100")
    field, crs = to_utm(field4326)
    inner = field.buffer(-buffer_m) if buffer_m > 0 else field
    if inner.is_empty:
        raise BadRequest("Buffer is larger than the field")
    side = math.sqrt(cell_size_ha * 10_000)
    minx, miny, maxx, maxy = field.bounds
    pts = []
    y = maxy
    while y > miny:
        x = minx
        while x < maxx:
            cell = box(x, y - side, x + side, y)
            part = inner.intersection(cell)
            if not part.is_empty and part.area >= 0.3 * cell.area:
                c = part.centroid
                p = c if part.contains(c) else part.representative_point()
                pts.append((x, y, p))
            x += side
        y -= side
    ordered = _serpentine(pts)
    return [{"point": project(p, crs, "EPSG:4326"), "zone_class": None} for _, _, p in ordered]


def _spread_points(poly, k: int, rng: np.random.Generator) -> list[Point]:
    """k well-spread points inside poly: k-means over random interior candidates."""
    minx, miny, maxx, maxy = poly.bounds
    pp = prep(poly)
    cands = []
    tries = 0
    while len(cands) < max(200, 40 * k) and tries < 20_000:
        xs = rng.uniform(minx, maxx, 500)
        ys = rng.uniform(miny, maxy, 500)
        cands.extend((x, y) for x, y in zip(xs, ys, strict=True) if pp.contains(Point(x, y)))
        tries += 500
    if not cands:
        return [poly.representative_point()]
    arr = np.array(cands)
    k = min(k, len(arr))
    centers = arr[rng.choice(len(arr), k, replace=False)]
    for _ in range(30):
        labels = np.argmin(((arr[:, None, :] - centers[None, :, :]) ** 2).sum(-1), axis=1)
        centers = np.array([arr[labels == i].mean(0) if np.any(labels == i) else centers[i] for i in range(k)])
    out = []
    for c in centers:
        p = Point(c)
        if not pp.contains(p):
            p = Point(arr[np.argmin(((arr - c) ** 2).sum(1))])
        out.append(p)
    return out


def zone_points(zones: list[tuple[int, object]], points_per_zone: int, buffer_m: float, seed: int = 42) -> list[dict]:
    """zones: [(zone_class, MultiPolygon in EPSG:4326)]."""
    if not 1 <= points_per_zone <= 50:
        raise BadRequest("points_per_zone must be between 1 and 50")
    if not zones:
        raise BadRequest("Zone map has no zones")
    rng = np.random.default_rng(seed)
    _, crs = to_utm(zones[0][1])
    out = []
    for cls, g in sorted(zones, key=lambda z: z[0]):
        gp = project(g, "EPSG:4326", crs)
        parts = [p for p in getattr(gp, "geoms", [gp]) if isinstance(p, Polygon)]
        parts = [p.buffer(-buffer_m) if buffer_m > 0 and not p.buffer(-buffer_m).is_empty else p for p in parts]
        flat = []
        for p in parts:
            flat.extend(p.geoms if isinstance(p, MultiPolygon) else [p])
        flat = [p for p in flat if p.area > 100]
        if not flat:
            continue
        total = sum(p.area for p in flat)
        # allocate points to parts by area, largest first, at least one point per zone
        alloc = sorted(((p, max(0, round(points_per_zone * p.area / total))) for p in flat), key=lambda t: -t[0].area)
        if sum(a for _, a in alloc) == 0:
            alloc[0] = (alloc[0][0], 1)
        for poly, n in alloc:
            for p in _spread_points(poly, n, rng) if n else []:
                out.append({"point": project(p, crs, "EPSG:4326"), "zone_class": cls})
    return out


def recommendations(results: list[dict]) -> list[dict]:
    """Rule-based agronomic guidance from lab results (pH, OM, P, K in common lab units)."""
    recs = []
    vals = {k: [r[k] for r in results if isinstance(r.get(k), (int, float))] for k in ("ph", "om", "p", "k", "n")}
    if vals["ph"]:
        ph = float(np.mean(vals["ph"]))
        low = sum(1 for v in vals["ph"] if v < 6.0)
        if ph < 6.0 or low:
            recs.append(
                {"severity": "warning", "topic": "liming", "params": {"ph": round(ph, 1), "low": low}, "message": f"Mean pH {ph:.1f}; {low} sample(s) below 6.0 — consider variable-rate liming in acidic zones."}
            )
        elif ph > 7.8:
            recs.append({"severity": "info", "topic": "alkalinity", "params": {"ph": round(ph, 1)}, "message": f"Mean pH {ph:.1f} — watch micronutrient availability (Fe, Zn, Mn)."})
    if vals["om"] and float(np.mean(vals["om"])) < 2.0:
        recs.append({"severity": "warning", "topic": "organic_matter", "message": "Organic matter below 2% — cover crops / residue retention recommended."})
    if vals["p"] and float(np.mean(vals["p"])) < 15:
        recs.append({"severity": "warning", "topic": "phosphorus", "message": "Low available P (<15 mg/kg) — build-up P application advised."})
    if vals["k"] and float(np.mean(vals["k"])) < 120:
        recs.append({"severity": "warning", "topic": "potassium", "message": "Low exchangeable K (<120 mg/kg) — consider K fertilization by zone."})
    if vals["n"] and float(np.mean(vals["n"])) < 10:
        recs.append(
            {
                "severity": "warning",
                "topic": "nitrogen",
                "message": (
                    "Low soil nitrate-N (<10 mg/kg) — plan topsoil N fertilization; "
                    "this is a general screening threshold, not a rate — size the actual application to your "
                    "lab's test method (NO3-N vs. total N) and a yield-goal calculation for the crop."
                ),
            }
        )
    return recs

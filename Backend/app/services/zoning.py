"""Productivity zones from a multi-season NDVI stack."""
import math
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Any

import numpy as np
from rasterio.features import shapes, sieve
from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

from app.core.errors import BadRequest
from app.services import indices, sentinel
from app.services.geo import area_ha, project

MIN_SCENE_NDVI = 0.3  # a scene is used only if the field is vegetated


def kmeans_1d(values: np.ndarray, k: int, iters: int = 50) -> np.ndarray:
    """Returns sorted cluster centers for 1-D data (deterministic quantile init)."""
    centers = np.quantile(values, np.linspace(0, 1, k + 2)[1:-1])
    for _ in range(iters):
        labels = np.argmin(np.abs(values[:, None] - centers[None, :]), axis=1)
        new = np.array([values[labels == i].mean() if np.any(labels == i) else centers[i] for i in range(k)])
        if np.allclose(new, centers):
            break
        centers = new
    return np.sort(centers)


def classify(values: np.ndarray, valid: np.ndarray, n: int, method: str) -> np.ndarray:
    """Returns int32 class raster, 1..n (0 = no data)."""
    if not 2 <= n <= 7:
        raise BadRequest("Zones must be between 2 and 7")
    v = values[valid]
    if v.size < n * 10:
        raise BadRequest("Not enough valid pixels to build zones")
    if method == "kmeans":
        c = kmeans_1d(v, n)
        breaks = (c[:-1] + c[1:]) / 2
    elif method == "quantile":
        breaks = np.quantile(v, np.linspace(0, 1, n + 1)[1:-1])
    else:
        raise BadRequest("method must be 'quantile' or 'kmeans'")
    classes = (np.digitize(values, breaks) + 1).astype(np.int32)
    classes[~valid] = 0
    return classes


def vectorize(classes: np.ndarray, valid: np.ndarray, transform, crs, field_proj, n: int, values: np.ndarray, min_pixels: int = 30) -> list[dict[str, Any]]:
    smoothed = sieve(classes, size=min_pixels, mask=valid, connectivity=8).astype(np.int32)
    smoothed[~valid] = 0
    by_class: dict[int, list] = {}
    for geom, val in shapes(smoothed, mask=valid & (smoothed > 0), transform=transform, connectivity=8):
        by_class.setdefault(int(val), []).append(shape(geom))
    zones = []
    for cls in range(1, n + 1):
        parts = by_class.get(cls)
        if not parts:
            continue
        g = unary_union(parts).simplify(5, preserve_topology=True).buffer(0).intersection(field_proj)
        if g.is_empty:
            continue
        polys = [p for p in getattr(g, "geoms", [g]) if isinstance(p, Polygon) and p.area > 1]
        if not polys:
            continue
        mp_proj = MultiPolygon(polys)
        mp = project(mp_proj, crs, "EPSG:4326")
        if isinstance(mp, Polygon):
            mp = MultiPolygon([mp])
        mask = smoothed == cls
        zones.append({"zone_class": cls, "geom": mp, "area_ha": round(area_ha(mp), 4),
                      "mean_value": round(float(values[mask].mean()), 4) if mask.any() else None})
    return zones


def productivity_index(stacks: list[tuple[np.ndarray, np.ndarray]]) -> tuple[np.ndarray, np.ndarray]:
    """Each element: (ndvi, valid). Normalizes each scene by its field mean and averages."""
    shape0 = stacks[0][0].shape
    acc = np.zeros(shape0, dtype=np.float64)
    cnt = np.zeros(shape0, dtype=np.int32)
    for ndvi, valid in stacks:
        if ndvi.shape != shape0 or not valid.any():
            continue
        m = float(ndvi[valid].mean())
        if m < MIN_SCENE_NDVI:
            continue  # bare soil / stubble: ratios would be meaningless and explode
        acc[valid] += np.clip(ndvi[valid] / m, 0.3, 1.7)
        cnt[valid] += 1
    with np.errstate(invalid="ignore", divide="ignore"):
        pi = np.where(cnt > 0, acc / np.maximum(cnt, 1), 0).astype(np.float32)
    used = max(1, sum(1 for _, v in stacks if v.any()))
    valid = cnt >= max(1, int(np.ceil(used * 0.5)))
    return pi, valid


def season_windows(lat: float, years: int, today: date) -> list[tuple[date, date]]:
    """Peak-biomass windows: May–Aug (north) / Nov–Feb (south)."""
    out = []
    for y in range(today.year - years, today.year + 1):
        if lat >= 0:
            s, e = date(y, 5, 1), date(y, 8, 31)
        else:
            s, e = date(y - 1, 11, 1), date(y, 2, 28)
        if s < today:
            out.append((s, min(e, today)))
    return out[-years:]


def pick_scenes(geom4326, years: int, per_year: int, max_cloud: float, today: date) -> list[dict]:
    chosen: list[dict] = []
    tile = None
    for s, e in season_windows(geom4326.centroid.y, years, today):
        cands = sentinel.search_scenes(geom4326, s, e, max_cloud=max_cloud, limit=40)
        if tile is None and cands:
            tile = cands[0]["mgrs_tile"]
        cands = [c for c in cands if c["mgrs_tile"] == tile]
        cands.sort(key=lambda c: c["cloud_cover"] or 100)
        # over-select: some candidates will be cloudy over the field or not yet vegetated
        chosen.extend(cands[:per_year * 3])
    return chosen


def _read_scene(sc: dict, geom4326) -> tuple[str, Any]:
    """Fetch+decode one scene's bands. Run off the main thread — GDAL's HTTP reads release the GIL, so this is where
    the real time goes (over-selected candidate scenes used to be read one network round-trip at a time)."""
    try:
        return sc["id"], indices.read_bands(sc, geom4326, ["nir", "red"])
    except Exception:  # noqa: BLE001 - skip unreadable scenes, others may succeed
        return sc["id"], None


def _productivity_raster(geom4326, years: int, per_year: int, max_cloud: float, today: date,
                          report: "Callable[[float], None]") -> tuple[np.ndarray, np.ndarray, Any, list[dict]]:
    """Shared by build() and adaptive_zones(): the multi-season normalised-NDVI composite + which scenes fed it."""
    scenes = pick_scenes(geom4326, years, per_year, max_cloud, today)
    report(0.1)
    if not scenes:
        raise BadRequest("No clear Sentinel-2 scenes found for this field")

    # Candidate scenes are over-selected (pick_scenes keeps per_year*3 per season) so a few cloudy/unusable
    # ones can be skipped; reading them is pure network I/O, so fetch them concurrently instead of one by one.
    stacks: dict[str, Any] = {}
    with ThreadPoolExecutor(max_workers=min(8, len(scenes))) as pool:
        n = len(scenes)
        for i, (sid, stack) in enumerate(pool.map(lambda sc: _read_scene(sc, geom4326), scenes)):
            stacks[sid] = stack
            report(0.1 + 0.7 * (i + 1) / n)

    arrays, used = [], []
    per_season: dict[str, int] = {}
    ref = None
    for sc in scenes:
        season = sc["date"][:4]
        if per_season.get(season, 0) >= per_year:
            continue
        stack = stacks.get(sc["id"])
        if stack is None:
            continue
        if stack.valid.sum() < 0.85 * stack.inside.sum():
            continue
        if ref is not None and stack.bands["red"].shape != ref.bands["red"].shape:
            continue
        ndvi = indices.compute("ndvi", stack.bands)
        mean = float(ndvi[stack.valid].mean())
        if mean < MIN_SCENE_NDVI:
            continue
        ref = ref or stack
        arrays.append((ndvi, stack.valid))
        per_season[season] = per_season.get(season, 0) + 1
        used.append({"id": sc["id"], "date": sc["date"], "cloud_cover": sc["cloud_cover"], "mean_ndvi": round(mean, 3)})
    if not arrays:
        raise BadRequest("No clear scenes with vegetated crop cover were found for this field")
    pi, valid = productivity_index(arrays)
    valid &= ref.inside
    report(0.85)
    return pi, valid, ref, used


def build(geom4326, n_zones: int, method: str, years: int = 4, per_year: int = 2, max_cloud: float = 10,
          today: date | None = None, on_progress: "Callable[[float], None] | None" = None) -> dict[str, Any]:
    today = today or date.today()
    report = on_progress or (lambda _f: None)
    pi, valid, ref, used = _productivity_raster(geom4326, years, per_year, max_cloud, today, report)
    classes = classify(pi, valid, n_zones, method)
    zones = vectorize(classes, valid, ref.transform, ref.crs, ref.geom_proj, n_zones, pi)
    report(0.97)
    lo, hi = np.percentile(pi[valid], [2, 98])
    return {
        "scenes": used,
        "zones": zones,
        "png": indices.colorize(pi, valid, indices.RAMPS["productivity"], float(lo), float(hi)),
        "corners": indices.corners(ref.transform, pi.shape, ref.crs),
    }


MAX_ADAPTIVE_ZONES = 300


def _superpixel_labels(pi: np.ndarray, valid: np.ndarray, n_target: int, value_pull: float) -> np.ndarray:
    """Partitions the valid pixels into ~n_target compact regions: a light-weight SLIC-style superpixel pass
    (grid-seeded k-means over pixel position + productivity value, few iterations so clusters stay local to
    their seed). value_pull (0..1) trades regular grid-like cells (0) for cells that hug the productivity
    texture — crop rows, wet spots, headlands (1) — which is what "zone complexity" controls in the UI."""
    ys, xs = np.nonzero(valid)
    if xs.size < n_target * 4:
        raise BadRequest("Not enough valid pixels for this zone size — pick a larger zone size")
    h, w = valid.shape
    aspect = w / max(h, 1)
    ny = max(1, round(math.sqrt(n_target / aspect)))
    nx = max(1, round(n_target / ny))
    seed_ys = np.linspace(0, h - 1, ny + 2)[1:-1]
    seed_xs = np.linspace(0, w - 1, nx + 2)[1:-1]
    pts = np.stack([ys, xs], axis=1).astype(np.float64)
    vvals = pi[valid].astype(np.float64)
    centers = []
    for sy in seed_ys:
        for sx in seed_xs:
            d = (pts[:, 0] - sy) ** 2 + (pts[:, 1] - sx) ** 2
            centers.append(pts[np.argmin(d)])
    centers = np.array(centers, dtype=np.float64)
    k = len(centers)
    cvals = np.array([vvals[np.argmin((pts[:, 0] - c[0]) ** 2 + (pts[:, 1] - c[1]) ** 2)] for c in centers])
    spatial_scale = math.sqrt(h * w / max(k, 1))
    value_weight = max(value_pull, 0.02) * spatial_scale * 2.0
    labels = np.zeros(len(pts), dtype=np.int64)
    for _ in range(12):
        d2 = ((pts[:, None, 0] - centers[None, :, 0]) ** 2 + (pts[:, None, 1] - centers[None, :, 1]) ** 2
              + (value_weight * (vvals[:, None] - cvals[None, :])) ** 2)
        labels = np.argmin(d2, axis=1)
        for i in range(k):
            m = labels == i
            if m.any():
                centers[i] = pts[m].mean(0)
                cvals[i] = vvals[m].mean()
    out = np.zeros_like(pi, dtype=np.int32)
    out[ys, xs] = labels + 1
    return out


COMPLEXITY_WEIGHTS = {"low": 0.12, "medium": 0.4, "high": 0.85}


def adaptive_zones(geom4326, field_area_ha: float, zone_size_ha: float, complexity: str = "medium",
                    years: int = 3, per_year: int = 2, max_cloud: float = 15, today: date | None = None,
                    on_progress: "Callable[[float], None] | None" = None) -> dict[str, Any]:
    """Soil-sampling zones sized to a target hectare count, following the field's own productivity texture
    rather than fixed squares — each zone also gets a homogeneity score (how uniform it is internally)."""
    if not 0.5 <= zone_size_ha <= 50:
        raise BadRequest("zone_size_ha must be between 0.5 and 50")
    today = today or date.today()
    report = on_progress or (lambda _f: None)
    pi, valid, ref, used = _productivity_raster(geom4326, years, per_year, max_cloud, today, report)
    n_target = max(2, round(field_area_ha / zone_size_ha))
    if n_target > MAX_ADAPTIVE_ZONES:
        raise BadRequest(f"That zone size would need about {n_target} zones; raise it (max {MAX_ADAPTIVE_ZONES} zones per field)")
    labels = _superpixel_labels(pi, valid, n_target, COMPLEXITY_WEIGHTS.get(complexity, 0.4))
    n_actual = int(labels.max())
    zones = vectorize(labels, valid, ref.transform, ref.crs, ref.geom_proj, n_actual, pi, min_pixels=4)
    global_spread = float(np.percentile(pi[valid], 90) - np.percentile(pi[valid], 10)) or 1.0
    for z in zones:
        mask = (labels == z["zone_class"]) & valid
        zstd = float(pi[mask].std()) if mask.any() else 0.0
        z["homogeneity_pct"] = round(float(np.clip(100 * (1 - zstd / (0.5 * global_spread)), 0, 100)), 1)
    report(0.97)
    lo, hi = np.percentile(pi[valid], [2, 98])
    areas = [z["area_ha"] for z in zones]
    return {
        "scenes": used,
        "zones": zones,
        "png": indices.colorize(pi, valid, indices.RAMPS["productivity"], float(lo), float(hi)),
        "corners": indices.corners(ref.transform, pi.shape, ref.crs),
        "stats": {
            "count": len(zones),
            "avg_ha": round(sum(areas) / len(areas), 2) if areas else 0.0,
            "min_ha": round(min(areas), 2) if areas else 0.0,
            "max_ha": round(max(areas), 2) if areas else 0.0,
        },
    }

"""Productivity zones from a multi-season NDVI stack."""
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


def build(geom4326, n_zones: int, method: str, years: int = 4, per_year: int = 2, max_cloud: float = 10, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    scenes = pick_scenes(geom4326, years, per_year, max_cloud, today)
    if not scenes:
        raise BadRequest("No clear Sentinel-2 scenes found for this field")
    arrays, used = [], []
    per_season: dict[str, int] = {}
    ref = None
    for sc in scenes:
        season = sc["date"][:4]
        if per_season.get(season, 0) >= per_year:
            continue
        try:
            stack = indices.read_bands(sc, geom4326, ["nir", "red"])
        except Exception:  # noqa: BLE001 - skip unreadable scenes, others may succeed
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
    classes = classify(pi, valid, n_zones, method)
    zones = vectorize(classes, valid, ref.transform, ref.crs, ref.geom_proj, n_zones, pi)
    lo, hi = np.percentile(pi[valid], [2, 98])
    return {
        "scenes": used,
        "zones": zones,
        "png": indices.colorize(pi, valid, indices.RAMPS["productivity"], float(lo), float(hi)),
        "corners": indices.corners(ref.transform, pi.shape, ref.crs),
    }

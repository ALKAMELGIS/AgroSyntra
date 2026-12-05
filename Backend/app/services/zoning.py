"""Productivity zones from a multi-season vegetation-index stack.

Pipeline (algorithm ALGORITHM_VERSION):
  1. pick candidate Sentinel-2 L2A scenes inside each season's peak-biomass window (from the field's own crop
     seasons when known, else user months, else a latitude default) — or exactly the scenes the user chose;
  2. read bands, mask clouds/shadows (SCL), drop scenes that are mostly cloudy over the field or not vegetated;
  3. normalise every scene by its own field mean (removes crop/weather/date level differences);
  4. combine: equal weight per *season* (default) or per scene; a pixel needs a minimum share of observations;
  5. classify (quantile, k-means, Fisher-Jenks natural breaks, equal interval or custom thresholds);
  6. stability: classify each season's composite with the same breaks and measure how often a pixel keeps its class;
  7. vectorize into a *coverage* — zones never overlap and together cover the whole field boundary.

This is observed relative vegetation performance (a proxy for productivity potential), not measured yield.
"""

import math
import warnings
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

import numpy as np
import shapely
from rasterio.features import shapes, sieve
from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

from app.core.errors import BadRequest
from app.services import indices, sentinel
from app.services.geo import area_ha, project

ALGORITHM_VERSION = "2.0"
MIN_SCENE_NDVI = 0.3  # a scene is used only if the field is vegetated
METHODS = ("quantile", "kmeans", "jenks", "equal_interval", "custom")
ZONE_INDICES = ("ndvi", "ndre", "evi", "msavi", "gndvi")
STABLE_AGREEMENT = 2 / 3  # a pixel is "stable" when its season class matches the composite class this often


class JobCancelled(Exception):
    """Raised from a progress callback when the user cancelled the job."""


# ------------------------------------------------------------------ classification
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


def jenks_breaks(values: np.ndarray, k: int, sample: int = 1200) -> np.ndarray:
    """Fisher-Jenks natural breaks (exact DP on a deterministic sorted sample). Returns k-1 inner breaks."""
    v = np.sort(values.astype(np.float64))
    if v.size > sample:
        v = v[np.linspace(0, v.size - 1, sample).astype(int)]
    n = v.size
    s1 = np.concatenate([[0.0], np.cumsum(v)])
    s2 = np.concatenate([[0.0], np.cumsum(v * v)])

    def ssd(i0: np.ndarray, i1: int) -> np.ndarray:  # sum of squared deviations of v[i0:i1]
        cnt = i1 - i0
        s = s1[i1] - s1[i0]
        return (s2[i1] - s2[i0]) - s * s / np.maximum(cnt, 1)

    cost = np.full((k + 1, n + 1), np.inf)
    back = np.zeros((k + 1, n + 1), dtype=np.int64)
    ii = np.arange(1, n + 1)
    cost[1, 1:] = s2[ii] - s1[ii] ** 2 / ii
    for j in range(2, k + 1):
        for i in range(j, n + 1):
            m = np.arange(j - 1, i)  # last class is v[m:i]
            c = cost[j - 1, m] + ssd(m, i)
            a = int(np.argmin(c))
            cost[j, i], back[j, i] = c[a], m[a]
    cuts, i = [], n
    for j in range(k, 1, -1):
        m = back[j, i]
        cuts.append(m)
        i = m
    cuts = sorted(cuts)
    return np.array([(v[c - 1] + v[c]) / 2 for c in cuts])


def breaks_for(v: np.ndarray, n: int, method: str, custom: list[float] | None = None) -> np.ndarray:
    if method == "kmeans":
        c = kmeans_1d(v, n)
        return (c[:-1] + c[1:]) / 2
    if method == "quantile":
        return np.quantile(v, np.linspace(0, 1, n + 1)[1:-1])
    if method == "jenks":
        return jenks_breaks(v, n)
    if method == "equal_interval":
        lo, hi = np.percentile(v, [1, 99])
        return np.linspace(lo, hi, n + 1)[1:-1]
    if method == "custom":
        if not custom or len(custom) != n - 1:
            raise BadRequest(f"Custom classification needs exactly {n - 1} thresholds")
        b = np.array(custom, dtype=np.float64)
        if np.any(np.diff(b) <= 0):
            raise BadRequest("Custom thresholds must be strictly increasing")
        return b
    raise BadRequest(f"method must be one of {', '.join(METHODS)}")


def classify(values: np.ndarray, valid: np.ndarray, n: int, method: str, custom: list[float] | None = None, breaks: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Returns (int32 class raster 1..n with 0 = no data, the breaks used)."""
    if not 2 <= n <= 7:
        raise BadRequest("Zones must be between 2 and 7")
    v = values[valid]
    if v.size < n * 10:
        raise BadRequest("Not enough valid pixels to build zones")
    b = breaks if breaks is not None else breaks_for(v, n, method, custom)
    classes = (np.digitize(values, b) + 1).astype(np.int32)
    classes[~valid] = 0
    return classes, b


# ------------------------------------------------------------------ vectorization
def _polys(g) -> list[Polygon]:
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    return [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon) and not p.is_empty]


def make_coverage(parts: list[tuple[int, Any]], boundary, tolerance: float = 5.0) -> list[tuple[int, MultiPolygon]]:
    """(class, geometry) parts in a metric CRS → a gap-free, overlap-free coverage of `boundary`.

    Simplification is done on the shared edges (shapely.coverage_simplify) so neighbours stay matched; anything of
    the boundary not covered (edge pixels, cloud holes, sieved slivers) is given to the neighbour it shares the
    longest edge with."""
    parts = [(c, g.buffer(0)) for c, g in parts if not g.is_empty]
    if not parts:
        return []
    geoms = shapely.coverage_simplify([g for _, g in parts], tolerance) if tolerance > 0 else [g for _, g in parts]
    clipped: list[tuple[int, Any]] = []
    taken = None
    for (c, _), g in zip(parts, geoms, strict=True):
        g = g.buffer(0).intersection(boundary)
        if taken is not None:
            g = g.difference(taken)
        if g.is_empty:
            continue
        clipped.append((c, g))
        taken = g if taken is None else taken.union(g)
    if not clipped:
        return []
    rest = boundary.difference(taken)
    geoms_out = [g for _, g in clipped]
    edges = [g.boundary for g in geoms_out]
    tree = shapely.STRtree(edges)
    extra: dict[int, list] = {}
    for hole in _polys(rest):
        if hole.area < 1e-6:
            continue
        ring = hole.boundary.buffer(0.05)  # small geometry: cheap; matches edges that coincide up to float noise
        cand = tree.query(ring)
        best, best_len = None, 0.0
        for i in cand:
            shared = edges[i].intersection(ring).length
            if shared > best_len:
                best, best_len = int(i), shared
        if best is None:  # isolated island (e.g. a fully clouded patch): nearest zone
            best = int(np.argmin([g.distance(hole) for g in geoms_out]))
        extra.setdefault(best, []).append(hole)
    for i, holes in extra.items():
        geoms_out[i] = unary_union([geoms_out[i], *holes])
    out = []
    for (c, _), g in zip(clipped, geoms_out, strict=True):
        polys = [p for p in _polys(g.buffer(0)) if p.area > 0.5]
        if polys:
            out.append((c, MultiPolygon(polys)))
    return out


def vectorize(
    classes: np.ndarray, valid: np.ndarray, transform, crs, field_proj, n: int, values: np.ndarray, min_pixels: int = 30, stable: np.ndarray | None = None, tolerance: float = 5.0
) -> list[dict[str, Any]]:
    smoothed = sieve(classes, size=min_pixels, mask=valid, connectivity=8).astype(np.int32)
    smoothed[~valid] = 0
    by_class: dict[int, list] = {}
    for geom, val in shapes(smoothed, mask=valid & (smoothed > 0), transform=transform, connectivity=8):
        by_class.setdefault(int(val), []).append(shape(geom))
    parts = [(cls, unary_union(by_class[cls])) for cls in range(1, n + 1) if by_class.get(cls)]
    coverage = make_coverage(parts, field_proj, tolerance)
    field_mean = float(values[valid].mean()) if valid.any() else 0.0
    zones = []
    for cls, mp_proj in coverage:
        mp = project(mp_proj, crs, "EPSG:4326")
        if isinstance(mp, Polygon):
            mp = MultiPolygon([mp])
        mask = (smoothed == cls) & valid
        mean = float(values[mask].mean()) if mask.any() else None
        z = {
            "zone_class": cls,
            "geom": mp,
            "area_ha": round(area_ha(mp), 4),
            "mean_value": round(mean, 4) if mean is not None else None,
            "rel_pct": round((mean / field_mean - 1) * 100, 1) if mean is not None and field_mean else None,
        }
        if stable is not None and mask.any():
            z["stable_pct"] = round(float(stable[mask].mean()) * 100, 1)
        zones.append(z)
    return zones


# ------------------------------------------------------------------ scene selection
def _wrap_window(y: int, m1: int, m2: int) -> tuple[date, date]:
    """Window m1..m2 that ends in year y (wraps over new year when m1 > m2)."""
    start = date(y - 1 if m1 > m2 else y, m1, 1)
    end = date(y + (m2 == 12), m2 % 12 + 1, 1) - timedelta(days=1)
    return start, end


def default_months(lat: float) -> tuple[int, int]:
    """Peak-biomass months by climate band. Middle latitudes of the northern hemisphere grow spring/summer crops;
    the subtropical/arid belt (Gulf, North Africa, Levant, India's rabi) peaks in winter; the south flips."""
    if lat >= 35:
        return 5, 8
    if lat >= 15:
        return 12, 3
    if lat >= 0:
        return 8, 10
    return 11, 2


def _shift_years(d: date, years: int) -> date:
    try:
        return d.replace(year=d.year + years)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year + years, day=28)


def season_windows(lat: float, years: int, today: date, months: tuple[int, int] | None = None, crop_windows: list[tuple[date, date]] | None = None) -> list[tuple[date, date]]:
    """The `years` most recent peak-growth windows, one per season.

    Recorded crop seasons (sowing→harvest) are used for the seasons they cover; earlier seasons without a record reuse
    the calendar of the most recent recorded crop (same months, earlier years). Without crop records: explicit months,
    else a latitude default."""
    out: list[tuple[date, date]] = []
    if crop_windows:
        recorded = []
        for s, e in sorted(crop_windows):
            s2 = s + timedelta(days=max(20, (e - s).days // 4))  # skip emergence: bare soil dominates early
            if s2 < today and e > s2:
                recorded.append((s2, min(e, today)))
        if recorded:
            ref_s, ref_e = recorded[-1]
            full_e = max(ref_e, ref_s + timedelta(days=30))
            for k in range(years + 1, 0, -1):  # project the latest crop calendar backwards, year by year
                ps, pe = _shift_years(ref_s, -k), _shift_years(full_e, -k)
                if not any(rs <= pe and ps <= re for rs, re in recorded):
                    out.append((ps, pe))
            out = sorted(out + recorded)
            return out[-years:]
    m1, m2 = months or default_months(lat)
    for y in range(today.year - years, today.year + 2):
        s, e = _wrap_window(y, m1, m2)
        if s < today:
            out.append((s, min(e, today)))
    return out[-years:]


def pick_scenes(geom4326, windows: list[tuple[date, date]], per_year: int, max_cloud: float) -> tuple[list[dict], int]:
    """Over-selects clear candidates per window on the field's dominant MGRS tile. Returns (candidates, windows with data)."""
    by_window: list[list[dict]] = []
    tiles: dict[str, int] = {}
    for s, e in windows:
        cands = sentinel.search_scenes(geom4326, s, e, max_cloud=max_cloud, limit=40)
        for c in cands:
            tiles[c.get("mgrs_tile") or ""] = tiles.get(c.get("mgrs_tile") or "", 0) + 1
        by_window.append(cands)
    tile = max(tiles, key=tiles.get) if tiles else None
    chosen: list[dict] = []
    available = 0
    for wi, cands in enumerate(by_window):
        cands = [c for c in cands if (c.get("mgrs_tile") or "") == tile]
        if cands:
            available += 1
        cands.sort(key=lambda c: c["cloud_cover"] if c["cloud_cover"] is not None else 100)
        for c in cands[: per_year * 3]:  # over-select: some will be cloudy over the field or not yet vegetated
            chosen.append({**c, "season": wi})
    return chosen, available


def _read_scene(sc: dict, geom4326, bands: list[str]) -> tuple[str, Any]:
    """Fetch+decode one scene's bands off the main thread (GDAL HTTP reads release the GIL)."""
    try:
        return sc["id"], indices.read_bands(sc, geom4326, bands)
    except Exception:  # noqa: BLE001 - skip unreadable scenes, others may succeed
        return sc["id"], None


# ------------------------------------------------------------------ composite
@dataclass
class ZoneConfig:
    n_zones: int = 3
    method: str = "quantile"
    index: str = "ndvi"
    years: int = 4
    per_year: int = 2
    max_cloud: float = 10
    min_obs_fraction: float = 0.5
    weighting: str = "season"  # season | scene
    months: tuple[int, int] | None = None
    custom_breaks: list[float] | None = None
    scene_ids: list[str] | None = None
    crop_windows: list[tuple[date, date]] = field(default_factory=list)


@dataclass
class Composite:
    pi: np.ndarray
    valid: np.ndarray
    ref: Any
    used: list[dict]
    candidates: list[dict]
    season_stacks: list[tuple[np.ndarray, np.ndarray]]
    seasons_available: int
    season_labels: list[str] = field(default_factory=list)


def productivity_index(stacks: list[tuple[np.ndarray, np.ndarray]], min_obs_fraction: float = 0.5, groups: list[int] | None = None, kept: list[int] | None = None) -> tuple[np.ndarray, np.ndarray, list[tuple[np.ndarray, np.ndarray]]]:
    """Each element: (index, valid). Normalises each scene by its field mean; averages per group (season) first when
    `groups` is given so every season weighs the same however many clear scenes it had. Returns
    (composite, valid, per-group composites). `kept`, when given, receives the group of each per-group composite (a group
    whose scenes were all unusable has none, so the list can be shorter than the groups)."""
    shape0 = stacks[0][0].shape
    groups = groups if groups is not None else list(range(len(stacks)))
    per_group: dict[int, list[np.ndarray]] = {}
    for (vals, valid), g in zip(stacks, groups, strict=True):
        if vals.shape != shape0 or not valid.any():
            continue
        m = float(vals[valid].mean())
        if m <= 0:
            continue
        norm = np.full(shape0, np.nan, dtype=np.float64)
        norm[valid] = np.clip(vals[valid] / m, 0.3, 1.7)
        per_group.setdefault(g, []).append(norm)
    if not per_group:
        raise BadRequest("No clear scenes with vegetated crop cover were found for this field")
    season_composites = []
    if kept is not None:
        kept[:] = sorted(per_group)
    for g in sorted(per_group):
        arr = np.stack(per_group[g])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)  # all-NaN pixels (never observed) are expected
            comp = np.nanmean(arr, axis=0)
        season_composites.append((comp, np.isfinite(comp)))
    n_scenes = sum(len(v) for v in per_group.values())
    scene_count = sum(np.isfinite(a).astype(np.int32) for v in per_group.values() for a in v)
    need = max(1, int(math.ceil(n_scenes * min_obs_fraction)))
    stack = np.stack([c for c, _ in season_composites])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        pi = np.nanmean(stack, axis=0)
    valid = (scene_count >= need) & np.isfinite(pi)
    pi = np.where(valid, pi, 0).astype(np.float32)
    return pi, valid, [(np.where(v, c, 0).astype(np.float32), v & valid) for c, v in season_composites]


def build_composite(geom4326, cfg: ZoneConfig, today: date, report: "Callable[[float], None]") -> Composite:
    if cfg.index not in ZONE_INDICES:
        raise BadRequest(f"index must be one of {', '.join(ZONE_INDICES)}")
    windows = season_windows(geom4326.centroid.y, cfg.years, today, cfg.months, cfg.crop_windows)
    if cfg.scene_ids:
        scenes = []
        for sid in dict.fromkeys(cfg.scene_ids):
            sc = sentinel.get_scene(sid)
            wi = next((i for i, (s, e) in enumerate(windows) if s.isoformat() <= sc["date"] <= e.isoformat()), None)
            scenes.append({**sc, "season": wi if wi is not None else sc["date"][:4]})
        available = len({s["season"] for s in scenes})
        per_season_cap = 10**6  # the user picked them: use them all
    else:
        scenes, available = pick_scenes(geom4326, windows, cfg.per_year, cfg.max_cloud)
        per_season_cap = cfg.per_year
    report(0.1)
    if not scenes:
        raise BadRequest("No clear Sentinel-2 scenes found for this field in the selected seasons")

    bands = sorted({*indices.INDEX_BANDS[cfg.index], "nir", "red"})
    stacks: dict[str, Any] = {}
    with ThreadPoolExecutor(max_workers=min(8, len(scenes))) as pool:
        n = len(scenes)
        for i, (sid, stack) in enumerate(pool.map(lambda sc: _read_scene(sc, geom4326, bands), scenes)):
            stacks[sid] = stack
            report(0.1 + 0.7 * (i + 1) / n)

    arrays, groups, used, candidates = [], [], [], []
    per_season: dict[Any, int] = {}
    ref = None
    for sc in sorted(scenes, key=lambda s: (str(s["season"]), s["cloud_cover"] if s["cloud_cover"] is not None else 100)):
        rec = {"id": sc["id"], "date": sc["date"], "cloud_cover": sc["cloud_cover"], "thumbnail": sc.get("thumbnail")}
        stack = stacks.get(sc["id"])
        reason = None
        if per_season.get(sc["season"], 0) >= per_season_cap:
            reason = "season_full"
        elif stack is None:
            reason = "unreadable"
        elif stack.valid.sum() < 0.85 * max(stack.inside.sum(), 1):
            reason = "cloudy_over_field"
        elif ref is not None and stack.bands["red"].shape != ref.bands["red"].shape:
            reason = "grid_mismatch"
        if reason is None:
            ndvi = indices.compute("ndvi", stack.bands)
            mean_ndvi = float(ndvi[stack.valid].mean())
            rec["mean_ndvi"] = round(mean_ndvi, 3)
            if mean_ndvi < MIN_SCENE_NDVI:
                reason = "not_vegetated"
        if reason:
            candidates.append({**rec, "status": "skipped", "reason": reason})
            continue
        ref = ref or stack
        vals = ndvi if cfg.index == "ndvi" else indices.compute(cfg.index, stack.bands)
        arrays.append((vals, stack.valid))
        groups.append(sc["season"] if cfg.weighting == "season" else len(groups))
        per_season[sc["season"]] = per_season.get(sc["season"], 0) + 1
        rec["mean_index"] = round(float(vals[stack.valid].mean()), 3)
        used.append(rec)
        candidates.append({**rec, "status": "used"})
    if not arrays:
        raise BadRequest("No clear scenes with vegetated crop cover were found for this field")
    group_ids = {g: i for i, g in enumerate(dict.fromkeys(map(str, groups)))}
    kept: list[int] = []
    pi, valid, season_stacks = productivity_index(arrays, cfg.min_obs_fraction, [group_ids[str(g)] for g in groups], kept)
    valid &= ref.inside
    keys = list(group_ids)
    season_keys = [keys[i] for i in kept]
    if cfg.weighting != "season":  # stability is always judged per season
        seasons = [str(s["season"]) for s in scenes if any(u["id"] == s["id"] for u in used)]
        sid = {g: i for i, g in enumerate(dict.fromkeys(seasons))}
        _, _, season_stacks = productivity_index(arrays, cfg.min_obs_fraction, [sid[s] for s in seasons], kept)
        keys = list(sid)
        season_keys = [keys[i] for i in kept]  # one label per season composite, in the same order
    season_of = {sc["id"]: str(sc["season"]) for sc in scenes}
    labels = [season_label([u["date"] for u in used if season_of.get(u["id"]) == k]) for k in season_keys]
    report(0.85)
    return Composite(pi, valid, ref, used, candidates, season_stacks, available, labels)


def season_label(dates: list[str]) -> str:
    """ "2025" for a season inside one year, "2024/25" across a new year."""
    ys = sorted({str(d)[:4] for d in dates})
    if not ys:
        return ""
    return ys[0] if len(ys) == 1 else f"{ys[0]}/{ys[-1][2:]}"


PART_CODE = {"high": 1, "mid": 2, "low": 3, "varies": 4}


def zone_grid(
    classes: np.ndarray, valid: np.ndarray, n_zones: int, transform, stable: np.ndarray | None = None, season_stacks=None, breaks: np.ndarray | None = None, season_labels: list[str] | None = None
) -> dict[str, Any]:
    """What the report needs to show *where* on the map, pixel by pixel (drawn in the browser over the map's corners):
    the zone of each pixel (0 = outside), its stability part (1 strong every season, 2 average every season, 3 weak every
    season, 4 changes between seasons) and its zone in each season. uint8 rows, base64."""
    import base64

    def b64(a: np.ndarray) -> str:
        return base64.b64encode(np.ascontiguousarray(a, dtype=np.uint8).tobytes()).decode()

    cls = np.where(valid, classes, 0).astype(np.uint8)
    out: dict[str, Any] = {"w": int(cls.shape[1]), "h": int(cls.shape[0]), "n_zones": int(n_zones), "pixel_ha": round(abs(transform.a * transform.e) / 10_000, 6), "classes": b64(cls)}
    if stable is not None:
        mid = (n_zones + 1) / 2
        part = np.zeros(cls.shape, dtype=np.uint8)
        part[valid & stable & (classes > mid)] = PART_CODE["high"]
        part[valid & stable & (classes == mid)] = PART_CODE["mid"]
        part[valid & stable & (classes < mid)] = PART_CODE["low"]
        part[valid & ~stable] = PART_CODE["varies"]
        out["parts"] = b64(part)
    if season_stacks and breaks is not None:
        out["seasons"] = []
        for i, (comp, v) in enumerate(season_stacks):
            sc = np.where(v & valid, np.digitize(comp, breaks) + 1, 0)
            out["seasons"].append({"label": (season_labels or [])[i] if i < len(season_labels or []) else str(i + 1), "classes": b64(sc)})
    return out


def stability(classes: np.ndarray, valid: np.ndarray, season_stacks, breaks: np.ndarray) -> np.ndarray | None:
    """Boolean raster: pixel's class held in ≥ STABLE_AGREEMENT of the seasons that observed it (None if < 2 seasons)."""
    if len(season_stacks) < 2:
        return None
    agree = np.zeros(classes.shape, dtype=np.int32)
    seen = np.zeros(classes.shape, dtype=np.int32)
    for comp, v in season_stacks:
        sc = np.digitize(comp, breaks) + 1
        m = v & valid
        agree += (m & (sc == classes)).astype(np.int32)
        seen += m.astype(np.int32)
    return (seen >= 2) & (agree >= np.ceil(seen * STABLE_AGREEMENT)) & valid


def build(
    geom4326,
    n_zones: int = 3,
    method: str = "quantile",
    years: int = 4,
    per_year: int = 2,
    max_cloud: float = 10,
    today: date | None = None,
    on_progress: "Callable[[float], None] | None" = None,
    cfg: ZoneConfig | None = None,
) -> dict[str, Any]:
    cfg = cfg or ZoneConfig(n_zones=n_zones, method=method, years=years, per_year=per_year, max_cloud=max_cloud)
    today = today or date.today()
    report = on_progress or (lambda _f: None)
    c = build_composite(geom4326, cfg, today, report)
    classes, brk = classify(c.pi, c.valid, cfg.n_zones, cfg.method, cfg.custom_breaks)
    stable = stability(classes, c.valid, c.season_stacks, brk)
    zones = vectorize(classes, c.valid, c.ref.transform, c.ref.crs, c.ref.geom_proj, cfg.n_zones, c.pi, stable=stable)
    report(0.97)
    lo, hi = np.percentile(c.pi[c.valid], [2, 98])
    inside = int(c.ref.inside.sum())
    stats = {
        "field_area_ha": round(area_ha(project(c.ref.geom_proj, c.ref.crs, "EPSG:4326")), 4),
        "valid_pct": round(100 * int(c.valid.sum()) / max(inside, 1), 1),
        "stable_pct": round(100 * float(stable[c.valid].mean()), 1) if stable is not None else None,
        "seasons_used": len(c.season_stacks),
        "seasons_available": c.seasons_available,
        "scenes_used": len(c.used),
        "breaks": [round(float(b), 4) for b in brk],
        "candidates": c.candidates,
    }
    return {
        "scenes": c.used,
        "zones": zones,
        "stats": stats,
        "png": indices.colorize(c.pi, c.valid, indices.RAMPS["productivity"], float(lo), float(hi)),
        "corners": indices.corners(c.ref.transform, c.pi.shape, c.ref.crs),
        "grid": zone_grid(classes, c.valid, cfg.n_zones, c.ref.transform, stable, c.season_stacks, brk, c.season_labels),
    }


def build_single(geom4326, scene: dict, index: str, n_zones: int, method: str, custom: list[float] | None = None) -> dict[str, Any]:
    """Zones from ONE acquisition (current vegetation status, e.g. for an in-season N top-dress). Not productivity."""
    if index not in indices.INDEX_DEFS:
        raise BadRequest(f"Unknown index '{index}'")
    stack = indices.read_bands_cached(scene, geom4326, list(indices.INDEX_BANDS[index]))
    if stack.valid.sum() < 0.7 * max(stack.inside.sum(), 1):
        raise BadRequest("This scene is too cloudy over the field (less than 70% clear)")
    vals = indices.compute(index, stack.bands)
    classes, brk = classify(vals, stack.valid, n_zones, method, custom)
    zones = vectorize(classes, stack.valid, stack.transform, stack.crs, stack.geom_proj, n_zones, vals)
    lo, hi = indices.render_range(index, vals, stack.valid, "relative")
    return {
        "scenes": [{"id": scene["id"], "date": scene["date"], "cloud_cover": scene.get("cloud_cover"), "mean_index": round(float(vals[stack.valid].mean()), 3)}],
        "zones": zones,
        "stats": {"valid_pct": round(100 * int(stack.valid.sum()) / max(int(stack.inside.sum()), 1), 1), "breaks": [round(float(b), 4) for b in brk], "seasons_used": 1, "scenes_used": 1},
        "png": indices.colorize(vals, stack.valid, indices.RAMPS[indices.INDEX_DEFS[index]["ramp"]], lo, hi),
        "corners": indices.corners(stack.transform, vals.shape, stack.crs),
        "grid": zone_grid(classes, stack.valid, n_zones, stack.transform),
    }


# ------------------------------------------------------------------ adaptive soil-sampling zones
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
        d2 = (pts[:, None, 0] - centers[None, :, 0]) ** 2 + (pts[:, None, 1] - centers[None, :, 1]) ** 2 + (value_weight * (vvals[:, None] - cvals[None, :])) ** 2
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

# natural zones: how much the productivity is smoothed first (pixels) and how many value bands it is cut into
NATURAL_SETTINGS = {"low": (3, 3), "medium": (2, 4), "high": (1, 5)}


def _box_blur(a: np.ndarray, valid: np.ndarray, r: int) -> np.ndarray:
    """Mean over a (2r+1)² window, counting only valid pixels (summed-area tables, no SciPy)."""
    if r <= 0:
        return a.copy()
    v = np.where(valid, a, 0.0).astype(np.float64)
    c = valid.astype(np.float64)
    def win(x: np.ndarray) -> np.ndarray:
        p = np.pad(x, r + 1, mode="constant")
        s = p.cumsum(0).cumsum(1)
        n = 2 * r + 1
        return s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]
    num, den = win(v), win(c)
    h, w = a.shape
    num, den = num[:h, :w], den[:h, :w]
    return np.where(den > 0, num / np.maximum(den, 1), 0.0)


def _components(classes: np.ndarray, valid: np.ndarray) -> tuple[np.ndarray, int]:
    """4-connected regions of equal class (flood fill)."""
    h, w = classes.shape
    lab = np.zeros((h, w), dtype=np.int32)
    n = 0
    for y0, x0 in zip(*np.nonzero(valid), strict=True):
        if lab[y0, x0]:
            continue
        n += 1
        c = classes[y0, x0]
        lab[y0, x0] = n
        stack = [(y0, x0)]
        while stack:
            y, x = stack.pop()
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h and 0 <= xx < w and valid[yy, xx] and not lab[yy, xx] and classes[yy, xx] == c:
                    lab[yy, xx] = n
                    stack.append((yy, xx))
    return lab, n


def _split(ys: np.ndarray, xs: np.ndarray, k: int) -> np.ndarray:
    """Cuts one patch into k parts by position (k-means seeded far apart), so a large patch becomes k zones of similar size."""
    pts = np.stack([ys, xs], 1).astype(np.float64)
    cen = [pts[np.argmin(((pts - pts.mean(0)) ** 2).sum(1))]]
    for _ in range(1, k):
        d = np.min([((pts - c) ** 2).sum(1) for c in cen], axis=0)
        cen.append(pts[int(np.argmax(d))])
    cen = np.array(cen)
    lab = np.zeros(len(pts), dtype=np.int64)
    for _ in range(15):
        lab = np.argmin(((pts[:, None, :] - cen[None]) ** 2).sum(2), 1)
        for i in range(k):
            m = lab == i
            if m.any():
                cen[i] = pts[m].mean(0)
    return lab


def _natural_labels(pi: np.ndarray, valid: np.ndarray, n_target: int, complexity: str) -> np.ndarray:
    """Zones that follow the field itself: the productivity is cut into a few value bands, every connected patch of a
    band is a zone, patches much larger than the target size are split, and slivers join the neighbour they touch most.
    Shapes come from the data (wet corners, sandy streaks, headlands), not from a grid."""
    ys, xs = np.nonzero(valid)
    if xs.size < n_target * 4:
        raise BadRequest("Not enough valid pixels for this zone size — pick a larger zone size")
    radius, bands = NATURAL_SETTINGS.get(complexity, NATURAL_SETTINGS["medium"])
    sm = _box_blur(pi.astype(np.float64), valid, radius)
    edges = np.quantile(sm[valid], np.linspace(0, 1, bands + 1)[1:-1])
    classes = np.where(valid, np.searchsorted(edges, sm) + 1, 0).astype(np.int32)
    comp, n = _components(classes, valid)
    target = xs.size / n_target
    out = np.zeros_like(comp)
    nxt = 0
    for i in range(1, n + 1):
        cy, cx = np.nonzero(comp == i)
        k = max(1, round(cy.size / target))
        parts = _split(cy, cx, k) if k > 1 else np.zeros(cy.size, dtype=np.int64)
        out[cy, cx] = parts + nxt + 1
        nxt += k
    # slivers (under a third of the target size) join the neighbour they share the longest edge with
    h, w = out.shape
    for _ in range(3):
        ids, counts = np.unique(out[valid], return_counts=True)
        small = [int(z) for z, c in zip(ids, counts, strict=True) if c < target / 3]
        if not small:
            break
        for z in small:
            zy, zx = np.nonzero(out == z)
            if not zy.size:
                continue
            nb: dict[int, int] = {}
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                yy, xx = np.clip(zy + dy, 0, h - 1), np.clip(zx + dx, 0, w - 1)
                for v in out[yy, xx]:
                    if v and v != z:
                        nb[int(v)] = nb.get(int(v), 0) + 1
            if nb:
                out[zy, zx] = max(nb, key=nb.get)
    # renumber 1..N, ordered top-left to bottom-right so sample numbers read across the field
    ids = [int(z) for z in np.unique(out[valid]) if z]
    order = sorted(ids, key=lambda z: tuple(np.round(np.argwhere(out == z).mean(0) / max(h, w) * 8)))
    final = np.zeros_like(out)
    for j, z in enumerate(order, 1):
        final[out == z] = j
    return final


def adaptive_zones(
    geom4326,
    field_area_ha: float,
    zone_size_ha: float,
    complexity: str = "medium",
    years: int = 3,
    per_year: int = 2,
    max_cloud: float = 15,
    today: date | None = None,
    on_progress: "Callable[[float], None] | None" = None,
    crop_windows: list[tuple[date, date]] | None = None,
    shape: str = "natural",
) -> dict[str, Any]:
    """Soil-sampling zones sized to a target hectare count, following the field's own productivity texture
    rather than fixed squares — each zone also gets a homogeneity score (how uniform it is internally)."""
    if not 0.5 <= zone_size_ha <= 50:
        raise BadRequest("zone_size_ha must be between 0.5 and 50")
    today = today or date.today()
    report = on_progress or (lambda _f: None)
    cfg = ZoneConfig(years=years, per_year=per_year, max_cloud=max_cloud, crop_windows=crop_windows or [])
    c = build_composite(geom4326, cfg, today, report)
    pi, valid, ref = c.pi, c.valid, c.ref
    n_target = max(2, round(field_area_ha / zone_size_ha))
    if n_target > MAX_ADAPTIVE_ZONES:
        raise BadRequest(f"That zone size would need about {n_target} zones; raise it (max {MAX_ADAPTIVE_ZONES} zones per field)")
    if shape == "compact":
        labels = _superpixel_labels(pi, valid, n_target, COMPLEXITY_WEIGHTS.get(complexity, 0.4))
    else:
        labels = _natural_labels(pi, valid, n_target, complexity)
    n_actual = int(labels.max())
    zones = vectorize(labels, valid, ref.transform, ref.crs, ref.geom_proj, n_actual, pi, min_pixels=4, tolerance=2.0)
    global_spread = float(np.percentile(pi[valid], 90) - np.percentile(pi[valid], 10)) or 1.0
    for z in zones:
        mask = (labels == z["zone_class"]) & valid
        zstd = float(pi[mask].std()) if mask.any() else 0.0
        z["homogeneity_pct"] = round(float(np.clip(100 * (1 - zstd / (0.5 * global_spread)), 0, 100)), 1)
    report(0.97)
    lo, hi = np.percentile(pi[valid], [2, 98])
    areas = [z["area_ha"] for z in zones]
    return {
        "scenes": c.used,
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

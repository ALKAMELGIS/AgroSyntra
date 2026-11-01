"""One-click field boundary detection (OneSoil-style "click on the field").

Around the clicked point we read a ~1.6 km window of the clearest recent Sentinel-2 scenes, describe each pixel by its
NDVI over those dates (crop fields behave uniformly through the season, their neighbours don't), grow a region from
the click across similar pixels, stop at strong edges, clean it and turn it into a polygon.
"""
from __future__ import annotations

from collections import deque
from datetime import date, timedelta

import numpy as np
import shapely
from rasterio.features import shapes, sieve
from shapely.geometry import Point, box, shape

from app.core.errors import BadRequest, UpstreamError
from app.services import geo, indices, sentinel

WINDOW_M = 1600
MAX_HA = 600


def _features(stacks) -> tuple[np.ndarray, np.ndarray]:
    feats, valid = [], None
    for st in stacks:
        b = st.bands
        with np.errstate(divide="ignore", invalid="ignore"):
            ndvi = np.nan_to_num((b["nir"] - b["red"]) / (b["nir"] + b["red"]), nan=0.0)
        feats.append(ndvi)
        v = st.valid
        valid = v if valid is None else (valid & v)
    return np.stack(feats, axis=-1).astype(np.float32), valid


def _grow(f: np.ndarray, ok: np.ndarray, seed: tuple[int, int], tol: float) -> np.ndarray:
    h, w, _ = f.shape
    r0, c0 = seed
    win = f[max(0, r0 - 1): r0 + 2, max(0, c0 - 1): c0 + 2].reshape(-1, f.shape[2])
    mean = win.mean(axis=0)
    n = 1
    grad = np.zeros((h, w), np.float32)
    grad[:, 1:] = np.maximum(grad[:, 1:], np.abs(f[:, 1:] - f[:, :-1]).max(-1))
    grad[1:, :] = np.maximum(grad[1:, :], np.abs(f[1:] - f[:-1]).max(-1))
    edge = grad > max(tol * 1.6, 0.12)
    out = np.zeros((h, w), bool)
    out[r0, c0] = True
    q = deque([(r0, c0)])
    limit = int(MAX_HA * 100)
    while q:
        r, c = q.popleft()
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            rr, cc = r + dr, c + dc
            if 0 <= rr < h and 0 <= cc < w and not out[rr, cc] and ok[rr, cc] and not edge[rr, cc]:
                if np.abs(f[rr, cc] - mean).max() <= tol:
                    out[rr, cc] = True
                    n += 1
                    mean += (f[rr, cc] - mean) / n
                    q.append((rr, cc))
                    if n > limit:
                        raise BadRequest("The detected area is too large — zoom in and click inside one field, or draw it")
    return out


def _fill_holes(m: np.ndarray) -> np.ndarray:
    outside = np.zeros_like(m)
    inv = ~m
    q = deque()
    h, w = m.shape
    for r in range(h):
        for c in (0, w - 1):
            if inv[r, c] and not outside[r, c]:
                outside[r, c] = True
                q.append((r, c))
    for c in range(w):
        for r in (0, h - 1):
            if inv[r, c] and not outside[r, c]:
                outside[r, c] = True
                q.append((r, c))
    while q:
        r, c = q.popleft()
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            rr, cc = r + dr, c + dc
            if 0 <= rr < h and 0 <= cc < w and inv[rr, cc] and not outside[rr, cc]:
                outside[rr, cc] = True
                q.append((rr, cc))
    return ~outside


def detect(lon: float, lat: float, tol: float = 0.07) -> dict:
    pt = geo.point(lon, lat)
    p_utm, crs = geo.to_utm(pt)
    win_utm = box(p_utm.x - WINDOW_M / 2, p_utm.y - WINDOW_M / 2, p_utm.x + WINDOW_M / 2, p_utm.y + WINDOW_M / 2)
    win4326 = geo.project(win_utm, crs, "EPSG:4326")
    end = date.today()
    scenes = sentinel.search_scenes(win4326, end - timedelta(days=150), end, max_cloud=15, limit=40)
    if not scenes:
        raise UpstreamError("No clear Sentinel-2 image of this place in the last 5 months")
    picks = sorted(scenes, key=lambda s: (s.get("cloud_cover") or 100))[:6]
    picks = sorted(picks, key=lambda s: s["date"])
    # spread the dates over the season: first, middle and last of the clearest ones
    chosen = list({id(s): s for s in (picks[0], picks[len(picks) // 2], picks[-1])}.values())
    stacks = []
    for s in chosen:
        try:
            st = indices.read_bands(s, win4326, ["red", "nir"])
        except Exception:  # noqa: BLE001 - one bad scene: use the others
            continue
        if not stacks or st.bands["red"].shape == stacks[0].bands["red"].shape:
            stacks.append(st)
    if not stacks:
        raise UpstreamError("Could not read Sentinel-2 imagery for this place")
    f, ok = _features(stacks)
    st0 = stacks[0]
    inv = ~st0.transform
    c, r = inv * geo.project(pt, "EPSG:4326", st0.crs).coords[0]
    r, c = int(r), int(c)
    h, w = ok.shape
    if not (0 <= r < h and 0 <= c < w):
        raise BadRequest("Clicked point is outside the imagery")
    if not ok[r, c]:
        raise BadRequest("Clouds cover this spot in the recent images — try again later or draw the field")
    if float(f[r, c].mean()) < 0.12:
        raise BadRequest("No vegetation under the click (bare soil, road or water) — click inside a cropped field or draw it")
    grown = _grow(f, ok, (r, c), tol)
    m = _fill_holes(grown).astype(np.uint8)
    m = sieve(m, size=12, connectivity=4).astype(bool)
    if not m[r, c]:
        raise BadRequest("Could not separate this field from its surroundings — draw it instead")
    polys = [shape(g) for g, v in shapes(m.astype(np.uint8), mask=m, transform=st0.transform, connectivity=4) if v == 1]
    seed_xy = st0.transform * (c + 0.5, r + 0.5)
    poly = next((p for p in polys if p.contains(Point(seed_xy))), max(polys, key=lambda p: p.area))
    poly = poly.buffer(5, join_style="mitre").buffer(-5, join_style="mitre").simplify(6, preserve_topology=True)
    if poly.area / 10_000 < 0.3:
        raise BadRequest("The detected area is too small — click in the middle of the field")
    g4326 = shapely.make_valid(geo.project(poly, st0.crs, "EPSG:4326"))
    if g4326.geom_type == "GeometryCollection":
        g4326 = max((g for g in g4326.geoms if g.geom_type in ("Polygon", "MultiPolygon")), key=lambda g: g.area)
    if g4326.geom_type == "MultiPolygon":
        g4326 = max(g4326.geoms, key=lambda g: g.area)
    return {"geometry": shapely.geometry.mapping(g4326), "area_ha": round(poly.area / 10_000, 2),
            "scenes": [{"id": s["id"], "date": s["date"]} for s in chosen]}

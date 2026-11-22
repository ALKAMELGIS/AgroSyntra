"""Where to walk when an index dropped: the dropped pixels of two clear images grouped into places (connected areas),
the largest few as numbered points with their area, the pattern they make (outer edge, a strip, patches, the whole
field) and a small picture of the change for the scouting sheet. Pure numpy: no image library beyond Pillow."""

from __future__ import annotations

import io
from collections import deque

import numpy as np
from PIL import Image, ImageDraw

from app.services import geo

MAX_POINTS = 5
MIN_PX = 3  # a place smaller than 3 pixels (300 m² at 10 m) is noise


def components(mask: np.ndarray) -> list[np.ndarray]:
    """Connected areas (8-neighbour) of a boolean mask, largest first, as arrays of (row, col)."""
    seen = np.zeros_like(mask, dtype=bool)
    h, w = mask.shape
    out = []
    for r0, c0 in zip(*np.nonzero(mask), strict=True):
        if seen[r0, c0]:
            continue
        q, cells = deque([(r0, c0)]), []
        seen[r0, c0] = True
        while q:
            r, c = q.popleft()
            cells.append((r, c))
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    rr, cc = r + dr, c + dc
                    if 0 <= rr < h and 0 <= cc < w and mask[rr, cc] and not seen[rr, cc]:
                        seen[rr, cc] = True
                        q.append((rr, cc))
        out.append(np.array(cells))
    return sorted(out, key=len, reverse=True)


def _edge_band(inside: np.ndarray, width: int) -> np.ndarray:
    """Pixels of the field within `width` pixels of its boundary."""
    core = inside.copy()
    for _ in range(width):
        nxt = core.copy()
        nxt[1:, :] &= core[:-1, :]
        nxt[:-1, :] &= core[1:, :]
        nxt[:, 1:] &= core[:, :-1]
        nxt[:, :-1] &= core[:, 1:]
        core = nxt
    return inside & ~core


def pattern(drop: np.ndarray, inside: np.ndarray, comps: list[np.ndarray]) -> str:
    """whole | edge | strip | patches — what the shape of the drop says about its cause."""
    n_in, n = int(inside.sum()), int(drop.sum())
    if n_in and n / n_in >= 0.6:
        return "whole"
    if n and float((drop & _edge_band(inside, 4)).sum()) / n >= 0.6:
        return "edge"
    big = comps[0] if comps else None
    if big is not None and len(big) >= 15:
        cov = np.cov(big.T.astype(float))
        ev = np.sort(np.linalg.eigvalsh(cov))
        if ev[0] > 0 and ev[1] / ev[0] >= 9 and len(big) >= 0.5 * n:  # one long, thin place
            return "strip"
    return "patches"


def analyse(drop: np.ndarray, inside: np.ndarray, transform, crs) -> dict:
    comps = [c for c in components(drop) if len(c) >= MIN_PX]
    px_ha = abs(transform.a * transform.e) / 10_000
    # a large place (a long arc on the outer span, a wide strip) gets three stops along it instead of one
    places: list[np.ndarray] = []
    for c in comps[:MAX_POINTS]:
        if len(c) >= 60 and len(places) + 3 <= MAX_POINTS + 2:
            cy, cx = np.nonzero(inside)
            ang = np.arctan2(c[:, 0] - cy.mean(), c[:, 1] - cx.mean())
            order = c[np.argsort(ang)]
            places += [p for p in np.array_split(order, 3) if len(p)]
        else:
            places.append(c)
    pts = []
    for c in places[:MAX_POINTS]:
        r, col = np.median(c[:, 0]) + 0.5, np.median(c[:, 1]) + 0.5
        # the median cell that is itself in the place (a ring's median can fall in its hole)
        k = int(np.argmin((c[:, 0] - r) ** 2 + (c[:, 1] - col) ** 2))
        x, y = transform * (c[k, 1] + 0.5, c[k, 0] + 0.5)
        pt = geo.project(geo.point(0, 0).__class__(x, y), crs, "EPSG:4326")
        pts.append({"lat": round(pt.y, 6), "lon": round(pt.x, 6), "area_ha": round(len(c) * px_ha, 2), "row": int(c[k, 0]), "col": int(c[k, 1])})
    return {"points": pts, "pattern": pattern(drop, inside, comps), "places": len(comps)}


def change_png(drop: np.ndarray, inside: np.ndarray, points: list[dict], scale: int = 6) -> bytes:
    """The field in quiet green, the dropped pixels in red, numbered rings on the points to visit."""
    h, w = drop.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[inside] = (196, 222, 190, 255)
    rgba[drop & inside] = (217, 45, 32, 255)
    im = Image.fromarray(rgba, "RGBA").resize((w * scale, h * scale), Image.NEAREST)
    d = ImageDraw.Draw(im)
    for i, p in enumerate(points, 1):
        cx, cy = (p["col"] + 0.5) * scale, (p["row"] + 0.5) * scale
        rad = max(9, scale * 2)
        d.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=(255, 255, 255, 255), outline=(16, 24, 40, 255), width=2)
        d.text((cx, cy), str(i), fill=(16, 24, 40, 255), anchor="mm")
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()

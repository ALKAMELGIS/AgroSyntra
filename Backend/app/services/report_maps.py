"""Maps for the reports, from the same indices and zones the field page shows:
- index maps: the stored picture of each clear image (NDVI, NDMI, …), the latest and the one before it;
- the zone map, drawn from the zone polygons in one colour per class with its number;
- zone statistics: each zone's NDVI and NDMI in the latest clear image and the change since the one before
  (read from the Sentinel-2 scenes once, the pixels of each zone averaged).
Every piece is optional: a report without network or zones still renders with what it has."""

from __future__ import annotations

import io
import logging

import numpy as np
from PIL import Image, ImageDraw
from rasterio import features
from rasterio.transform import from_origin
from sqlalchemy import select

from app.models import Field, IndexObservation, ZoneMap
from app.services import geo, index_classes, indices, sentinel, storage

log = logging.getLogger(__name__)
ZONE_COLORS = {
    2: ["#D92D20", "#12B76A"],
    3: ["#D92D20", "#FDB022", "#12B76A"],
    4: ["#D92D20", "#F79009", "#A6D96A", "#039855"],
    5: ["#B42318", "#F79009", "#FDE272", "#66C61C", "#05603A"],
    6: ["#B42318", "#F04438", "#FDB022", "#A6D96A", "#32D583", "#05603A"],
}


def zone_color(k: int, n: int) -> str:
    """Class k of n (1 = lowest): red to green, the same order as the zone map's legend."""
    if n in ZONE_COLORS:
        return ZONE_COLORS[n][k - 1]
    ramp = indices.RAMPS["productivity"]
    return ramp[round((k - 1) * (len(ramp) - 1) / max(n - 1, 1))]


def _get(key: str | None) -> bytes | None:
    if not key:
        return None
    try:
        return storage.get(key)
    except Exception:  # noqa: BLE001
        return None


def index_maps(db, f: Field, which=("ndvi", "ndmi"), per_index: int = 2) -> dict[str, list[dict]]:
    """{index: [{date, png, mean, scene_id}, …]} newest first, clear images with a stored picture only."""
    out: dict[str, list[dict]] = {}
    for ix in which:
        rows = db.scalars(
            select(IndexObservation)
            .where(IndexObservation.field_id == f.id, IndexObservation.index == ix, IndexObservation.valid_fraction >= 0.6, IndexObservation.image_key.is_not(None))
            .order_by(IndexObservation.acquired_on.desc())
            .limit(per_index * 3)
        ).all()
        got = []
        for o in rows:
            png = _get(o.image_key)
            if png:
                got.append({"id": str(o.id), "date": o.acquired_on.isoformat(), "png": png, "mean": o.mean, "scene_id": o.scene_id, "legend": index_classes.legend_colors(ix)})
            if len(got) == per_index:
                break
        if got:
            out[ix] = got
    return out


def latest_zone_map(db, f: Field) -> ZoneMap | None:
    zms = db.scalars(select(ZoneMap).where(ZoneMap.field_id == f.id).order_by(ZoneMap.created_at.desc())).all()
    return next((z for z in zms if z.source == "productivity" and z.zones), None) or next((z for z in zms if z.zones), None)


def _zone_raster(zm: ZoneMap, transform, shape, crs) -> np.ndarray:
    shapes = []
    for z in zm.zones:
        g = geo.project(geo.from_db(z.geom), "EPSG:4326", crs)
        shapes.append((g.__geo_interface__, int(z.zone_class)))
    return features.rasterize(shapes, out_shape=shape, transform=transform, fill=0, dtype="int16") if shapes else np.zeros(shape, "int16")


def zone_png(f: Field, zm: ZoneMap, px: int = 360) -> bytes:
    """The zones in their class colours with the class number on each zone's largest part (drawn from the polygons)."""
    g, crs = geo.to_utm(geo.from_db(f.geom))
    minx, miny, maxx, maxy = g.bounds
    res = max(maxx - minx, maxy - miny) / px
    w, h = max(1, int((maxx - minx) / res)), max(1, int((maxy - miny) / res))
    tr = from_origin(minx, maxy, res, res)
    ras = _zone_raster(zm, tr, (h, w), crs)
    n = max((int(z.zone_class) for z in zm.zones), default=1)
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    for k in range(1, n + 1):
        c = zone_color(k, n)
        rgba[ras == k] = (int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16), 255)
    im = Image.fromarray(rgba, "RGBA")
    d = ImageDraw.Draw(im)
    from app.services.scouting import components

    for k in range(1, n + 1):
        parts = components(ras == k)
        if parts and len(parts[0]) >= 30:
            c = parts[0]
            i = int(np.argmin((c[:, 0] - np.median(c[:, 0])) ** 2 + (c[:, 1] - np.median(c[:, 1])) ** 2))
            y, x = c[i]
            d.ellipse((x - 9, y - 9, x + 9, y + 9), fill=(255, 255, 255, 235), outline=(16, 24, 40, 255), width=1)
            d.text((x, y), str(k), fill=(16, 24, 40, 255), anchor="mm")
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def zone_stats(db, f: Field, zm: ZoneMap, scene_now: str | None, scene_before: str | None) -> list[dict] | None:
    """Per zone: NDVI and NDMI means in the latest clear image and NDVI in the one before (None when unreadable)."""
    if not scene_now:
        return None
    g = geo.from_db(f.geom)
    out: dict[int, dict] = {int(z.zone_class): {"zone": int(z.zone_class), "area_ha": z.area_ha, "mean_value": z.mean_value, "homogeneity_pct": z.homogeneity_pct, "stable_pct": z.stable_pct} for z in zm.zones}
    try:
        for tag, sid in (("now", scene_now), ("before", scene_before)):
            if not sid:
                continue
            stack = indices.read_bands_cached(sentinel.get_scene(sid), g, ["red", "nir", "swir16"])
            ras = _zone_raster(zm, stack.transform, stack.valid.shape, stack.crs)
            vals = {ix: indices.compute(ix, stack.bands) for ix in (("ndvi", "ndmi") if tag == "now" else ("ndvi",))}
            for k, row in out.items():
                m = (ras == k) & stack.valid
                for ix, v in vals.items():
                    row[f"{ix}_{tag}"] = round(float(np.nanmean(v[m])), 3) if m.sum() >= 3 else None
                if tag == "now":
                    row["clear_pct"] = round(100 * m.sum() / max(1, ((ras == k) & stack.inside).sum()), 0)
    except Exception as e:  # noqa: BLE001 - the zone table falls back to the zone map's own numbers
        log.warning("zone stats for %s skipped: %s", f.id, e)
        return None
    rows = sorted(out.values(), key=lambda r: r["zone"])
    for r in rows:
        r["d_ndvi"] = round(r["ndvi_now"] - r["ndvi_before"], 3) if r.get("ndvi_now") is not None and r.get("ndvi_before") is not None else None
    return rows


def collect(db, f: Field, with_stats: bool = True) -> dict:
    maps = index_maps(db, f)
    zm = latest_zone_map(db, f)
    zones = None
    if zm:
        nd = maps.get("ndvi") or []
        stats = zone_stats(db, f, zm, nd[0]["scene_id"] if nd else None, nd[1]["scene_id"] if len(nd) > 1 else None) if with_stats else None
        n = len(zm.zones)
        try:
            png = zone_png(f, zm)
        except Exception:  # noqa: BLE001
            png = _get(zm.image_key)
        zones = {
            "name": zm.name,
            "source": zm.source,
            "n": n,
            "png": png,
            "colors": [zone_color(k, n) for k in range(1, n + 1)],
            "rows": stats
            or sorted(
                ({"zone": int(z.zone_class), "area_ha": z.area_ha, "mean_value": z.mean_value, "homogeneity_pct": z.homogeneity_pct, "stable_pct": z.stable_pct} for z in zm.zones), key=lambda r: r["zone"]
            ),
            "live": bool(stats),
            "date": (maps.get("ndvi") or [{}])[0].get("date"),
            "before": (maps.get("ndvi") or [{}, {}])[1].get("date") if len(maps.get("ndvi") or []) > 1 else None,
        }
    return {"index": maps, "zones": zones}

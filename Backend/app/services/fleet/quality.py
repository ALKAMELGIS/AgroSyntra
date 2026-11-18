"""As-applied quality of a work session: where the implement passed twice (overlap), where it skipped inside the worked
area (gaps), what was not worked at all — and, against a prescription map, how much of each zone got its rate.

The track is split into passes at headland turns; each pass is buffered with the implement width (flat ends). Overlap is
area hit by two different passes; thin slivers from GPS jitter (< ~0.6 m wide) are removed by a morphological opening.
"""

from __future__ import annotations

import math
from datetime import timedelta

from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import LineString, mapping
from shapely.ops import unary_union
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.compat import positions_sql
from app.models import Field, FleetAsset, FleetWorkSession, Prescription, Zone
from app.services import geo
from app.services.fleet.service import MOVING_KMH, segments

TURN_DEG = 100  # heading change from the pass's direction that starts a new pass (headland turn)
STEP_DEG = 60  # …or between two consecutive fixes
SLIVER_M = 0.3
MIN_GAP_M2 = 25


def _bearing(a, b) -> float:
    return math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) % 360


def _diff(a: float, b: float) -> float:
    d = abs(a - b) % 360
    return min(d, 360 - d)


def _open(g, r: float = SLIVER_M):
    return g.buffer(-r).buffer(r) if not g.is_empty else g


def _fc(items: list[tuple[str, object]], crs) -> dict:
    feats = []
    for kind, g in items:
        if g is None or g.is_empty:
            continue
        feats.append({"type": "Feature", "properties": {"kind": kind}, "geometry": mapping(geo.project(g.simplify(0.4), crs, "EPSG:4326"))})
    return {"type": "FeatureCollection", "features": feats}


def quality(db: Session, s: FleetWorkSession, prescription: Prescription | None = None) -> dict:
    a = db.get(FleetAsset, s.asset_id)
    f = db.get(Field, s.field_id)
    if a is None or f is None:
        raise ValueError("Machine or field no longer exists")
    width = a.implement_width_m
    rows = db.execute(
        positions_sql("SELECT ts, ST_X(geom), ST_Y(geom), speed_kmh, working, field_id FROM fleet_positions WHERE asset_id = :a AND ts >= :s AND ts <= :e ORDER BY ts"),
        {"a": a.id, "s": s.started_at - timedelta(seconds=5), "e": s.ended_at + timedelta(seconds=5)},
    ).all()
    pts = [{"ts": r[0], "lon": r[1], "lat": r[2], "speed": r[3], "working": r[4], "field_id": r[5]} for r in rows]
    fg_ll = geo.from_db(f.geom)
    fg, crs = geo.to_utm(fg_ll)
    fwd = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    field_ha = fg.area / 10_000
    out = {
        "session_id": str(s.id),
        "field_ha": round(field_ha, 2),
        "implement_width_m": width,
        "passes": 0,
        "covered_ha": None,
        "covered_pct": None,
        "overlap_ha": None,
        "overlap_pct": None,
        "gaps_ha": None,
        "gaps_pct": None,
        "unworked_ha": None,
        "zones": [],
        "prescription": None,
        "geojson": {"type": "FeatureCollection", "features": []},
    }
    if not width:
        return out

    # passes: continuous working segments, split at headland turns
    passes: list[list] = []
    last_b = pass_b = None
    prev_end = None
    for p0, p1, _dt, _d, v in segments(pts):
        working = p0["field_id"] == s.field_id and p1["field_id"] == s.field_id and v >= MOVING_KMH and p1["working"] is not False
        if not working:
            prev_end, last_b = None, None
            continue
        a_xy, b_xy = fwd.transform(p0["lon"], p0["lat"]), fwd.transform(p1["lon"], p1["lat"])
        if a_xy == b_xy:
            continue
        b = _bearing(a_xy, b_xy)
        # new pass: sharp change between two fixes, or drifted > TURN_DEG from the pass's own heading (gradual U-turn)
        turn = last_b is not None and (_diff(b, last_b) > STEP_DEG or _diff(b, pass_b) > TURN_DEG)
        if prev_end is None or prev_end != (p0["lon"], p0["lat"]) or turn:
            passes.append([a_xy])
            pass_b = b
        passes[-1].append(b_xy)
        prev_end, last_b = (p1["lon"], p1["lat"]), b
    swaths = [LineString(p).buffer(width / 2, cap_style="flat") for p in passes if len(p) > 1 and LineString(p).length > width / 2]
    if not swaths:
        return out
    cover = unary_union(swaths).intersection(fg)
    tree = STRtree(swaths)
    hits = []
    for i, sw in enumerate(swaths):
        for j in tree.query(sw):
            if j > i:
                x = sw.intersection(swaths[j])
                if not x.is_empty and x.area > 1:
                    hits.append(x)
    overlap = _open(unary_union(hits).intersection(fg)) if hits else None
    extent = cover.convex_hull.intersection(fg)
    # misses = skipped strips inside the worked area; the band along the boundary (one implement width) is headland, not a miss
    inner = fg.buffer(-width)
    gaps = _open(extent.intersection(inner).difference(cover), 0.5) if not inner.is_empty else fg.difference(fg)
    gaps = unary_union([g for g in getattr(gaps, "geoms", [gaps]) if g.area >= MIN_GAP_M2])  # drop crumbs
    unworked = fg.difference(extent)
    cov_a, ov_a, gap_a = cover.area, overlap.area if overlap is not None else 0.0, gaps.area if not gaps.is_empty else 0.0
    out.update(
        passes=len(swaths),
        covered_ha=round(cov_a / 1e4, 2),
        covered_pct=round(100 * cov_a / fg.area, 1),
        overlap_ha=round(ov_a / 1e4, 2),
        overlap_pct=round(100 * ov_a / cov_a, 1) if cov_a else 0.0,
        gaps_ha=round(gap_a / 1e4, 2),
        gaps_pct=round(100 * gap_a / extent.area, 1) if extent.area else 0.0,
        headland_ha=round(max(0.0, extent.difference(inner).difference(cover).area if not inner.is_empty else 0.0) / 1e4, 2),
        unworked_ha=round(unworked.area / 1e4, 2),
    )
    out["geojson"] = _fc([("overlap", overlap), ("gap", gaps if not gaps.is_empty else None)], crs)

    # against the prescription: per zone, share covered / doubled, and the product applied vs planned
    if prescription is not None:
        prod = (prescription.products or [{}])[0]
        rates = prod.get("rates") or {}
        zones = list(db.scalars(select(Zone).where(Zone.zone_map_id == prescription.zone_map_id).order_by(Zone.zone_class)))
        planned = applied = 0.0
        for z in zones:
            zg = geo.project(geo.from_db(z.geom), "EPSG:4326", crs).intersection(fg)
            if zg.is_empty:
                continue
            za = zg.area
            c = cover.intersection(zg).area
            o = overlap.intersection(zg).area if overlap is not None else 0.0
            rate = rates.get(str(z.zone_class))
            r = float(rate) if isinstance(rate, (int, float)) else None
            if r is not None:
                planned += r * za / 1e4
                applied += r * (c + o) / 1e4
            out["zones"].append(
                {
                    "zone_class": z.zone_class,
                    "area_ha": round(za / 1e4, 2),
                    "rate": r,
                    "covered_pct": round(100 * c / za, 1) if za else 0.0,
                    "overlap_pct": round(100 * o / za, 1) if za else 0.0,
                    "missed_ha": round((za - c) / 1e4, 2),
                }
            )
        out["prescription"] = {
            "id": str(prescription.id),
            "name": prescription.name,
            "product": prod.get("name", ""),
            "unit": prod.get("unit", ""),
            "planned_total": round(planned, 1),
            "applied_estimate": round(applied, 1),
            "difference_pct": round(100 * (applied - planned) / planned, 1) if planned else None,
        }
    return out

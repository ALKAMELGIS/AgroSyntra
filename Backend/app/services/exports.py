"""Variable-rate task maps (prescriptions): quantities, validation and machine exports.

Exports: GeoJSON, ESRI Shapefile (zip, WGS84), CSV, GeoTIFF (one float32 band per product, local UTM).
ISOXML is deliberately not produced: it needs validation against a real terminal before we claim compatibility.

When a prescription carries an on-farm strip trial, control strips are cut out of the zones and receive the
product's standard (flat) rate — in the totals and in every export — so the comparison the trial promises is real.
"""
import csv
import io
import json
import re
import zipfile
from typing import Any

import numpy as np
import shapefile
from rasterio.features import rasterize
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from shapely.geometry import MultiPolygon, Polygon, mapping, shape
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from app.services.geo import area_ha, project, utm_crs_for

WGS84_PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]'

# rate unit -> (quantity unit, factor per hectare)
QUANTITY_UNITS: dict[str, tuple[str, float]] = {
    "seeds/ha": ("seeds", 1), "plants/ha": ("plants", 1), "units/ha": ("units", 1), "kg/ha": ("kg", 1),
    "t/ha": ("t", 1), "g/ha": ("g", 1), "l/ha": ("l", 1), "ml/ha": ("ml", 1), "m3/ha": ("m3", 1),
    "mm": ("m3", 10),  # 1 mm of water over 1 ha = 10 m³
}


def quantity_unit(unit: str) -> tuple[str, float]:
    return QUANTITY_UNITS.get(unit, (unit.split("/")[0], 1))


def rate_for(p: dict, zone_class: int, role: str = "zone") -> float:
    if role == "control":
        return float(p["standard_rate"])
    return float(p.get("rates", {}).get(str(zone_class), p["standard_rate"]))


def _mp(g) -> MultiPolygon | None:
    polys = [g] if isinstance(g, Polygon) else [x for x in getattr(g, "geoms", []) if isinstance(x, Polygon)]
    polys = [x for x in polys if not x.is_empty and x.area > 0]
    return MultiPolygon(polys) if polys else None


def task_features(zones: list[dict], trial_fc: dict | None = None) -> list[dict]:
    """zones [{zone_class, geom(WGS84), area_ha, id?}] → task-map parts [{zone_class, geom, area_ha, role}].
    role: "zone" (variable rate), "treatment" (variable rate, inside a trial strip) or "control" (flat rate)."""
    controls = [shape(f["geometry"]) for f in (trial_fc or {}).get("features", []) if f.get("properties", {}).get("role") == "control"]
    if not controls:
        return [{**z, "role": "zone"} for z in zones]
    ctrl = unary_union(controls).buffer(0)
    out = []
    for z in zones:
        g = z["geom"].buffer(0)
        for role, part in (("control", g.intersection(ctrl)), ("treatment", g.difference(ctrl))):
            mp = _mp(part)
            if mp is not None:
                out.append({**z, "geom": mp, "area_ha": round(area_ha(mp), 4), "role": role})
    return out


def prescription_summary(zones: list[dict], products: list[dict], field_area: float | None = None,
                         trial_fc: dict | None = None) -> dict:
    """Quantities, cost and validation. zones: [{zone_class, area_ha, geom?}]; products: ProductIn dicts."""
    parts = task_features(zones, trial_fc) if trial_fc and all("geom" in z for z in zones) else [{**z, "role": "zone"} for z in zones]
    total_area = sum(z["area_ha"] for z in zones)
    classes = sorted({int(z["zone_class"]) for z in zones})
    errors: list[str] = []
    warnings: list[str] = []
    if total_area <= 0:
        errors.append("The zone map has no area")
    coverage = round(100 * total_area / field_area, 2) if field_area else None
    if coverage is not None:
        if coverage > 102:
            errors.append(f"Zones cover {coverage:.0f}% of the current field — the boundary changed after they were built; rebuild the zones")
        elif coverage < 90:
            errors.append(f"Zones cover only {coverage:.1f}% of the field — rebuild or edit the zone map")
        elif coverage < 98:
            warnings.append(f"Zones cover {coverage:.1f}% of the field; the rest receives no product")
    out = []
    for p in products:
        qunit, factor = quantity_unit(p["unit"])
        missing = [c for c in classes if str(c) not in p.get("rates", {})]
        if missing:
            warnings.append(f"{p['name']}: zone(s) {', '.join(map(str, missing))} use the standard rate")
        unknown = [k for k in p.get("rates", {}) if not k.isdigit() or int(k) not in classes]
        if unknown:
            warnings.append(f"{p['name']}: rate(s) for unknown zone(s) {', '.join(unknown)} ignored")
        lo, hi = p.get("min_rate"), p.get("max_rate")
        per_zone: dict[tuple[int, str], dict] = {}
        total = 0.0
        for z in parts:
            r = rate_for(p, int(z["zone_class"]), z["role"])
            if (lo is not None and r < lo) or (hi is not None and r > hi) or r < 0:
                errors.append(f"{p['name']}: rate {r:g} {p['unit']} in zone {z['zone_class']} is outside {lo or 0:g}–{hi if hi is not None else '∞'}")
            q = z["area_ha"] * r * factor
            total += q
            key = (int(z["zone_class"]), "control" if z["role"] == "control" else "zone")
            row = per_zone.setdefault(key, {"zone_class": key[0], "role": key[1], "area_ha": 0.0, "rate": r, "quantity": 0.0})
            row["area_ha"] += z["area_ha"]
            row["quantity"] += q
        flat = total_area * float(p["standard_rate"]) * factor
        price = p.get("price_per_unit")
        rows = []
        for row in sorted(per_zone.values(), key=lambda r: (r["role"] != "zone", r["zone_class"])):
            row = {**row, "area_ha": round(row["area_ha"], 4), "quantity": round(row["quantity"], 2)}
            if price is not None:
                row["cost"] = round(row["quantity"] * price, 2)
            rows.append(row)
        item = {"name": p["name"], "unit": p["unit"], "quantity_unit": qunit, "total": round(total, 2),
                "flat_rate_total": round(flat, 2), "difference": round(flat - total, 2),
                "difference_pct": round((flat - total) / flat * 100, 2) if flat else 0,
                "avg_rate": round(total / factor / total_area, 3) if total_area else 0, "per_zone": rows}
        if price is not None:
            item |= {"price_per_unit": price, "currency": p.get("currency", "USD"), "cost": round(total * price, 2),
                     "flat_cost": round(flat * price, 2), "saving": round((flat - total) * price, 2)}
        out.append(item)
    costs = [x for x in out if "cost" in x]
    summary = {"area_ha": round(total_area, 4), "field_area_ha": field_area, "coverage_pct": coverage,
               "products": out, "errors": list(dict.fromkeys(errors)), "warnings": list(dict.fromkeys(warnings)),
               "valid": not errors, "trial": bool(trial_fc and any(z["role"] == "control" for z in parts))}
    if costs and len({x["currency"] for x in costs}) == 1:
        summary["total_cost"] = round(sum(x["cost"] for x in costs), 2)
        summary["currency"] = costs[0]["currency"]
    return summary


def _attr(name: str, i: int) -> str:
    base = re.sub(r"[^A-Za-z0-9]", "", name).upper()[:7] or "PROD"
    return f"{base}{i}"[:10]


def to_features(parts: list[dict], products: list[dict]) -> list[dict]:
    feats = []
    for z in parts:
        props: dict[str, Any] = {"zone": z["zone_class"], "role": z.get("role", "zone"), "area_ha": z["area_ha"]}
        for p in products:
            props[p["name"]] = rate_for(p, z["zone_class"], z.get("role", "zone"))
            props[f"{p['name']}_unit"] = p["unit"]
        feats.append({"type": "Feature", "geometry": mapping(z["geom"]), "properties": props})
    return feats


def geojson(parts: list[dict], products: list[dict]) -> bytes:
    return json.dumps({"type": "FeatureCollection", "features": to_features(parts, products)}).encode()


def csv_bytes(parts: list[dict], products: list[dict]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    head = ["zone", "role", "area_ha"]
    for p in products:
        q, _ = quantity_unit(p["unit"])
        head += [f"{p['name']} rate ({p['unit']})", f"{p['name']} quantity ({q})"]
    w.writerow(head)
    for z in sorted(parts, key=lambda x: (x["zone_class"], x.get("role", "zone"))):
        row = [z["zone_class"], z.get("role", "zone"), round(z["area_ha"], 4)]
        for p in products:
            r = rate_for(p, z["zone_class"], z.get("role", "zone"))
            row += [r, round(r * z["area_ha"] * quantity_unit(p["unit"])[1], 2)]
        w.writerow(row)
    return buf.getvalue().encode("utf-8-sig")  # BOM: opens correctly in Excel


def shapefile_zip(parts: list[dict], products: list[dict], basename: str) -> bytes:
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON)
    w.field("ZONE", "N", 4, 0)
    w.field("ROLE", "C", 10)
    w.field("AREA_HA", "N", 12, 4)
    names = [_attr(p["name"], i) for i, p in enumerate(products)]
    for n in names:
        w.field(n, "N", 14, 3)
    for z in parts:
        rings = []
        for poly in z["geom"].geoms:
            # ESRI wants clockwise shells / counter-clockwise holes (opposite of GeoJSON) or tools read shells as holes.
            poly = orient(poly, sign=-1.0)
            rings.append([list(c) for c in poly.exterior.coords])
            rings.extend([list(c) for c in r.coords] for r in poly.interiors)
        w.poly(rings)
        w.record(z["zone_class"], z.get("role", "zone"), z["area_ha"],
                 *[rate_for(p, z["zone_class"], z.get("role", "zone")) for p in products])
    w.close()
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", basename)[:40] or "prescription"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"{safe}.shp", shp.getvalue())
        zf.writestr(f"{safe}.shx", shx.getvalue())
        zf.writestr(f"{safe}.dbf", dbf.getvalue())
        zf.writestr(f"{safe}.prj", WGS84_PRJ)
        zf.writestr(f"{safe}.cpg", "UTF-8")
        zf.writestr("README.txt", "CRS: WGS84 (EPSG:4326)\nColumns: ZONE, ROLE (zone|control|treatment), AREA_HA, "
                    + ", ".join(f"{a}={p['name']} ({p['unit']})" for a, p in zip(names, products, strict=True)))
    return buf.getvalue()


def geotiff(parts: list[dict], products: list[dict], resolution_m: float = 5.0, nodata: float = -1.0) -> bytes:
    """One float32 band per product, in the field's UTM zone; cells outside every zone are `nodata`."""
    if not parts:
        raise ValueError("Nothing to rasterize")
    union = unary_union([z["geom"] for z in parts])
    crs = utm_crs_for(union)
    proj = [(project(z["geom"], "EPSG:4326", crs), z) for z in parts]
    minx, miny, maxx, maxy = unary_union([g for g, _ in proj]).bounds
    minx, maxy = np.floor(minx / resolution_m) * resolution_m, np.ceil(maxy / resolution_m) * resolution_m
    w = max(1, int(np.ceil((maxx - minx) / resolution_m)))
    h = max(1, int(np.ceil((maxy - miny) / resolution_m)))
    if w * h > 25_000_000:
        raise ValueError("Field too large for this resolution — choose a coarser cell size")
    transform = from_origin(minx, maxy, resolution_m, resolution_m)
    bands = []
    for p in products:
        shapes_ = [(mapping(g), rate_for(p, z["zone_class"], z.get("role", "zone"))) for g, z in proj]
        bands.append(rasterize(shapes_, out_shape=(h, w), transform=transform, fill=nodata, dtype="float32"))
    with MemoryFile() as mem:
        with mem.open(driver="GTiff", height=h, width=w, count=len(bands), dtype="float32", crs=crs.to_wkt(),
                      transform=transform, nodata=nodata, compress="deflate") as ds:
            for i, (b, p) in enumerate(zip(bands, products, strict=True), start=1):
                ds.write(b, i)
                ds.set_band_description(i, f"{p['name']} ({p['unit']})")
                ds.update_tags(i, product=p["name"], unit=p["unit"])
            ds.update_tags(generator="AgroSyntra", resolution_m=str(resolution_m))
        return mem.read()





def boundaries_shapefile(items: list[tuple[str, Any, float]], basename: str = "fields") -> bytes:
    """Field boundaries [(name, MultiPolygon WGS84, area_ha)] as a zipped Shapefile."""
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON, encoding="utf-8")
    w.field("NAME", "C", 120)
    w.field("AREA_HA", "N", 12, 4)
    for name, g, ha in items:
        rings = []
        for poly in (g.geoms if isinstance(g, MultiPolygon) else [g]):
            poly = orient(poly, sign=-1.0)
            rings.append([list(c) for c in poly.exterior.coords])
            rings.extend([list(c) for c in r.coords] for r in poly.interiors)
        w.poly(rings)
        w.record(name[:120], ha)
    w.close()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for ext, b in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            zf.writestr(f"{basename}.{ext}", b.getvalue())
        zf.writestr(f"{basename}.prj", WGS84_PRJ)
        zf.writestr(f"{basename}.cpg", "UTF-8")
    return buf.getvalue()

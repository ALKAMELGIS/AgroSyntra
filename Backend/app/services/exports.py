"""Task-map (prescription) exports: GeoJSON and ESRI Shapefile (zip)."""
import io
import json
import re
import zipfile

import shapefile
from shapely.geometry import mapping

WGS84_PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]'


def prescription_summary(zones: list[dict], products: list[dict]) -> dict:
    """zones: [{zone_class, area_ha}]; products: [{name, unit, standard_rate, rates{cls: rate}}]."""
    total_area = sum(z["area_ha"] for z in zones)
    out = []
    for p in products:
        rates = {str(k): float(v) for k, v in p.get("rates", {}).items()}
        total = sum(z["area_ha"] * rates.get(str(z["zone_class"]), float(p["standard_rate"])) for z in zones)
        flat = total_area * float(p["standard_rate"])
        out.append({"name": p["name"], "unit": p["unit"], "total": round(total, 2), "flat_rate_total": round(flat, 2),
                    "difference": round(flat - total, 2), "difference_pct": round((flat - total) / flat * 100, 2) if flat else 0})
    return {"area_ha": round(total_area, 4), "products": out}


def _attr(name: str, i: int) -> str:
    base = re.sub(r"[^A-Za-z0-9]", "", name).upper()[:7] or "PROD"
    return f"{base}{i}"[:10]


def to_features(zones: list[dict], products: list[dict]) -> list[dict]:
    feats = []
    for z in zones:
        props = {"zone": z["zone_class"], "area_ha": z["area_ha"]}
        for p in products:
            props[p["name"]] = float(p.get("rates", {}).get(str(z["zone_class"]), p["standard_rate"]))
            props[f"{p['name']}_unit"] = p["unit"]
        feats.append({"type": "Feature", "geometry": mapping(z["geom"]), "properties": props})
    return feats


def geojson(zones: list[dict], products: list[dict]) -> bytes:
    return json.dumps({"type": "FeatureCollection", "features": to_features(zones, products)}).encode()


def shapefile_zip(zones: list[dict], products: list[dict], basename: str) -> bytes:
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON)
    w.field("ZONE", "N", 4, 0)
    w.field("AREA_HA", "N", 12, 4)
    names = [_attr(p["name"], i) for i, p in enumerate(products)]
    for n in names:
        w.field(n, "N", 14, 3)
    for z in zones:
        rings = []
        for poly in z["geom"].geoms:
            rings.append([list(c) for c in poly.exterior.coords])
            rings.extend([list(c) for c in r.coords] for r in poly.interiors)
        w.poly(rings)
        w.record(z["zone_class"], z["area_ha"], *[float(p.get("rates", {}).get(str(z["zone_class"]), p["standard_rate"])) for p in products])
    w.close()
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", basename)[:40] or "prescription"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"{safe}.shp", shp.getvalue())
        zf.writestr(f"{safe}.shx", shx.getvalue())
        zf.writestr(f"{safe}.dbf", dbf.getvalue())
        zf.writestr(f"{safe}.prj", WGS84_PRJ)
        zf.writestr("README.txt", "Columns: " + ", ".join(f"{a}={p['name']} ({p['unit']})" for a, p in zip(names, products, strict=True)))
    return buf.getvalue()

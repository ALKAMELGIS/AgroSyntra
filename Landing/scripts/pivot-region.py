"""Real readings for the landing's platform cards: one pivot farm area, every card's index from the same Sentinel-2 pass.

Runs where the open data is reachable (GitHub Actions: .github/workflows/landing-region.yml), not in the browser.

  preview  <out_dir>                        true colour + NDVI of a few candidate pivot areas, to choose one
  build    <out_dir> <w,s,e,n> [scene_id]   the chosen area: per-index overlays clipped to the detected pivots + farm.ts

Data: Sentinel-2 L2A (Element 84 Earth Search, AWS open data, Copernicus licence), Landsat 8/9 C2 L2 surface temperature
(Microsoft Planetary Computer). Every number in farm.ts is read from these images; nothing is drawn by hand.
"""
import json, math, sys, os
import numpy as np
import requests
import rasterio
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.transform import from_origin
from PIL import Image

STAC = "https://earth-search.aws.element84.com/v1/search"
SEASON = "2026-01-15T00:00:00Z/2026-04-15T00:00:00Z"
R = 6378137.0
Z16 = 2 * math.pi * R / (256 * 2 ** 16)  # metres (web mercator) per z16 pixel
CANDIDATES = {
    "aljouf": (37.95, 30.25, 38.35, 30.50),
    "basaita": (38.20, 29.80, 38.70, 30.10),
    "tabuk": (36.35, 28.15, 36.85, 28.45),
    "hail": (41.55, 27.25, 42.05, 27.55),
    "dawasir": (44.95, 20.30, 45.45, 20.60),
}


def merc(lon, lat):
    return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def search(bbox, n=1, cloud=3, dt=SEASON):
    body = {"collections": ["sentinel-2-c1-l2a"], "bbox": list(bbox), "datetime": dt, "limit": 100,
            "query": {"eo:cloud_cover": {"lt": cloud}}, "sortby": [{"field": "properties.eo:cloud_cover", "direction": "asc"}]}
    feats = requests.post(STAC, json=body, timeout=60).json()["features"]
    # whole bbox inside the tile footprint
    def covers(f):
        w, s, e, nn = f["bbox"]
        return w <= bbox[0] and s <= bbox[1] and e >= bbox[2] and nn >= bbox[3]
    feats = [f for f in feats if covers(f)]
    return feats[:n]


def grid(bbox, px):
    """A web-mercator grid over bbox at px metres, origin snapped to z16 pixels (so the overlay sits on whole pixels)."""
    x0, y1 = merc(bbox[0], bbox[3]); x1, y0 = merc(bbox[2], bbox[1])
    gx0 = math.floor((x0 + math.pi * R) / Z16) * Z16 - math.pi * R
    gy1 = math.pi * R - math.floor((math.pi * R - y1) / Z16) * Z16
    w = int(round((x1 - gx0) / px)); h = int(round((gy1 - y0) / px))
    return from_origin(gx0, gy1, px, px), w, h


def read(href, tr, w, h, resampling=Resampling.bilinear):
    out = np.zeros((h, w), np.float32)
    with rasterio.open(href) as src:
        reproject(rasterio.band(src, 1), out, dst_transform=tr, dst_crs="EPSG:3857", resampling=resampling, dst_nodata=0)
    return out


def bands(feat, tr, w, h):
    a = feat["assets"]
    b = {k: read(a[k]["href"], tr, w, h) for k in ("red", "green", "blue", "nir", "nir08", "rededge1", "swir16")}
    b["scl"] = read(a["scl"]["href"], tr, w, h, Resampling.nearest)
    # C1 L2A: reflectance = DN * 1e-4 - 0.1 (offset from processing baseline 04.00)
    for k in ("red", "green", "blue", "nir", "nir08", "rededge1", "swir16"):
        b[k] = np.clip(b[k] * 1e-4 - 0.1, 0, 1.5)
    return b


def nd(a, b):
    return np.where((a + b) > 1e-4, (a - b) / (a + b + 1e-9), 0).astype(np.float32)


def truecolor(b):
    rgb = np.stack([b["red"], b["green"], b["blue"]], -1)
    return Image.fromarray((np.clip((rgb / 0.30) ** (1 / 1.6), 0, 1) * 255).astype(np.uint8))


def ramp(stops):
    xs = np.array([s[0] for s in stops]); cs = np.array([[int(s[1][i:i + 2], 16) for i in (1, 3, 5)] for s in stops], float)
    def f(v):
        v = np.clip(v, xs[0], xs[-1])
        return np.stack([np.interp(v, xs, cs[:, i]) for i in range(3)], -1).astype(np.uint8)
    return f


# the app's own ramps (Frontend legends)
NDVI = ramp([(0.0, "#a31a1a"), (0.15, "#d7261e"), (0.25, "#ef5a2a"), (0.35, "#f88b32"), (0.45, "#f5c33b"), (0.55, "#cfdc45"), (0.65, "#93cc4c"), (0.72, "#52b348"), (0.8, "#1e9a44"), (0.9, "#0b7036")])
NDMI = ramp([(-0.3, "#8c510a"), (-0.15, "#bf812d"), (-0.05, "#dfc27d"), (0.05, "#f6e8c3"), (0.15, "#c7eae5"), (0.25, "#80cdc1"), (0.35, "#35978f"), (0.5, "#01665e")])
NDRE = ramp([(0.1, "#440154"), (0.25, "#3b528b"), (0.4, "#21918c"), (0.55, "#5ec962"), (0.72, "#fde725")])
HEAT = ramp([(19, "#313695"), (21, "#4575b4"), (23, "#74add1"), (25, "#fee090"), (27, "#fdae61"), (29, "#f46d43"), (32, "#a50026")])  # March: the spread between watered and dry ground
ZONE = ["#e9d8a6", "#c9d77e", "#8cc46b", "#4fa65f", "#1f7a4d"]


def preview(out):
    os.makedirs(out, exist_ok=True)
    for name, bbox in CANDIDATES.items():
        f = search(bbox)
        if not f:
            print(name, "no clear scene"); continue
        f = f[0]
        tr, w, h = grid(bbox, 25.0)
        b = bands(f, tr, w, h)
        truecolor(b).save(f"{out}/{name}-rgb.jpg", quality=88)
        Image.fromarray(NDVI(nd(b["nir"], b["red"]))).save(f"{out}/{name}-ndvi.jpg", quality=88)
        print(name, f["id"], f["properties"]["eo:cloud_cover"], w, h)


def pivots(ndvi, px):
    """Centre-pivot circles from the NDVI edges (Hough), planted ones only, not overlapping, wholly inside."""
    from skimage.feature import canny
    from skimage.transform import hough_circle, hough_circle_peaks
    edges = canny(ndvi, sigma=2.0, low_threshold=0.04, high_threshold=0.10)
    radii = np.arange(int(320 / px), int(620 / px), 1)  # whole pivots, not their inner rings
    acc = hough_circle(edges, radii)
    _, cx, cy, rr = hough_circle_peaks(acc, radii, min_xdistance=int(250 / px), min_ydistance=int(250 / px), threshold=0.30, total_num_peaks=160)
    h, w = ndvi.shape
    yy, xx = np.mgrid[0:h, 0:w]
    keep = []
    for x, y, r in sorted(zip(cx, cy, rr), key=lambda t: -t[2]):
        if x - r < 2 or y - r < 2 or x + r > w - 3 or y + r > h - 3:
            continue
        if any(math.hypot(x - k[0], y - k[1]) < (r + k[2]) * 0.92 for k in keep):
            continue
        m = (xx - x) ** 2 + (yy - y) ** 2 <= (r * 0.9) ** 2
        if ndvi[m].mean() < 0.2:
            continue
        keep.append((int(x), int(y), int(r)))
    return keep


def landsat_lst(bbox, when, tr, w, h):
    """Land surface temperature (°C) from the Landsat 8/9 C2 L2 scene nearest the Sentinel-2 date."""
    pc = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
    d = when[:10]
    body = {"collections": ["landsat-c2-l2"], "bbox": list(bbox), "datetime": f"{_minus(d, 24)}T00:00:00Z/{_minus(d, -24)}T23:59:59Z",
            "query": {"eo:cloud_cover": {"lt": 5}, "platform": {"in": ["landsat-8", "landsat-9"]}}, "limit": 20}
    feats = requests.post(pc, json=body, timeout=60).json().get("features", [])
    feats = [f for f in feats if f["bbox"][0] <= bbox[0] and f["bbox"][1] <= bbox[1] and f["bbox"][2] >= bbox[2] and f["bbox"][3] >= bbox[3]]
    if not feats:
        return None, None
    f = sorted(feats, key=lambda f: abs(_days(f["properties"]["datetime"][:10]) - _days(d)))[0]
    href = None
    for i in range(6):  # the signing service rate-limits now and then
        r = requests.get("https://planetarycomputer.microsoft.com/api/sas/v1/sign", params={"href": f["assets"]["lwir11"]["href"]}, timeout=60)
        href = r.json().get("href") if r.ok else None
        if href:
            break
        print("sign", r.status_code, r.text[:200])
        import time; time.sleep(15 * (i + 1))
    if not href:
        return None, None
    dn = read(href, tr, w, h)
    lst = np.where(dn > 0, dn * 0.00341802 + 149.0 - 273.15, np.nan)
    return lst.astype(np.float32), f["properties"]["datetime"][:10]


def _days(d):
    import datetime as dt
    return dt.date.fromisoformat(d).toordinal()


def _minus(d, n):
    import datetime as dt
    return (dt.date.fromisoformat(d) - dt.timedelta(days=n)).isoformat()


def build(out, bbox, scene=None):
    os.makedirs(out, exist_ok=True)
    feats = search(bbox, n=8, cloud=2)
    main = next((f for f in feats if f["id"] == scene), None) if scene else feats[0]
    px = Z16 * 4  # z14 pixels: about Sentinel-2's own 10 m at these latitudes
    tr, w, h = grid(bbox, px)
    b = bands(main, tr, w, h)
    ok = ~np.isin(b["scl"], [0, 1, 3, 8, 9, 10, 11])
    ndvi, ndmi, ndre = nd(b["nir"], b["red"]), nd(b["nir08"], b["swir16"]), nd(b["nir08"], b["rededge1"])
    piv = pivots(np.where(ok, ndvi, 0), px)
    print("pivots", len(piv), main["id"])
    # productivity zones: mean NDVI over the season's other clear passes, five classes per pivot
    stack = [ndvi]
    for f in feats:
        if f["id"] == main["id"] or len(stack) >= 5:
            continue
        bb = {k: read(f["assets"][k]["href"], tr, w, h) * 1e-4 - 0.1 for k in ("red", "nir")}
        stack.append(nd(np.clip(bb["nir"], 0, 1.5), np.clip(bb["red"], 0, 1.5)))
    mean = np.mean(stack, 0)
    lst, lst_date = landsat_lst(bbox, main["properties"]["datetime"], tr, w, h)
    yy, xx = np.mgrid[0:h, 0:w]
    inside = np.zeros((h, w), bool)
    zones = np.zeros((h, w), np.int8) - 1
    rows = []
    for k, (x, y, r) in enumerate(piv):
        m = ((xx - x) ** 2 + (yy - y) ** 2 <= r * r) & ok
        inside |= (xx - x) ** 2 + (yy - y) ** 2 <= r * r
        q = np.quantile(mean[m], [0.2, 0.4, 0.6, 0.8])
        zones[m] = np.digitize(mean[m], q)
        rows.append({
            "name": f"Pivot {k + 1}", "cx": round((x + 0.5) * px / Z16, 1), "cy": round((y + 0.5) * px / Z16, 1), "r": round(r * px / Z16, 1),
            "ha": round(math.pi * (r * px * math.cos(math.radians((bbox[1] + bbox[3]) / 2))) ** 2 / 1e4),
            "ndvi": round(float(np.nanmean(ndvi[m])), 2), "ndmi": round(float(np.nanmean(ndmi[m])), 2), "ndre": round(float(np.nanmean(ndre[m])), 2),
            "lst": None if lst is None else round(float(np.nanmean(lst[m])), 1),
        })
    def save(name, rgb, mask):
        a = (mask * 255).astype(np.uint8)
        Image.fromarray(np.dstack([rgb, a])).save(f"{out}/{name}.webp", lossless=False, quality=88, alpha_quality=100, method=6)
    save("ndvi", NDVI(ndvi), inside & ok)
    save("ndmi", NDMI(ndmi), inside & ok)
    save("ndre", NDRE(ndre), inside & ok)
    zrgb = np.zeros((h, w, 3), np.uint8)
    for i, c in enumerate(ZONE):
        zrgb[zones == i] = [int(c[j:j + 2], 16) for j in (1, 3, 5)]
    save("zones", zrgb, inside & (zones >= 0))
    if lst is not None:
        save("heat", HEAT(np.nan_to_num(lst, nan=0)), inside & np.isfinite(lst))
    truecolor(b).save(f"{out}/rgb.jpg", quality=86)
    x0 = round((tr.c + math.pi * R) / Z16); y0 = round((math.pi * R - tr.f) / Z16)
    meta = {"x0": x0, "y0": y0, "w": round(w * px / Z16), "h": round(h * px / Z16), "date": main["properties"]["datetime"][:10],
            "scene": main["id"], "zonesFrom": len(stack), "lstDate": lst_date, "bbox": bbox}
    with open(f"{out}/farm.json", "w") as fh:
        json.dump({"farm": meta, "pivots": rows}, fh, indent=1)
    print(json.dumps(meta))


if __name__ == "__main__":
    if sys.argv[1] == "preview":
        preview(sys.argv[2])
    else:
        build(sys.argv[2], tuple(float(v) for v in sys.argv[3].split(",")), sys.argv[4] if len(sys.argv) > 4 else None)

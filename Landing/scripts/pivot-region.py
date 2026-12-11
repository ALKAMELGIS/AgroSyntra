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


def fields(peak, bright, px):
    """Fields from the season's peak NDVI: centre pivots (circles that the edges confirm all round) and, where the
    cropped land is not a circle, polygons. Returns pivots [(x, y, r)] and polygons [array of (x, y)] in grid pixels."""
    from skimage.feature import canny
    from skimage.transform import hough_circle, hough_circle_peaks
    from skimage import measure, morphology
    h, w = peak.shape
    crop = morphology.binary_opening(peak > 0.35, morphology.disk(2))
    # edges of the crop (peak NDVI) and of the ground itself (brightness): a pivot's fallow half still shows its rim
    edn = canny(peak, sigma=1.6, low_threshold=0.05, high_threshold=0.12)
    edges = edn | canny(bright, sigma=2.0, low_threshold=0.015, high_threshold=0.04)
    radii = np.arange(int(380 / px), int(640 / px), 1)  # these farms: 380–640 m (web mercator) — no smaller circles
    acc = hough_circle(edges, radii)
    _, cx, cy, rr = hough_circle_peaks(acc, radii, min_xdistance=int(140 / px), min_ydistance=int(140 / px), threshold=0.25, total_num_peaks=400)
    yy, xx = np.mgrid[0:h, 0:w]
    ed = morphology.binary_dilation(edges, morphology.disk(1))
    edn = morphology.binary_dilation(edn, morphology.disk(1))
    th = np.linspace(0, 2 * np.pi, 180, endpoint=False)

    def ring(x, y, r, e=None):  # share of the circumference that sits on an edge
        px_ = np.clip(np.round(x + r * np.cos(th)).astype(int), 0, w - 1); py_ = np.clip(np.round(y + r * np.sin(th)).astype(int), 0, h - 1)
        return (ed if e is None else e)[py_, px_].mean()

    def frac(mask):
        return crop[mask].mean() if mask.any() else 0

    cands = []
    for x, y, r in zip(cx, cy, rr):
        # best radius and centre within a pixel or two of Hough's answer, by edge support all round
        best = max(((ring(x + dx, y + dy, r + dr), x + dx, y + dy, r + dr) for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dr in (-2, -1, 0, 1, 2)), key=lambda t: t[0])
        sc, x2, y2, r2 = best
        # Hough keeps one radius per centre, often an inner wheel track: take the outermost rim the edges confirm
        for rb in range(int(r2 * 1.08), min(int(r2 * 1.9), int(640 / px)) + 1):
            if ring(x2, y2, rb) >= 0.55 and x2 - rb >= 2 and y2 - rb >= 2 and x2 + rb <= w - 3 and y2 + rb <= h - 3:
                sl = (slice(y2 - rb, y2 + rb + 1), slice(x2 - rb, x2 + rb + 1))
                if crop[sl][(xx[sl] - x2) ** 2 + (yy[sl] - y2) ** 2 <= (rb * 0.95) ** 2].mean() >= 0.45:
                    r2, sc = rb, ring(x2, y2, rb)
        if x2 - r2 < 2 or y2 - r2 < 2 or x2 + r2 > w - 3 or y2 + r2 > h - 3 or sc < 0.55:
            continue
        d2 = (xx - x2) ** 2 + (yy - y2) ** 2
        inner = d2 <= (r2 * 0.95) ** 2
        outer = (d2 >= (r2 * 1.12) ** 2) & (d2 <= (r2 * 1.3) ** 2)
        # a pivot is greener inside than just outside it (an inner ring of a bigger pivot, or a circle drawn in a
        # rectangular field, has crop on both sides and fails here)
        # and at least part of its rim is a crop edge, not only lines on the ground (tracks of a rectangular block)
        # a rim confirmed nearly all round is a pivot even inside a cropped block (pivots set in a grid of fields)
        strong = sc >= 0.75 and ring(x2, y2, r2, edn) >= 0.5
        if not strong and (peak[inner].mean() - peak[outer].mean() < 0.12 or frac(inner) < 0.45 or frac(outer) > 0.55 or ring(x2, y2, r2, edn) < 0.3):
            continue
        print("pivot", x2, y2, r2, round(sc, 2), "strong" if strong else "")
        cands.append((sc * r2, int(x2), int(y2), int(r2)))
    piv = []
    for _, x, y, r in sorted(cands, reverse=True):
        if any(math.hypot(x - k[0], y - k[1]) < (r + k[2]) * 0.9 for k in piv):
            continue
        piv.append((x, y, r))
    # polygons: cropped land that no pivot explains, one per block, simplified to its corners
    taken = np.zeros((h, w), bool)
    for x, y, r in piv:
        taken |= (xx - x) ** 2 + (yy - y) ** 2 <= (r + 3) ** 2
    rest = morphology.remove_small_objects(crop & ~taken, int(6e4 / px / px))
    polys = []
    for reg in measure.regionprops(measure.label(rest)):
        if reg.area * px * px < 8e4 or reg.solidity < 0.8:  # 8 ha and a fairly compact block (strips along roads drop out)
            continue
        minr, minc, maxr, maxc = reg.bbox
        if minr < 2 or minc < 2 or maxr > h - 2 or maxc > w - 2:
            continue
        m = np.pad(morphology.binary_closing(morphology.binary_opening(reg.image, morphology.disk(2)), morphology.disk(3)), 4)
        c = max(measure.find_contours(m.astype(float), 0.5), key=len)
        c = measure.approximate_polygon(c, tolerance=2.2)
        polys.append(np.stack([c[:, 1] + minc - 4, c[:, 0] + minr - 4], -1))
    return piv, polys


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
    # the season's clear passes: their mean gives the productivity zones, their peak the field shapes
    stack = [ndvi]
    for f in feats:
        if f["id"] == main["id"] or len(stack) >= 5:
            continue
        bb = {k: read(f["assets"][k]["href"], tr, w, h) * 1e-4 - 0.1 for k in ("red", "nir")}
        stack.append(nd(np.clip(bb["nir"], 0, 1.5), np.clip(bb["red"], 0, 1.5)))
    mean, peak = np.mean(stack, 0), np.max(stack, 0)
    bright = (b["red"] + b["green"] + b["blue"]) / 3
    piv, polys = fields(peak, bright, px)
    # review on check.jpg: REVIEW="drop:x,y;...|pivot:x,y,r;..." in z16 pixels of the scene (dropped shapes, pivots
    # drawn by hand where the edges were not enough — e.g. a half-sown pivot that came out as a sector)
    rev = os.environ.get("REVIEW", "")
    for part in filter(None, rev.split("|")):
        kind, _, items = part.partition(":")
        for it in filter(None, items.split(";")):
            v = [float(t) / 4 for t in it.split(",")]  # z16 → grid pixels
            near = lambda x, y, d: math.hypot(x - v[0], y - v[1]) < d
            if kind == "drop":
                piv = [q for q in piv if not near(q[0], q[1], 40)]
                polys = [g for g in polys if not near(g[:, 0].mean(), g[:, 1].mean(), 75)]
            elif kind == "pivot":
                polys = [g for g in polys if not near(g[:, 0].mean(), g[:, 1].mean(), v[2] * 1.2)]
                piv = [q for q in piv if not near(q[0], q[1], v[2])] + [(int(round(v[0])), int(round(v[1])), int(round(v[2])))]
    print("pivots", len(piv), "polygons", len(polys), main["id"])
    lst, lst_date = landsat_lst(bbox, main["properties"]["datetime"], tr, w, h)
    yy, xx = np.mgrid[0:h, 0:w]
    inside = np.zeros((h, w), bool)
    zones = np.zeros((h, w), np.int8) - 1
    rows = []
    from skimage.draw import polygon as fill_poly
    cos = math.cos(math.radians((bbox[1] + bbox[3]) / 2))
    def stats(m):
        return {"ndvi": round(float(np.nanmean(ndvi[m])), 2), "ndmi": round(float(np.nanmean(ndmi[m])), 2), "ndre": round(float(np.nanmean(ndre[m])), 2),
                "lst": None if lst is None else round(float(np.nanmean(lst[m])), 1), "ha": round(float(m.sum()) * (px * cos) ** 2 / 1e4)}
    def zone(m):
        q = np.quantile(mean[m], [0.2, 0.4, 0.6, 0.8])
        zones[m] = np.digitize(mean[m], q)
    for k, (x, y, r) in enumerate(piv):
        disk = (xx - x) ** 2 + (yy - y) ** 2 <= r * r
        m = disk & ok
        inside |= disk
        zone(m)
        rows.append({"name": f"Pivot {k + 1}", "cx": round((x + 0.5) * px / Z16, 1), "cy": round((y + 0.5) * px / Z16, 1), "r": round(r * px / Z16, 1), **stats(m)})
    blocks = []
    for k, pg in enumerate(polys):
        rr_, cc_ = fill_poly(pg[:, 1], pg[:, 0], (h, w))
        shape = np.zeros((h, w), bool); shape[rr_, cc_] = True
        m = shape & ok
        if m.sum() < 20:
            continue
        inside |= shape
        zone(m)
        blocks.append({"name": f"Field {k + 1}", "pts": [[round((x + 0.5) * px / Z16, 1), round((y + 0.5) * px / Z16, 1)] for x, y in pg], **stats(m)})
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
    from PIL import ImageDraw
    chk = truecolor(b).resize((w * 2, h * 2)); dr = ImageDraw.Draw(chk)
    for x, y, r in piv:
        dr.ellipse([(x - r) * 2, (y - r) * 2, (x + r) * 2, (y + r) * 2], outline=(255, 255, 255), width=2)
    for pg in polys:
        dr.polygon([(float(x) * 2, float(y) * 2) for x, y in pg], outline=(255, 220, 0), width=2)
    chk.save(f"{out}/check.jpg", quality=86)
    x0 = round((tr.c + math.pi * R) / Z16); y0 = round((math.pi * R - tr.f) / Z16)
    meta = {"x0": x0, "y0": y0, "w": round(w * px / Z16), "h": round(h * px / Z16), "date": main["properties"]["datetime"][:10],
            "scene": main["id"], "zonesFrom": len(stack), "lstDate": lst_date, "bbox": bbox}
    with open(f"{out}/farm.json", "w") as fh:
        json.dump({"farm": meta, "pivots": rows, "blocks": blocks}, fh, indent=1)
    print(json.dumps(meta))


if __name__ == "__main__":
    if sys.argv[1] == "preview":
        preview(sys.argv[2])
    else:
        build(sys.argv[2], tuple(float(v) for v in sys.argv[3].split(",")), sys.argv[4] if len(sys.argv) > 4 else None)

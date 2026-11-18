"""Live check of every index against REAL Sentinel-2 L2A (Earth Search / AWS Open Data).

Run from the project root with the backend's virtualenv (no database or API server needed):

    Backend\\.venv\\Scripts\\python.exe Platform\\scripts\\verify_live_indices.py
    Backend\\.venv\\Scripts\\python.exe Platform\\scripts\\verify_live_indices.py --lon 55.705 --lat 24.252 --radius 400 --days 150

It prints, for one field-sized circle: the catalogue search time, the first (parallel) band read, every index's
statistics and compute time, the time to switch to another index on the same scene (should be ~instant: bands are
cached), and a 6-scene time series read concurrently. Exit code 1 if any index fails or returns no valid pixels.
"""
import argparse
import math
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "Backend"))
os.environ.setdefault("JWT_SECRET", "verify-live-indices-not-a-secret-000")

from shapely.geometry import Polygon  # noqa: E402

from app.services import indices, sentinel  # noqa: E402


def circle(lon: float, lat: float, r_m: float, n: int = 64) -> Polygon:
    k = 111_320 * math.cos(math.radians(lat))
    return Polygon([(lon + r_m / k * math.cos(2 * math.pi * i / n), lat + r_m / 110_540 * math.sin(2 * math.pi * i / n)) for i in range(n)])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lon", type=float, default=55.705)
    ap.add_argument("--lat", type=float, default=24.252)
    ap.add_argument("--radius", type=float, default=400, help="metres (400 m ≈ a 50 ha centre pivot)")
    ap.add_argument("--days", type=int, default=150)
    ap.add_argument("--max-cloud", type=float, default=30)
    a = ap.parse_args()
    g = circle(a.lon, a.lat, a.radius)
    end, start = date.today(), date.today() - timedelta(days=a.days)

    t = time.perf_counter()
    scenes = sentinel.search_scenes(g, start, end, max_cloud=a.max_cloud, limit=60)
    print(f"catalogue: {len(scenes)} scenes ≤{a.max_cloud:.0f}% cloud in {a.days} days  ({time.perf_counter() - t:.2f}s)")
    if not scenes:
        print("No scenes — widen --days or --max-cloud")
        return 1
    sc = min(scenes, key=lambda s: s["cloud_cover"] if s["cloud_cover"] is not None else 100)
    print(f"clearest: {sc['id']}  {sc['date']}  {sc['cloud_cover']}% cloud")

    t = time.perf_counter()
    stack = indices.read_bands_cached(sc, g, ["nir", "red"])
    print(f"first read (all optical bands in parallel): {time.perf_counter() - t:.2f}s  bands={sorted(stack.bands)}  "
          f"pixels={int(stack.inside.sum())}  clear={stack.valid.sum() / max(stack.inside.sum(), 1):.0%}")

    failed = []
    print(f"\n{'index':7} {'mean':>8} {'min':>8} {'max':>8} {'clear':>6} {'ms':>7}")
    for ix in indices.INDEX_DEFS:
        t = time.perf_counter()
        try:
            r = indices.analyze(sc, g, ix)
            st = r["stats"]
            ms = (time.perf_counter() - t) * 1000
            ok = st["mean"] is not None
            print(f"{ix:7} {st['mean'] if ok else float('nan'):8.3f} {st['min'] or 0:8.3f} {st['max'] or 0:8.3f} {st['valid_fraction']:6.0%} {ms:7.0f}"
                  + ("" if ok else "  ← no valid pixels"))
            if not ok:
                failed.append(ix)
        except Exception as e:  # noqa: BLE001
            print(f"{ix:7} FAILED: {e}")
            failed.append(ix)

    series = sorted(scenes, key=lambda s: s["date"])[-6:]
    t = time.perf_counter()

    need = sorted({b for ix in ("ndvi", "ndre", "ndmi", "bsi") for b in indices.INDEX_BANDS[ix]})

    def one(s):
        st = indices.read_bands_cached(s, g, need)
        return s["date"], {ix: indices.statistics(indices.compute(ix, st.bands), st.valid, st.inside)["mean"] for ix in ("ndvi", "ndre", "ndmi", "bsi")}

    with ThreadPoolExecutor(max_workers=6) as pool:
        rows = list(pool.map(one, series))
    print(f"\ntime series: {len(series)} scenes × all indices in {time.perf_counter() - t:.2f}s (parallel)")
    for d, m in rows:
        print("  " + d + "  " + "  ".join(f"{k}={v:.3f}" if v is not None else f"{k}=cloud" for k, v in m.items()))
    print("\nRESULT:", "OK — every index computed from real Sentinel-2" if not failed else f"FAILED: {failed}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

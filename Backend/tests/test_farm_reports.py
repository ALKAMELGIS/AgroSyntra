"""Scouting places and sheet after a drop alert, and the farm month: ranking, one page, Excel, API, delivery."""

import io
import uuid
from datetime import date, timedelta

import numpy as np
from affine import Affine
from pypdf import PdfReader

from app.services import scouting, scouting_sheet, weather
from app.services.farm_month import pdf as mpdf
from app.services.farm_month import view as mview
from app.services.farm_month import xlsx as mxlsx
from tests.conftest import FIELD, needs_db

TR = Affine(10, 0, 500000, 0, -10, 2800000)
YY, XX = np.mgrid[:60, :60]
DISC = (YY - 30) ** 2 + (XX - 30) ** 2 < 28**2


def test_places_and_patterns():
    ring = DISC & ((YY - 30) ** 2 + (XX - 30) ** 2 > 24**2) & (XX > 30)  # the outer span on one side
    a = scouting.analyse(ring, DISC, TR, "EPSG:32637")
    assert a["pattern"] == "edge" and len(a["points"]) == 3  # a long arc gets three stops
    assert abs(sum(p["area_ha"] for p in a["points"]) - ring.sum() * 0.01) < 0.02
    for p in a["points"]:
        assert ring[p["row"], p["col"]]  # every stop is on dropped ground
    strip = np.zeros_like(DISC)
    strip[28:31, 5:55] = True
    assert scouting.analyse(strip & DISC, DISC, TR, "EPSG:32637")["pattern"] == "strip"
    spots = np.zeros_like(DISC)
    spots[10:14, 20:24] = spots[40:45, 35:40] = spots[20:23, 40:44] = True
    sp = scouting.analyse(spots, DISC, TR, "EPSG:32637")
    assert sp["pattern"] == "patches" and len(sp["points"]) == 3 and sp["points"][0]["area_ha"] == 0.25  # largest first
    assert scouting.analyse(DISC.copy(), DISC, TR, "EPSG:32637")["pattern"] == "whole"
    noise = np.zeros_like(DISC)
    noise[30, 30] = True
    assert scouting.analyse(noise, DISC, TR, "EPSG:32637")["points"] == []  # a pixel is noise
    assert scouting.change_png(ring, DISC, a["points"])[:4] == b"\x89PNG"


def test_scouting_sheet_one_page():
    a = scouting.analyse(DISC & (XX > 45), DISC, TR, "EPSG:32637")
    pts = [{k: p[k] for k in ("lat", "lon", "area_ha")} for p in a["points"]]
    for lang in ("en", "ar"):
        for pat in ("edge", "strip", "patches", "whole"):
            body = scouting_sheet.render(
                {
                    "field": "Pivot 1",
                    "org": "Farm",
                    "kind": "vegetation_drop",
                    "severity": "critical",
                    "created": "2026-11-21",
                    "data": {"share_pct": 14, "area_ha": 3.1, "mean_delta": -0.04, "threshold": 0.1, "index": "ndvi", "date": "2026-11-21", "prev_date": "2026-11-16", "pattern": pat, "points": pts * 2},
                    "png": scouting.change_png(DISC & (XX > 45), DISC, a["points"]),
                },
                lang,
            )
            assert len(PdfReader(io.BytesIO(body)).pages) == 1, (lang, pat)


def _f(name, w, n0, n1, crit=0, warn=0):
    return {
        "id": name,
        "name": name,
        "area_ha": 10.0,
        "crop": "Wheat",
        "ndvi_start": {"date": "2026-10-30", "mean": n0} if n0 else None,
        "ndvi_end": {"date": "2026-11-20", "mean": n1} if n1 else None,
        "alerts": {"critical": crit, "warning": warn},
        "ops_done": 1,
        "ops_planned": 0,
        "water": {"status": w, "soil_water_pct": 40, "next": None} if w else None,
        "applied_m3": 500,
    }


def test_farm_month_ranking():
    d = {
        "org": "Farm",
        "today": "2026-11-22",
        "month": {"first": "2026-11-01", "last": "2026-11-22"},
        "weather": None,
        "fields": [_f("A ok", "ok", 0.6, 0.62), _f("B dry", "stress", 0.6, 0.6), _f("C drop", "ok", 0.7, 0.55), _f("D alert", "ok", 0.6, 0.6, crit=1), _f("E no image", "ok", None, None)],
    }
    v = mview.build(d, "en")
    assert [r["name"] for r in v["rows"]] == ["B dry", "C drop", "D alert", "E no image", "A ok"]
    assert v["rows"][0]["why"] == "Water stress now" and v["rows"][1]["why"].startswith("Vegetation fell -0.15")
    assert v["rows"][-1]["status"] == "good" and v["lead"].startswith("3 of 5 fields")  # a field without a new image is listed, not counted
    assert v["kpis"][3]["value"] == "2,500 m³"
    for lang in ("en", "ar"):
        assert len(PdfReader(io.BytesIO(mpdf.render(d, lang))).pages) == 1
        assert mxlsx.render(d, lang)[:2] == b"PK"


@needs_db
def test_farm_reports_api(client, make_account, owner, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import Alert

    monkeypatch.setattr(weather, "forecast", lambda db, lat, lon: (_ for _ in ()).throw(RuntimeError("offline")))
    monkeypatch.setattr(
        weather,
        "season_summary",
        lambda db, lat, lon, start, base_temp=10.0: {"days": [{"date": (start + timedelta(days=i)).isoformat(), "tmax": 30, "tmin": 15, "precipitation": 1 if i == 2 else 0} for i in range(5)], "gdd": 0},
    )
    monkeypatch.setattr(weather, "climate_normals", lambda db, lat, lon, years=5: {"months": [{"month": m, "rain_mm": 4, "tmax_c": 28, "tmin_c": 14} for m in range(1, 13)]})
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "M1", "geometry": FIELD}).json()["id"]
    db = SessionLocal()
    al = Alert(
        org_id=uuid.UUID(a.org_id),
        field_id=uuid.UUID(fid),
        kind="vegetation_drop",
        severity="critical",
        title="Vegetation dropped in M1",
        body="",
        dedupe_key=f"t{uuid.uuid4()}",
        data={
            "share_pct": 12,
            "area_ha": 1.2,
            "mean_delta": -0.05,
            "index": "ndvi",
            "threshold": 0.1,
            "date": "2026-11-20",
            "prev_date": "2026-11-15",
            "pattern": "patches",
            "points": [{"lat": 48.5, "lon": 32.0, "area_ha": 0.4}],
        },
    )
    db.add(al)
    db.commit()
    aid = str(al.id)
    db.close()

    sheet = client.get(f"/api/v1/alerts/{aid}/scouting", headers=a.h, params={"lang": "ar"})
    assert sheet.status_code == 200 and sheet.content[:4] == b"%PDF" and len(PdfReader(io.BytesIO(sheet.content)).pages) == 1
    assert client.get(f"/api/v1/alerts/{uuid.uuid4()}/scouting", headers=a.h).status_code == 404

    month = date.today().strftime("%Y-%m")
    j = client.get("/api/v1/reports/farm-month", headers=a.h, params={"format": "json", "month": month})
    assert j.status_code == 200, j.text
    v = j.json()
    assert v["rows"][0]["name"] == "M1" and v["rows"][0]["alerts"]["critical"] == 1 and "urgent" in v["rows"][0]["why"]
    assert "Rain 1 mm (normal 4 mm)" in v["weather"]
    for fmt, magic in (("pdf", b"%PDF"), ("xlsx", b"PK")):
        f = client.get("/api/v1/reports/farm-month", headers=a.h, params={"format": fmt, "lang": "ar"})
        assert f.status_code == 200 and f.content[: len(magic)] == magic
    sh = client.post("/api/v1/reports/shares", headers=a.h, json={"kind": "month", "format": "pdf", "lang": "en"})
    assert sh.status_code == 201 and sh.json()["title"] == "Farm month"
    assert client.get(f"/api/v1/public/reports/{sh.json()['url'].rstrip('/').split('/')[-1]}").content[:4] == b"%PDF"
    s = client.post("/api/v1/reports/schedules", headers=a.h, json={"name": "Month", "kind": "month", "frequency": "monthly", "day_of_month": 1, "recipients": ["o@example.com"]})
    assert s.status_code in (200, 201), s.text


@needs_db
def test_report_maps_and_zones(client, make_account, monkeypatch):
    """Index pictures, the zone map drawn from its polygons and the zone table (per zone NDVI now / before from two
    scenes of known values): in the brief and water JSON, the scouting sheet's page 2 and the farm month's map page."""
    from PIL import Image as PImage
    from shapely.geometry import MultiPolygon, box, shape

    from app.db.session import SessionLocal
    from app.models import Alert, Field, IndexObservation, Zone, ZoneMap
    from app.services import geo, indices, report_maps, sentinel, storage

    monkeypatch.setattr(weather, "forecast", lambda db, lat, lon: (_ for _ in ()).throw(RuntimeError("offline")))
    monkeypatch.setattr(weather, "season_summary", lambda *a, **k: {"days": [], "gdd": 0})
    monkeypatch.setattr(weather, "climate_normals", lambda *a, **k: {"months": []})
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Z1", "geometry": FIELD}).json()["id"]
    org = uuid.UUID(a.org_id)
    db = SessionLocal()
    b = io.BytesIO()
    PImage.new("RGBA", (40, 40), (40, 140, 70, 255)).save(b, "PNG")
    today = date.today()
    for i, (sid, mean) in enumerate((("NOW", 0.62), ("BEFORE", 0.55))):
        key = storage.put(f"orgs/{org}/imagery/{fid}", b.getvalue(), "png")
        db.add(IndexObservation(org_id=org, field_id=uuid.UUID(fid), scene_id=sid, acquired_on=today - timedelta(days=1 + 5 * i), index="ndvi", mean=mean, valid_fraction=1.0, image_key=key))
    zm = ZoneMap(org_id=org, field_id=uuid.UUID(fid), name="Productivity", source="productivity", n_zones=2, scenes=[])
    db.add(zm)
    db.flush()
    x0, y0, x1, y1 = shape(FIELD).bounds
    xm = (x0 + x1) / 2
    for cls, bb in ((1, box(x0, y0, xm, y1)), (2, box(xm, y0, x1, y1))):
        mp = MultiPolygon([bb.intersection(shape(FIELD))])
        db.add(Zone(org_id=org, zone_map_id=zm.id, zone_class=cls, geom=geo.to_db(mp), area_ha=round(geo.area_ha(mp), 2), mean_value=0.5 + 0.2 * cls))
    db.commit()

    # two scenes on a UTM grid: west half NDVI 0.4 → 0.5, east half 0.8 → 0.7
    f = db.get(Field, uuid.UUID(fid))
    g, crs = geo.to_utm(geo.from_db(f.geom))
    gx0, gy0, gx1, gy1 = g.bounds
    w, h = int((gx1 - gx0) / 10) + 1, int((gy1 - gy0) / 10) + 1
    tr = Affine(10, 0, gx0, 0, -10, gy1)
    xs = gx0 + (np.arange(w) + 0.5) * 10
    west = np.broadcast_to(xs < (gx0 + gx1) / 2, (h, w))

    def stack(scene, geom, names, superset=True):
        lo, hi = (0.4, 0.8) if scene["id"] == "NOW" else (0.5, 0.7)
        ndvi = np.where(west, lo, hi).astype("float32")
        red = np.full((h, w), 0.1, "float32")
        nir = red * (1 + ndvi) / (1 - ndvi)
        ones = np.ones((h, w), bool)
        return indices.BandStack({"red": red, "nir": nir, "swir16": nir * 0.8}, ones, ones, tr, crs, g)

    monkeypatch.setattr(sentinel, "get_scene", lambda sid: {"id": sid})
    monkeypatch.setattr(indices, "read_bands_cached", stack)
    m = report_maps.collect(db, f)
    assert [x["mean"] for x in m["index"]["ndvi"]] == [0.62, 0.55]
    z = m["zones"]
    assert z["png"][:4] == b"\x89PNG" and z["n"] == 2 and z["colors"] == report_maps.ZONE_COLORS[2] and z["live"]
    r1, r2 = z["rows"]
    assert abs(r1["ndvi_now"] - 0.4) < 0.01 and abs(r1["ndvi_before"] - 0.5) < 0.01 and abs(r1["d_ndvi"] + 0.1) < 0.01
    assert abs(r2["ndvi_now"] - 0.8) < 0.01 and abs(r2["d_ndvi"] - 0.1) < 0.01 and r2["ndmi_now"] is not None
    # the zone map: both class colours drawn, nothing outside the field
    im = np.asarray(PImage.open(io.BytesIO(z["png"])).convert("RGBA"))
    seen = {tuple(px[:3]) for px in im.reshape(-1, 4) if px[3] == 255}
    assert {(0xD9, 0x2D, 0x20), (0x12, 0xB7, 0x6A)} <= seen

    al = Alert(org_id=org, field_id=f.id, kind="vegetation_drop", severity="warning", title="t", body="", dedupe_key=f"t{uuid.uuid4()}",
               data={"share_pct": 12, "area_ha": 1, "mean_delta": -0.05, "index": "ndvi", "date": today.isoformat(), "prev_date": today.isoformat(), "pattern": "whole", "points": []})
    db.add(al)
    db.commit()
    aid = str(al.id)
    db.close()
    sheet = client.get(f"/api/v1/alerts/{aid}/scouting", headers=a.h, params={"lang": "en"})
    assert sheet.status_code == 200 and len(PdfReader(io.BytesIO(sheet.content)).pages) == 2
    page2 = PdfReader(io.BytesIO(sheet.content)).pages[1].extract_text()
    assert "Zones compared" in page2 and "+0.10" in page2

    v = client.get("/api/v1/reports/farm-month", headers=a.h, params={"format": "json", "month": today.strftime("%Y-%m")}).json()
    assert v["rows"][0]["map_url"].endswith("/image.png") and "png" not in v["rows"][0]["ndvi_end"]
    mp = client.get("/api/v1/reports/farm-month", headers=a.h, params={"format": "pdf", "month": today.strftime("%Y-%m")})
    assert len(PdfReader(io.BytesIO(mp.content)).pages) == 2 and "Every field on the map" in PdfReader(io.BytesIO(mp.content)).pages[1].extract_text()

"""Season close: the verdict against target, earlier seasons and the farm's other fields; inputs per ha and per tonne;
the three changes chosen from the season's own numbers; PDF, Excel and the API."""

import io
import uuid
from datetime import date, timedelta

from pypdf import PdfReader

from app.services import weather
from app.services.season_close import data as sdata
from app.services.season_close import pdf as spdf
from app.services.season_close.view import build
from tests.conftest import FIELD, needs_db


def _d(**kw):
    d = {
        "org": "Farm", "field": {"id": "x", "name": "Pivot 2", "area_ha": 40.0}, "crop": "wheat", "variety": "", "season": "2025/26",
        "start": "2025-11-20", "end": "2026-04-20", "closed": True, "today": "2026-11-22", "target_t_ha": 6.0,
        "production": {"t_ha": 5.4, "total_t": 216.0, "source": "logged", "date": "2026-04-20"},
        "history": [{"season": "2024/25", "crop": "wheat", "t_ha": 6.0, "source": "entered", "same_crop": True}, {"season": "2023/24", "crop": "alfalfa", "t_ha": 20, "source": "entered", "same_crop": False}],
        "peers": [{"name": "Pivot 1", "t_ha": 6.6}, {"name": "Pivot 3", "t_ha": 5.0}],
        "inputs": [{"kind": "fertilizing", "product": "Urea", "unit": "kg", "total": 8000.0, "per_ha": 200.0, "passes": 2, "known": True}],
        "costs": {"fertilizing": 4000.0, "planting": 2480.0}, "currency": "AED",
        "water": {"need_mm": 500, "applied_mm": 400, "ratio": 0.8, "gross_m3": 216000, "irrigations": 30, "efficiency": 0.8},
        "zones": {"name": "Productivity", "source": "productivity", "n": 3, "png": None, "colors": ["#D92D20", "#FDB022", "#12B76A"], "live": False, "date": None, "before": None,
                  "rows": [{"zone": 1, "area_ha": 10, "mean_value": 0.5, "homogeneity_pct": 80, "stable_pct": 75}, {"zone": 2, "area_ha": 20, "mean_value": 0.6, "homogeneity_pct": 70, "stable_pct": 50},
                           {"zone": 3, "area_ha": 10, "mean_value": 0.7, "homogeneity_pct": 85, "stable_pct": 70}]},
        "ndvi": [{"date": "2026-01-10", "mean": 0.4}, {"date": "2026-02-20", "mean": 0.7}, {"date": "2026-04-01", "mean": 0.5}],
        "ndvi_last_year": [{"date": "2026-01-12", "mean": 0.45}, {"date": "2026-02-22", "mean": 0.8}, {"date": "2026-04-03", "mean": 0.5}],
        "sprays": 1,
    }
    d.update(kw)
    return d


def test_verdict_figures_and_changes():
    v = build(_d())
    assert v["status"] == "watch" and v["headline"] == "5.4 t/ha — 10 % below the target of 6.0"
    assert "-10 % against this field's average of 6.0 t/ha in 1 earlier season " in v["why"] and "2 of 3 wheat fields" in v["why"].lower()
    tiles = {k["label"]: k for k in v["tiles"]}
    assert tiles["Water per tonne"]["value"] == "1,000 m³" and tiles["Cost per tonne"]["value"] == "30 AED" and tiles["Cost per tonne"]["sub"] == "162 AED per ha"
    urea = next(x for x in v["inputs"] if x["name"] == "Urea")
    assert urea["per_ha"] == "200.0 kg" and urea["per_t"] == "37.0 kg"  # 8000 kg / 216 t
    titles = [c["title"] for c in v["changes"]]
    assert titles == ["Give more water in the peak weeks", "Rates by zone", "Check stand and sowing date"]  # water 80 %, zones held, peak 0.7 vs 0.8
    assert [x["kind"] for x in v["compare"]] == ["this", "target", "history", "peer", "peer"]


def test_good_season_and_missing_data():
    v = build(_d(production={"t_ha": 6.3, "total_t": 252, "source": "yield_map"}, water=None, zones=None, costs={}, ndvi_last_year=[]))
    assert v["status"] == "good" and v["headline"].startswith("6.3 t/ha — +5 % on the target")
    assert [c["title"] for c in v["changes"]] == ["Enter the costs of each operation"]
    none = build(_d(production=None, target_t_ha=None), "ar")
    assert none["status"] == "nodata" and none["changes"][0]["title"] == "سجّل الحصاد"


def test_inputs_are_summed_per_product():
    class Op:
        def __init__(self, kind, inputs, area=None):
            self.kind, self.inputs, self.area_ha = kind, inputs, area

    rows = sdata.inputs_of([Op("fertilizing", [{"product": "Urea", "rate": 100, "unit": "kg/ha"}]), Op("fertilizing", [{"product": "urea", "rate": 0.1, "unit": "t/ha"}], 20),
                            Op("spraying", [{"product": "X", "rate": 500, "unit": "ml/ha"}]), Op("planting", [{"product": "Seed", "rate": None, "unit": "kg/ha"}])], 40)
    by = {r["product"].lower(): r for r in rows}
    assert by["urea"]["total"] == 6000 and by["urea"]["passes"] == 2 and by["urea"]["per_ha"] == 150  # 100×40 + 100×20
    assert by["x"]["unit"] == "l" and by["x"]["total"] == 20 and by["seed"]["total"] is None
    assert [r["kind"] for r in rows] == ["planting", "fertilizing", "spraying"]


def test_pdf_and_excel():
    for lang in ("en", "ar"):
        body = spdf.pdf(_d(), lang)
        assert body[:4] == b"%PDF" and len(PdfReader(io.BytesIO(body)).pages) <= 2
    assert "Three changes for next season" in "".join(p.extract_text() for p in PdfReader(io.BytesIO(spdf.pdf(_d(), "en"))).pages)
    assert spdf.xlsx(_d(), "ar")[:2] == b"PK"


@needs_db
def test_season_close_api(client, make_account, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import FieldSeason, Operation, Season

    monkeypatch.setattr(weather, "forecast", lambda db, lat, lon: (_ for _ in ()).throw(RuntimeError("offline")))
    monkeypatch.setattr(weather, "season_summary", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("offline")))
    a = make_account()
    org = uuid.UUID(a.org_id)
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "S1", "geometry": FIELD}).json()["id"]
    pid = client.post("/api/v1/fields", headers=a.h, json={"name": "S2", "geometry": FIELD}).json()["id"]
    db = SessionLocal()
    today = date.today()
    old = Season(org_id=org, name="Old", start_date=today - timedelta(days=700), end_date=today - timedelta(days=400))
    now = Season(org_id=org, name="Now", start_date=today - timedelta(days=200), end_date=today - timedelta(days=10))
    db.add_all([old, now])
    db.flush()
    db.add(FieldSeason(org_id=org, field_id=uuid.UUID(fid), season_id=old.id, crop="wheat", actual_yield_t_ha=5.0))
    db.flush()
    db.add(FieldSeason(org_id=org, field_id=uuid.UUID(fid), season_id=now.id, crop="wheat", sowing_date=today - timedelta(days=180), harvest_date=today - timedelta(days=20), expected_yield_t_ha=5.0))
    db.add(FieldSeason(org_id=org, field_id=uuid.UUID(pid), season_id=now.id, crop="wheat", actual_yield_t_ha=7.0))
    area = client.get(f"/api/v1/fields/{fid}", headers=a.h).json()["area_ha"]
    for kind, day, inputs, cost in (
        ("fertilizing", 150, [{"product": "Urea", "rate": 200, "unit": "kg/ha"}], 1000.0),
        ("harvest", 20, [{"product": "Harvest", "rate": round(5.5 * area, 3), "unit": "t"}], 500.0),
        ("fertilizing", 5, [{"product": "Late", "rate": 50, "unit": "kg/ha"}], 999.0),  # after the harvest: not this season
    ):
        db.add(Operation(org_id=org, field_id=uuid.UUID(fid), season_id=now.id, kind=kind, status="done", planned_date=today - timedelta(days=day), completed_date=today - timedelta(days=day), area_ha=area, inputs=inputs, cost=cost, currency="AED"))
    db.commit()
    db.close()
    v = client.get(f"/api/v1/fields/{fid}/records/season", headers=a.h).json()
    assert v["production"]["source"] == "logged" and abs(v["production"]["t_ha"] - 5.5) < 0.01 and v["status"] == "good"
    assert "+10 %" in v["headline"] and "against this field's average of 5.0" in v["why"] and "2 of 2 wheat fields" in v["why"]
    assert [x["name"] for x in v["inputs"]] == ["Urea"] and v["closed"]
    tiles = {k["label"]: k["value"] for k in v["tiles"]}
    assert tiles["Cost per tonne"].endswith("AED")
    for fmt, magic in (("pdf", b"%PDF"), ("xlsx", b"PK")):
        r = client.get(f"/api/v1/fields/{fid}/records/season", headers=a.h, params={"format": fmt, "lang": "ar"})
        assert r.status_code == 200 and r.content[: len(magic)] == magic


def test_numbers_round_to_tens_without_crashing():
    # over-irrigation volumes are written as n(x, -1); a negative precision used to raise "Format specifier missing precision"
    from app.services.season_report.texts import n
    assert n(4321.7, -1) == "4,320"
    assert n(1234, -2) == "1,200"
    assert n(12.345, 1) == "12.3"

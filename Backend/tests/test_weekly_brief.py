"""Weekly field brief: the tasks and verdict it gives, one A4 page in both languages, the API, Excel, WhatsApp text and
share links — with the weather made up, so it runs without the network."""

import io
from datetime import date, timedelta

import pytest
from pypdf import PdfReader

from app.services import weather
from app.services.weekly_brief import pdf, stages, view, xlsx
from tests.conftest import FIELD, needs_db

TODAY = date(2026, 11, 23)


def fake_days(spray_days=(1, 4), rain_day=5):
    out = []
    for i in range(7):
        d = TODAY + timedelta(days=i)
        on = i in spray_days
        out.append(
            {
                "date": d.isoformat(),
                "tmax": 27,
                "tmin": 14,
                "rain_mm": 3.2 if i == rain_day else 0,
                "rain_prob": 10,
                "et0_mm": 4.1,
                "wind_max_kmh": 12,
                "spray": {"hours": 6 if on else 0, "start": "06:00" if on else None, "end": "10:00" if on else None},
                "soil_water_pct": 40 - i,
            }
        )
    return out


def brief(status="irrigate_now", advice=(), ndvi=0.64, prev=0.59, days=None):
    return {
        "org": "Al Jouf Farms",
        "field": {"id": "x", "name": "Pivot 1", "area_ha": 45.4},
        "crop": {"crop": "Wheat, winter", "sowing_date": "2026-10-20"},
        "advice": list(advice),
        "anomalies": [],
        "trend": 0.02,
        "latest_image": None,
        "today": TODAY.isoformat(),
        "week": {"start": TODAY.isoformat(), "end": (TODAY + timedelta(days=6)).isoformat(), "iso": 48},
        "ndvi": {"latest": {"date": "2026-11-21", "mean": ndvi}, "prev": {"date": "2026-11-14", "mean": prev}, "last_year": {"date": "2025-11-20", "mean": 0.61}, "age_days": 2},
        "ndvi_series": [],
        "stage": {
            "sown": "2026-10-20",
            "days": 34,
            "table": {"base": 0, "source": "USDA FAS"},
            "gdd": 612,
            "done": ["em", "Emergence", "الإنبات", 400],
            "next": ["jo", "Tillering · jointing", "التفريع · الاستطالة", 685],
            "next_eta": "2026-11-28",
        },
        "water": {
            "status": status,
            "next_irrigation": "2026-11-25",
            "kc_source": "NDVI",
            "soil": {"taw_mm": 100, "raw_mm": 60, "soil_water_pct": 38},
            "week": {"etc_mm": 28.7, "eff_rain_mm": 2.4, "refill_mm": 62, "gross_mm": 104, "volume_m3": 47170},
            "schedule": {"type": "pivot", "passes": 8, "speed_pct": 42},
        },
        "days": fake_days() if days is None else days,
        "weather_provider": "open-meteo",
    }


def test_stages_from_degree_days():
    w = stages.for_crop("Wheat, winter")
    assert w["base"] == 0 and stages.for_crop("Corn, silage")["base"] == 10 and stages.for_crop("Alfalfa") is None
    done, ahead = stages.where(w, 612)
    assert done[0] == "em" and ahead[0] == "jo"
    assert stages.where(w, 10) == (None, w["stages"][0])


def test_tasks_and_verdict():
    v = view.build(brief(), "en")
    assert v["status"] == "watch" and v["headline"] == "Needs water this week"
    texts = [x["text"] for x in v["tasks"]]
    assert texts[0].startswith("Irrigate 104 mm this week: 8 passes at 42 % speed") and v["tasks"][0]["figure"] == "≈ 47,170 m³"
    assert texts[1] == "Best spray window: Tue 06:00–10:00"
    assert any(t.startswith("Get ready for Tillering") for t in texts)  # jointing within 21 days
    assert [x["n"] for x in v["tasks"]] == list(range(1, len(v["tasks"]) + 1))
    assert v["tiles"][1]["sub"].startswith("+0.05 vs last week") and v["tiles"][2]["value"] == "38 %"
    assert v["whatsapp"].splitlines()[0] == "Pivot 1 · Needs water this week" and len(v["whatsapp"].splitlines()) <= 5
    # water stress outranks everything; a recent sudden drop comes next; nothing wrong reads "On track"
    assert view.build(brief("stress"), "en")["status"] == "alert"
    drop = {"severity": "critical", "topic": "vegetation_drop", "params": {"value": 0.52, "expected": 0.64, "date": "2026-11-20"}, "message": "drop"}
    v2 = view.build(brief("ok", [drop]), "en")
    assert v2["status"] == "alert" and v2["headline"] == "Walk the field this week" and any(x["text"] == "Walk the field" for x in v2["tasks"])
    old = {**drop, "params": {**drop["params"], "date": "2026-09-01"}}
    v3 = view.build(brief("ok", [old]), "en")
    assert v3["status"] == "good" and v3["tasks"][0]["text"].startswith("No irrigation needed before Wed")
    no_spray = view.build(brief(days=fake_days(spray_days=())), "en")
    assert any(x["text"] == "No good spray window this week" for x in no_spray["tasks"])


def test_arabic_wording():
    v = view.build(brief(), "ar")
    assert v["headline"] == "يحتاج ماءً هذا الأسبوع" and "8 دورات" in v["tasks"][0]["text"]
    assert "من" in v["tasks"][1]["text"] and "إلى" in v["tasks"][1]["text"] and "⁦" not in v["whatsapp"]


@pytest.mark.parametrize("lang", ["en", "ar"])
def test_pdf_is_one_page_and_excel_opens(lang):
    from openpyxl import load_workbook

    body = pdf.render(brief(), lang)
    assert body[:4] == b"%PDF" and len(PdfReader(io.BytesIO(body)).pages) == 1
    wb = load_workbook(io.BytesIO(xlsx.render(brief(), lang)))
    assert [ws.max_row for ws in wb.worksheets][:2] == [3 + len(view.build(brief(), lang)["tasks"]), 8]
    assert wb.worksheets[0].sheet_view.rightToLeft == (lang == "ar")


def _forecast():
    days = [(date.today() + timedelta(days=i)).isoformat() for i in range(8)]
    hours = [f"{d}T{h:02d}:00" for d in days for h in range(24)]
    calm = [6 <= int(t[11:13]) < 11 for t in hours]
    return {
        "provider": "open-meteo",
        "step_hours": 1,
        "current": {"time": f"{days[0]}T00:00"},
        "hourly": {
            "time": hours,
            "wind_speed_10m": [5 if c else 25 for c in calm],
            "precipitation": [0] * len(hours),
            "precipitation_probability": [0] * len(hours),
            "temperature_2m": [20] * len(hours),
            "relative_humidity_2m": [50] * len(hours),
        },
        "daily": {
            "time": days,
            "temperature_2m_max": [30] * 8,
            "temperature_2m_min": [16] * 8,
            "precipitation_sum": [0] * 8,
            "et0_fao_evapotranspiration": [5.0] * 8,
            "precipitation_probability_max": [0] * 8,
            "wind_speed_10m_max": [25] * 8,
        },
    }


def _summary(db, lat, lon, start, base_temp=10.0):
    end = date.today() - timedelta(days=1)
    n = max(0, (end - start).days + 1)
    rows = [{"date": (start + timedelta(days=i)).isoformat(), "tmax": 28, "tmin": 14, "precipitation": 0, "gdd_cum": round((i + 1) * max(0, 21 - base_temp), 1)} for i in range(n)]
    return {"start": start.isoformat(), "end": end.isoformat(), "base_temp": base_temp, "precipitation_mm": 0, "gdd": rows[-1]["gdd_cum"] if rows else 0, "days": rows}


@needs_db
def test_brief_api(client, make_account, owner, monkeypatch):
    monkeypatch.setattr(weather, "forecast", lambda db, lat, lon: _forecast())
    monkeypatch.setattr(weather, "season_summary", _summary)
    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "professional", "method": "manual"}).json()
    client.post(f"/api/v1/admin/invoices/{r['invoice']['id']}/mark-paid", headers=owner.h, json={})
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "B1", "geometry": FIELD}).json()["id"]

    j = client.get(f"/api/v1/fields/{fid}/brief", headers=a.h, params={"lang": "en"})
    assert j.status_code == 200, j.text
    v = j.json()
    assert v["field"] == "B1" and v["status"] in ("good", "watch", "alert", "nodata") and len(v["week_rows"]) == 7
    assert any(x["text"].startswith("Best spray window") and "06:00–11:00" in x["text"] for x in v["tasks"])
    assert "latest_image" not in v
    txt = client.get(f"/api/v1/fields/{fid}/brief", headers=a.h, params={"format": "txt", "lang": "ar"})
    assert txt.status_code == 200 and txt.text.startswith("B1 · ")
    for fmt, magic in (("pdf", b"%PDF"), ("xlsx", b"PK")):
        f = client.get(f"/api/v1/fields/{fid}/brief", headers=a.h, params={"format": fmt, "lang": "ar"})
        assert f.status_code == 200 and f.content[: len(magic)] == magic and "weekly-brief" in f.headers["content-disposition"]
    # a share link opens this week's brief, built fresh, without signing in
    sh = client.post("/api/v1/reports/shares", headers=a.h, json={"kind": "brief", "field_id": fid, "format": "pdf", "lang": "ar"})
    assert sh.status_code == 201, sh.text
    assert sh.json()["title"] == "Weekly field brief · B1"
    opened = client.get(f"/api/v1/public/reports/{sh.json()['url'].rstrip('/').split('/')[-1]}")
    assert opened.status_code == 200 and opened.content[:4] == b"%PDF"
    # and an e-mail schedule may send it every week
    s = client.post("/api/v1/reports/schedules", headers=a.h, json={"name": "Sunday brief", "kind": "brief", "field_ids": [fid], "recipients": ["farm@example.com"], "weekday": 6, "hour": 6})
    assert s.status_code in (200, 201), s.text

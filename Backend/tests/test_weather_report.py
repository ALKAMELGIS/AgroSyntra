import io
from datetime import date, timedelta

import pytest

from app.services import weather
from app.services.weather_report import charts, data
from tests.conftest import FIELD, needs_db
from tests.weather_fake import hourly


def test_fold_days_turns_hours_into_farm_days():
    h = {
        "time": [f"2026-07-01T{i:02d}:00" for i in range(24)],
        "temperature_2m": [20 + i for i in range(24)],
        "relative_humidity_2m": [95] * 12 + [40] * 12,
        "dew_point_2m": [10] * 24,
        "precipitation": [0.5] * 4 + [0] * 20,
        "wind_speed_10m": [5] * 23 + [30],
        "wind_gusts_10m": [9] * 23 + [61],
        "shortwave_radiation": [500] * 24,
        "et0_fao_evapotranspiration": [0.25] * 24,
        "vapour_pressure_deficit": [1.0] * 23 + [3.2],
    }
    (d,) = data.fold_days(h, {})
    assert d["tmax"] == 43 and d["tmin"] == 20 and d["tmean"] == 31.5
    assert d["rain"] == 2.0 and d["wet_hours"] == 12 and d["frost_hours"] == 0
    assert d["wind_max"] == 30 and d["gust_max"] == 61 and d["vpd_max"] == 3.2
    assert d["radiation"] == 43.2 and d["et0"] == 6.0  # 500 W/m² for 24 h = 43.2 MJ/m²
    assert data.fold_days({**h, "time": h["time"][:10]}, {}) == []  # a day with few hours is left out


def test_daily_joins_archive_and_forecast(monkeypatch):
    calls = []

    def fake_get(url, params, provider):
        calls.append(url)
        return hourly(params)

    monkeypatch.setattr(weather, "_get", fake_get)
    monkeypatch.setattr(weather, "_cached", lambda db, key, ttl, fetch: fetch())
    today = date(2026, 11, 18)
    days = data.daily(None, 24.2, 55.7, today - timedelta(days=20), today + timedelta(days=5), today)
    assert len(days) == 26 and days[0]["date"] == "2026-10-29" and days[-1]["date"] == "2026-11-23"
    assert any("archive" in u for u in calls) and any("forecast" in u for u in calls)
    assert [d["forecast"] for d in days].count(True) == 5
    data.derive(days, 10, 1.15)
    assert days[-1]["gdd"] > days[0]["gdd"] > 0 and days[-1]["balance"] < 0  # dry: crop use beats rain
    ev = data.events(days)
    assert ev["days"] == 26 and ev["forecast_days"] == 5


def test_missing_variable_falls_back_to_the_core_set(monkeypatch):
    def fake_get(url, params, provider):
        if "soil_temperature" in params["hourly"]:
            raise weather.UpstreamError("Open-Meteo error 400: Cannot initialize")
        return hourly(params)

    monkeypatch.setattr(weather, "_get", fake_get)
    days = data._fetch("archive", 24, 55, date(2025, 1, 1), date(2025, 1, 3))
    assert len(days) == 3 and days[0]["soil_t"] is None and days[0]["tmax"] is not None


def test_long_periods_chart_by_week_and_month(monkeypatch):
    monkeypatch.setattr(weather, "_get", lambda url, params, provider: hourly(params))
    monkeypatch.setattr(weather, "_cached", lambda db, key, ttl, fetch: fetch())
    days = data.daily(None, 24, 55, date(2024, 1, 1), date(2025, 12, 31), date(2026, 11, 18))
    data.derive(days, 10, 1.0)
    assert charts.step_of(len(days)) == "week" and charts.step_of(800) == "month"
    pts = charts.bins(days, ["rain"], "sum", "bars")
    assert len(pts) in (105, 106) and abs(sum(p["rain"] or 0 for p in pts) - sum(d["rain"] or 0 for d in days)) < 0.01
    for k in ("temperature", "precipitation", "water_balance", "wind"):
        png = charts.chart(k, days, "ar")
        assert png and png[:4] == b"\x89PNG"


@needs_db
def test_weather_report_api(client, make_account, owner, monkeypatch):
    monkeypatch.setattr(weather, "_get", lambda url, params, provider: hourly(params))
    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "professional", "method": "manual"}).json()
    client.post(f"/api/v1/admin/invoices/{r['invoice']['id']}/mark-paid", headers=owner.h, json={})
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "W1", "geometry": FIELD}).json()["id"]
    els = client.get("/api/v1/weather-report/elements", headers=a.h).json()
    assert len(els["elements"]) >= 12 and any(e["key"] == "temperature" and e["default"] for e in els["elements"])
    today = date.today()
    q = {"start": (today - timedelta(days=60)).isoformat(), "end": (today + timedelta(days=7)).isoformat()}
    from docx import Document
    from openpyxl import load_workbook

    for lang in ("en", "ar"):
        pdf = client.get(f"/api/v1/fields/{fid}/weather-report", headers=a.h, params={**q, "format": "pdf", "lang": lang, "elements": "temperature,precipitation,humidity,soil_moisture"})
        assert pdf.status_code == 200, pdf.text
        assert pdf.content[:4] == b"%PDF" and "weather" in pdf.headers["content-disposition"]
        dx = client.get(f"/api/v1/fields/{fid}/weather-report", headers=a.h, params={**q, "format": "docx", "lang": lang})
        text = " ".join(p.text for p in Document(io.BytesIO(dx.content)).paragraphs) + " ".join(c.text for t in Document(io.BytesIO(dx.content)).tables for row in t.rows for c in row.cells)
        assert ("Weather report" if lang == "en" else "تقرير الطقس") in text and ("Irrigation" if lang == "en" else "الري") in text
        wb = load_workbook(io.BytesIO(client.get(f"/api/v1/fields/{fid}/weather-report", headers=a.h, params={**q, "format": "xlsx", "lang": lang}).content))
        daily = wb.worksheets[1]
        assert daily.max_row == 69 and wb.worksheets[0].sheet_view.rightToLeft == (lang == "ar")
    bad = client.get(f"/api/v1/fields/{fid}/weather-report", headers=a.h, params={"start": "2026-01-10", "end": "2026-01-01"})
    assert bad.status_code == 400
    far = client.get(f"/api/v1/fields/{fid}/weather-report", headers=a.h, params={"start": today.isoformat(), "end": (today + timedelta(days=40)).isoformat()})
    assert far.status_code == 400
    none = client.get(f"/api/v1/fields/{fid}/weather-report", headers=a.h, params={**q, "elements": "nothing"})
    assert none.status_code == 400
    # a share link opens a fresh report without signing in
    sh = client.post("/api/v1/reports/shares", headers=a.h, json={"kind": "weather", "field_id": fid, **q, "elements": ["temperature", "precipitation"], "format": "pdf", "lang": "ar"})
    assert sh.status_code == 201, sh.text
    assert sh.json()["title"].startswith("Weather report")
    token = sh.json()["url"].rstrip("/").split("/")[-1]
    opened = client.get(f"/api/v1/public/reports/{token}")
    assert opened.status_code == 200 and opened.content[:4] == b"%PDF"
    assert client.post("/api/v1/reports/shares", headers=a.h, json={"kind": "weather", "field_id": fid}).status_code == 400


@pytest.mark.parametrize("n,step", [(30, "day"), (120, "day"), (121, "week"), (731, "week"), (732, "month")])
def test_chart_steps(n, step):
    assert charts.step_of(n) == step

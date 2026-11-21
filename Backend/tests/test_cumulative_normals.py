"""Cumulative rain and degree-day normals: average and range over the same days of past years (known answers)."""
from datetime import date, timedelta

from app.services import weather


def test_cumulative_normals_average_and_range(monkeypatch):
    today = date.today()
    first = date(today.year - 5, 1, 1)
    last = date(today.year - 1, 12, 31)
    days, tmax, tmin, rain = [], [], [], []
    d = first
    while d <= last:
        k = today.year - d.year  # 1 = last year ... 5
        days.append(d.isoformat())
        tmax.append(20.0 + k)  # mean temperature 15 + k → degree-days above 10 = 5 + k a day
        tmin.append(10.0 + k)
        rain.append(float(k))  # k mm every day
        d += timedelta(days=1)
    monkeypatch.setattr(weather, "_cached", lambda db, key, ttl, fetch: fetch())
    monkeypatch.setattr(weather, "_get", lambda url, params, provider: {"daily": {"time": days, "temperature_2m_max": tmax, "temperature_2m_min": tmin, "precipitation_sum": rain}})

    start = date(today.year, 3, 1)
    end = start + timedelta(days=9)  # 10 days
    out = weather.cumulative_normals(None, 25.0, 55.0, start, end, base_temp=10)

    assert out["years"] == [today.year - k for k in range(5, 0, -1)]
    assert len(out["days"]) == 10
    last_day = out["days"][-1]
    # rain: years give 1..5 mm/day → after 10 days 10..50 mm, average 30
    assert last_day["rain_lo"] == 10 and last_day["rain_hi"] == 50 and last_day["rain_mean"] == 30
    # degree-days: 6..10 a day → 60..100, average 80
    assert last_day["gdd_lo"] == 60 and last_day["gdd_hi"] == 100 and last_day["gdd_mean"] == 80
    assert out["days"][0]["date"] == start.isoformat()


def test_cumulative_normals_skips_years_without_full_window(monkeypatch):
    today = date.today()
    days = [(date(today.year - 1, 1, 1) + timedelta(days=i)).isoformat() for i in range(365)]
    monkeypatch.setattr(weather, "_cached", lambda db, key, ttl, fetch: fetch())
    monkeypatch.setattr(weather, "_get", lambda url, params, provider: {"daily": {"time": days, "temperature_2m_max": [20.0] * 365, "temperature_2m_min": [10.0] * 365, "precipitation_sum": [2.0] * 365}})
    out = weather.cumulative_normals(None, 25.0, 55.0, date(today.year, 5, 1), date(today.year, 5, 5))
    assert out["years"] == [today.year - 1]  # only last year is in the archive
    assert out["days"][-1]["rain_mean"] == 10.0

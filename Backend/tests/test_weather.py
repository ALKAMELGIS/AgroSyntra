"""Weather: OpenWeatherMap normalization, agronomic helpers, API caching and provider configuration."""

import os
from datetime import UTC, date, datetime

import httpx
import pytest

from app.core.config import get_settings
from app.services import weather
from tests.conftest import FIELD, needs_db

T0 = int(datetime(2026, 6, 10, 0, 0, tzinfo=UTC).timestamp())  # forecast starts 03:00 local (UTC+3)
TZ = 10800


def owm_current():
    return {
        "dt": T0,
        "timezone": TZ,
        "main": {"temp": 21.4, "humidity": 58},
        "wind": {"speed": 3.0, "deg": 210},
        "clouds": {"all": 50},
        "rain": {"1h": 0.2},
        "weather": [{"id": 500, "description": "light rain"}],
    }


def owm_forecast(slots=40):
    lst = []
    for i in range(slots):
        hour_of_day = (i * 3 + 3) % 24  # local hour
        warm = hour_of_day in (12, 15)
        lst.append(
            {
                "dt": T0 + i * 10800,
                "main": {"temp": 26.0 if warm else 14.0, "temp_min": 25.0 if warm else 12.0, "temp_max": 27.0 if warm else 15.0, "humidity": 60},
                "wind": {"speed": 2.0 if i % 8 else 6.0},  # 7.2 km/h, every 8th slot 21.6 km/h
                "pop": 0.6 if i == 5 else 0.1,
                "clouds": {"all": 10 * (i % 10)},
                **({"rain": {"3h": 1.5}} if i == 5 else {}),
            }
        )
    return {"list": lst, "city": {"timezone": TZ}}


# ------------------------------------------------------------------ pure functions


def test_normalize_openweathermap_shape_and_units():
    n = weather.normalize_openweathermap(owm_current(), owm_forecast(), 48.5)
    assert n["provider"] == "openweathermap" and n["step_hours"] == 3
    c = n["current"]
    assert c["temperature_2m"] == 21.4 and c["relative_humidity_2m"] == 58
    assert c["wind_speed_10m"] == 10.8  # 3 m/s → km/h
    assert c["description"] == "light rain" and c["time"] == "2026-06-10T03:00"
    h = n["hourly"]
    assert len(h["time"]) == 40 and h["time"][0] == "2026-06-10T03:00"
    assert h["wind_speed_10m"][1] == 7.2 and h["precipitation_probability"][5] == 60 and h["precipitation"][5] == 1.5
    assert h["cloud_cover"][3] == 30 and h["relative_humidity_2m"][0] == 60 and c["cloud_cover"] == 50
    d = n["daily"]
    assert d["time"][0] == "2026-06-10" and len(d["time"]) == 6  # 5 days of 3-hourly slots spill into a 6th local day
    assert d["temperature_2m_max"][1] == 27.0 and d["temperature_2m_min"][1] == 12.0
    assert d["precipitation_sum"][0] == 1.5
    assert d["hours_covered"][1] == 24
    assert all(v > 0 for v in d["et0_fao_evapotranspiration"])


def test_extraterrestrial_radiation_and_hargreaves_are_physical():
    # FAO-56 example 8: lat −20°, 3 Sep → Ra ≈ 32.2 MJ m-2 day-1
    assert weather.extraterrestrial_radiation(-20, date(2026, 9, 3)) == pytest.approx(32.2, abs=0.3)
    summer = weather.et0_hargreaves(15, 30, 48.5, date(2026, 7, 1))
    winter = weather.et0_hargreaves(-5, 3, 48.5, date(2026, 1, 1))
    assert 4 < summer < 8 and 0 <= winter < 1
    assert weather.et0_hargreaves(20, 18, 48.5, date(2026, 7, 1)) == 0  # inverted range does not go negative


def test_spray_windows_use_provider_step():
    n = weather.normalize_openweathermap(owm_current(), owm_forecast(), 48.5)
    w = weather.spray_windows(n)
    assert len(w) == 24 and all(x["hours"] == 3 for x in w)  # 72 h / 3 h
    assert w[0]["suitable"] is False  # 03:00 → 14 °C ok but slot 0 wind 21.6 km/h
    assert w[1]["suitable"] is True  # 06:00, 14 °C, 7.2 km/h, dry
    assert w[5]["suitable"] is False  # rain slot
    hourly = {"step_hours": 1, "hourly": {"time": [f"t{i}" for i in range(100)], "wind_speed_10m": [5] * 100, "precipitation": [0] * 100, "precipitation_probability": [0] * 100, "temperature_2m": [20] * 100}}
    assert len(weather.spray_windows(hourly)) == 72


def test_provider_selection(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "weather_provider", None)
    monkeypatch.setattr(s, "openweather_api_key", None)
    assert s.active_weather_provider == "open-meteo"
    monkeypatch.setattr(s, "openweather_api_key", "k")
    assert s.active_weather_provider == "open-meteo"  # a key alone no longer switches: Open-Meteo is hourly and richer
    monkeypatch.setattr(s, "weather_provider", "openweathermap")
    assert s.active_weather_provider == "openweathermap"
    monkeypatch.setattr(s, "weather_provider", "open-meteo")
    assert s.active_weather_provider == "open-meteo"


# ------------------------------------------------------------------ API (database)


class FakeHttp:
    def __init__(self, status=200):
        self.calls: list[str] = []
        self.status = status

    def __call__(self, url, params=None, timeout=None):
        self.calls.append(url)
        req = httpx.Request("GET", url)
        if self.status != 200:
            return httpx.Response(self.status, json={"cod": self.status, "message": "Invalid API key"}, request=req)
        assert params["appid"] == "test-key" and params["units"] == "metric"
        body = owm_current() if url.endswith("/weather") else owm_forecast()
        return httpx.Response(200, json=body, request=req)


@needs_db
def test_field_weather_openweathermap_with_cache(client, make_account, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "openweather_api_key", "test-key")
    monkeypatch.setattr(s, "weather_provider", "openweathermap")
    fake = FakeHttp()
    monkeypatch.setattr(weather.httpx, "get", fake)
    a = make_account()
    # unique location so the shared cache table cannot satisfy the first call
    geom = {"type": "Polygon", "coordinates": [[[33.1, 47.1], [33.107, 47.1], [33.107, 47.103], [33.1, 47.103], [33.1, 47.1]]]}
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "W", "geometry": geom}).json()["id"]
    r = client.get(f"/api/v1/fields/{fid}/weather", headers=a.h)
    assert r.status_code == 200, r.text
    w = r.json()
    assert w["provider"] == "openweathermap" and w["step_hours"] == 3
    assert w["current"]["temperature_2m"] == 21.4
    assert len(w["spray_windows"]) == 24 and len(w["daily"]["time"]) == 6
    assert sorted(u.rsplit("/", 1)[1] for u in fake.calls) == ["forecast", "weather"]
    # second request within the TTL is served from the PostgreSQL cache
    assert client.get(f"/api/v1/fields/{fid}/weather", headers=a.h).status_code == 200
    assert len(fake.calls) == 2


@needs_db
def test_field_weather_errors(client, make_account, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "weather_provider", "openweathermap")
    monkeypatch.setattr(s, "openweather_api_key", None)
    a = make_account()
    geom = {"type": "Polygon", "coordinates": [[[34.2, 46.2], [34.207, 46.2], [34.207, 46.203], [34.2, 46.203], [34.2, 46.2]]]}
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "E", "geometry": geom}).json()["id"]
    r = client.get(f"/api/v1/fields/{fid}/weather", headers=a.h)
    assert r.status_code == 400 and "OPENWEATHER_API_KEY" in r.json()["detail"]["message"]
    monkeypatch.setattr(s, "openweather_api_key", "bad-key")
    monkeypatch.setattr(weather.httpx, "get", FakeHttp(status=401))
    r = client.get(f"/api/v1/fields/{fid}/weather", headers=a.h)
    assert r.status_code == 502 and "rejected the API key" in r.json()["detail"]["message"]
    # another tenant cannot read this field's weather
    b = make_account()
    assert client.get(f"/api/v1/fields/{fid}/weather", headers=b.h).status_code == 404


@needs_db
def test_field_weather_season_summary(client, make_account, monkeypatch):
    def fake_get(url, params=None, timeout=None):
        assert url.endswith("/archive")
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json={"daily": {"time": ["2026-05-01", "2026-05-02", "2026-05-03"], "temperature_2m_max": [20, 24, None], "temperature_2m_min": [8, 12, None], "precipitation_sum": [2.0, 0.5, None]}},
        )

    monkeypatch.setattr(weather.httpx, "get", fake_get)
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "S", "geometry": FIELD}).json()["id"]
    r = client.get(f"/api/v1/fields/{fid}/weather/season?start=2026-05-01&base_temp=10", headers=a.h)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["gdd"] == 4 + 8 and d["precipitation_mm"] == 2.5 and len(d["days"]) == 2
    # a two-year period of the field calendar (e.g. 2Y from January last year) is answered, not refused
    from datetime import date, timedelta
    old = (date.today() - timedelta(days=700)).isoformat()
    r = client.get(f"/api/v1/fields/{fid}/weather/season?start={old}&base_temp=10", headers=a.h)
    assert r.status_code == 200, r.text
    r = client.get(f"/api/v1/fields/{fid}/weather/season?start={(date.today() - timedelta(days=1200)).isoformat()}", headers=a.h)
    assert r.status_code == 400


# ------------------------------------------------------------------ live (real OpenWeatherMap)


@pytest.mark.skipif(not os.environ.get("OPENWEATHER_API_KEY"), reason="set OPENWEATHER_API_KEY to run the live OpenWeatherMap test")
def test_live_openweathermap():
    s = get_settings()
    key = os.environ["OPENWEATHER_API_KEY"]
    params = {"lat": 48.5, "lon": 32.0, "appid": key, "units": "metric"}
    cur = weather._get(f"{s.openweather_url}/weather", params, "OpenWeatherMap")
    fc = weather._get(f"{s.openweather_url}/forecast", params, "OpenWeatherMap")
    n = weather.normalize_openweathermap(cur, fc, 48.5)
    assert -50 < n["current"]["temperature_2m"] < 60
    assert len(n["hourly"]["time"]) >= 35 and len(n["daily"]["time"]) >= 5
    assert len(weather.spray_windows(n)) == 24


def test_openweather_key_accepts_pasted_sample_url():
    from app.core.config import Settings

    k = "0123456789abcdef0123456789abcdef"
    assert Settings(openweather_api_key=k).openweather_api_key == k
    assert Settings(openweather_api_key=f"  '{k}' ").openweather_api_key == k
    url = f"api.openweathermap.org/data/2.5/weather?q=London,uk&APPID={k}"
    assert Settings(openweather_api_key=url).openweather_api_key == k
    assert Settings(openweather_api_key="").openweather_api_key is None


def test_open_meteo_asks_for_everything_the_page_shows(monkeypatch):
    from tests import weather_fake
    seen = {}

    def fake_get(url, params, provider):
        seen.update(params)
        return weather_fake.forecast(params)

    monkeypatch.setattr(weather, "_get", fake_get)
    fc = weather._open_meteo(24.45, 54.38)
    assert fc["provider"] == "open-meteo" and fc["step_hours"] == 1 and seen["forecast_days"] == 16
    for k in ("apparent_temperature", "wind_gusts_10m", "uv_index", "soil_temperature_0cm", "soil_moisture_0_to_1cm", "et0_fao_evapotranspiration"):
        assert k in seen["hourly"] and len(fc["hourly"][k]) == 16 * 24
    for k in ("sunrise", "sunset", "weather_code", "wind_gusts_10m_max", "precipitation_hours", "uv_index_max"):
        assert k in seen["daily"] and len(fc["daily"][k]) == 16
    assert {"apparent_temperature", "wind_gusts_10m", "pressure_msl", "weather_code"} <= fc["current"].keys()

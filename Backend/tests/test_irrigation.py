"""Irrigation planning: water balance, weekly need, pump/pivot schedule, logging, alert."""

from datetime import date, timedelta

import pytest

from app.services import weather
from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"


@pytest.fixture()
def wx(monkeypatch):
    today = date.today()
    days = [(today + timedelta(days=i)).isoformat() for i in range(7)]
    monkeypatch.setattr(
        weather,
        "forecast",
        lambda db, lat, lon: {
            "daily": {
                "time": days,
                "temperature_2m_max": [42] * 7,
                "temperature_2m_min": [28] * 7,
                "precipitation_sum": [0, 0, 0, 12, 0, 0, 0],
                "wind_speed_10m_max": [15] * 7,
                "et0_fao_evapotranspiration": [8.0] * 7,
            }
        },
    )

    def season(db, lat, lon, start, base_temp=10.0):
        n = (today - start).days
        return {"days": [{"date": (start + timedelta(days=i)).isoformat(), "tmax": 41.0, "tmin": 27.0, "precipitation": 0.0} for i in range(n)]}

    monkeypatch.setattr(weather, "season_summary", season)
    # the past days' ET0 comes from Hargreaves, which follows the sun's height: fixed here so the test means the same in December
    monkeypatch.setattr(weather, "et0_hargreaves", lambda tmin, tmax, lat, day: 4.0)


def test_irrigation_plan_schedule_log_and_alert(client, make_account, wx):
    a = make_account()
    f = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Drip A", "geometry": FIELD, "irrigation": "drip", "soil_type": "Sandy loam"}).json()
    p = client.get(f"{BASE}/fields/{f['id']}/irrigation", headers=a.h)
    assert p.status_code == 200, p.text
    p = p.json()
    assert p["soil"]["taw_mm"] == pytest.approx(110 * 0.8) and p["soil"]["raw_mm"] == pytest.approx(0.5 * 88)
    assert "FAO-56" in p["kc_source"] and len(p["forecast"]) == 7 and len(p["history"]) == 14
    w = p["week"]
    assert w["eff_rain_mm"] == pytest.approx(9.0) and w["etc_mm"] == pytest.approx(7 * round(p["kc"] * 8.0, 2), abs=0.05)
    assert w["net_mm"] == pytest.approx(w["refill_mm"] + w["etc_mm"] - w["eff_rain_mm"], abs=0.2)
    assert w["gross_mm"] == pytest.approx(w["net_mm"] / 0.9, abs=0.2) and w["volume_m3"] == pytest.approx(w["gross_mm"] * f["area_ha"] * 10, rel=0.01)
    assert w["pump_hours"] is None and p["schedule"]["type"] == "daily"
    assert p["status"] in ("irrigate_now", "stress")  # 10 dry hot days since an unknown start
    # pump flow → hours; switch to pivot with a known depth at 100 % speed
    cfg = client.put(f"{BASE}/fields/{f['id']}/irrigation/config", headers=a.h, json={"system": "pivot", "flow_m3h": 250, "pivot_mm_at_100": 6}).json()
    assert cfg["system"] == "pivot" and cfg["efficiency"] == 0.85
    p2 = client.get(f"{BASE}/fields/{f['id']}/irrigation", headers=a.h).json()
    s = p2["schedule"]
    assert s["type"] == "pivot" and s["passes"] >= 1 and 0 < s["speed_pct"] <= 100 and s["hours_per_pass"] > 0
    assert p2["week"]["pump_hours"] == pytest.approx(p2["week"]["volume_m3"] / 250, abs=0.1)
    # monitoring raises an "irrigate now" alert (before the irrigation is logged)
    from app.services import sentinel

    sentinel_search = sentinel.search_scenes
    sentinel.search_scenes = lambda *x, **k: []
    try:
        assert client.post(f"{BASE}/alerts/scan", headers=a.h).json()["started"]
    finally:
        sentinel.search_scenes = sentinel_search
    al = [x for x in client.get(f"{BASE}/alerts", headers=a.h).json()["items"] if x["kind"] == "irrigation"]
    assert len(al) == 1 and al[0]["field_id"] == f["id"] and "soil water" in al[0]["title"] and "pump hours" in al[0]["body"]
    # logging an irrigation refills the root zone
    yday = (date.today() - timedelta(days=1)).isoformat()
    assert client.post(f"{BASE}/fields/{f['id']}/irrigation/log", headers=a.h, json={"date": yday, "amount": 45, "unit": "mm"}).status_code == 201
    p3 = client.get(f"{BASE}/fields/{f['id']}/irrigation", headers=a.h).json()
    assert p3["soil"]["depletion_mm"] < p2["soil"]["depletion_mm"] and p3["status"] in ("ok", "irrigate_soon")
    assert p3["history"][-1]["irrigation"] == pytest.approx(45 * 0.85, abs=0.1)
    assert client.post(f"{BASE}/fields/{f['id']}/irrigation/log", headers=a.h, json={"date": yday, "amount": 3, "unit": "hours"}).status_code == 201
    future = (date.today() + timedelta(days=2)).isoformat()
    assert client.post(f"{BASE}/fields/{f['id']}/irrigation/log", headers=a.h, json={"date": future, "amount": 5}).status_code == 400
    ov = client.get(f"{BASE}/irrigation/overview", headers=a.h).json()
    assert ov[0]["field_id"] == f["id"] and "net_mm" in ov[0]

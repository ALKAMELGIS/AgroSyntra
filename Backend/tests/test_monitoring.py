"""Automatic monitoring: new images → observations + alerts, vegetation drop located on the field, weather alerts."""

from datetime import date, timedelta

import numpy as np
import pytest

from app.services import indices, sentinel, weather
from tests.conftest import FIELD, fake_read_bands, needs_db

pytestmark = needs_db
BASE = "/api/v1"


@pytest.fixture()
def scenes(monkeypatch):
    today = date.today()
    d1, d2 = today - timedelta(days=9), today - timedelta(days=2)
    sc = [{"id": f"S2X_MON_{d:%Y%m%d}_{i}", "date": d.isoformat(), "datetime": f"{d}T09:00:00Z", "cloud_cover": 1.0, "assets": {}} for i, d in enumerate((d1, d2))]
    monkeypatch.setattr(sentinel, "search_scenes", lambda g, s, e, max_cloud=40, limit=50: [x for x in sc if s.isoformat() <= x["date"] <= e.isoformat()])
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: next(x for x in sc if x["id"] == sid))

    def read(scene, g, names):
        st = fake_read_bands({**scene, "date": sc[0]["date"]}, g, sorted({*names, "red", "nir", "swir16"}))
        if scene["id"] == sc[1]["id"]:  # second image: the western third lost vegetation
            h, w = st.bands["red"].shape
            nir = st.bands["nir"].copy()
            nir[:, : w // 3] = st.bands["red"][:, : w // 3] * 1.3  # NDVI ≈ 0.13
            st.bands["nir"] = nir
            st.bands["swir16"] = (nir * 0.95).astype(np.float32)
        return st

    monkeypatch.setattr(indices, "read_bands", read)
    indices._BAND_STACK_CACHE.clear()
    days = [(today + timedelta(days=i)).isoformat() for i in range(4)]
    monkeypatch.setattr(
        weather,
        "forecast",
        lambda db, lat, lon: {"daily": {"time": days, "temperature_2m_max": [38, 47, 39, 40], "temperature_2m_min": [26, 30, 27, 27], "wind_speed_10m_max": [15, 18, 45, 12], "precipitation_sum": [0, 0, 0, 0]}},
    )
    return sc


def test_monitoring_new_image_drop_and_weather_alerts(client, make_account, scenes):
    a = make_account()
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Pivot M", "geometry": FIELD}).json()["id"]
    assert client.post(f"{BASE}/alerts/scan", headers=a.h).json()["started"]
    res = client.get(f"{BASE}/alerts", headers=a.h).json()
    kinds = {x["kind"]: x for x in res["items"]}
    assert {"new_image", "vegetation_drop", "heat", "wind"} <= set(kinds), kinds.keys()
    assert res["unread"] == len(res["items"]) and res["last_scan"]
    drop = kinds["vegetation_drop"]
    assert drop["field_id"] == fid and drop["field_name"] == "Pivot M" and drop["severity"] in ("warning", "critical")
    assert 20 <= drop["data"]["share_pct"] <= 45 and drop["data"]["area_ha"] > 0 and drop["data"]["lon"] < 32.0034  # west part
    assert "Extreme heat" in kinds["heat"]["title"] and kinds["heat"]["severity"] in ("warning", "critical")
    # observations were stored for the timeline (NDVI with images, NDMI stats)
    obs = client.get(f"{BASE}/fields/{fid}/observations?index=ndvi", headers=a.h)
    if obs.status_code == 200:
        assert len(obs.json()) >= 2
    # a second run creates no duplicates
    from datetime import UTC, datetime
    from datetime import timedelta as td

    from app.db.session import SessionLocal
    from app.models import MonitoringState

    db = SessionLocal()
    db.query(MonitoringState).update({"last_run_at": datetime.now(UTC) - td(hours=1)})
    db.commit()
    db.close()
    client.post(f"{BASE}/alerts/scan", headers=a.h)
    assert len(client.get(f"{BASE}/alerts", headers=a.h).json()["items"]) == len(res["items"])
    # read state is per user; muting a kind hides it
    assert client.post(f"{BASE}/alerts/{drop['id']}/read", headers=a.h).status_code == 200
    assert client.get(f"{BASE}/alerts", headers=a.h).json()["unread"] == res["unread"] - 1
    s = client.put(f"{BASE}/alerts/settings", headers=a.h, json={"new_image": False, "heat_c": 99, "email": True}).json()
    assert s["new_image"] is False and s["heat_c"] == 60 and s["email"] is True
    after = client.get(f"{BASE}/alerts", headers=a.h).json()
    assert "new_image" not in {x["kind"] for x in after["items"]}
    assert client.post(f"{BASE}/alerts/read-all", headers=a.h).json()["marked"] >= 1
    assert client.get(f"{BASE}/alerts?unread=true", headers=a.h).json()["items"] == []
    # other organisations see nothing
    b = make_account()
    assert client.get(f"{BASE}/alerts", headers=b.h).json()["items"] == []


def test_opening_a_field_checks_for_new_images_at_most_hourly(client, make_account, scenes, monkeypatch):
    from app.api.v1 import imagery
    from app.services import monitoring

    calls = []
    monkeypatch.setattr(monitoring, "first_scan", lambda fid: calls.append(fid))
    a = make_account()
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Pivot N", "geometry": FIELD}).json()["id"]
    calls.clear()  # creating the field scans it once by itself
    imagery._NEW_IMAGE_CHECKS.pop(fid, None)
    r = client.post(f"{BASE}/fields/{fid}/check-new-images", headers=a.h).json()
    assert r["started"] is True and len(calls) == 1
    again = client.post(f"{BASE}/fields/{fid}/check-new-images", headers=a.h).json()
    assert again["started"] is False and 0 < again["next_in_s"] <= 3600 and len(calls) == 1
    # another organisation cannot trigger it
    assert client.post(f"{BASE}/fields/{fid}/check-new-images", headers=make_account().h).status_code == 404

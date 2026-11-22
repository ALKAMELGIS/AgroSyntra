"""One-tap farm records and the reports built on them: water use (need vs applied) and the spray record."""

from datetime import date, timedelta

from app.services import weather
from tests.conftest import FIELD, needs_db
from tests.test_weekly_brief import _forecast


def _summary(db, lat, lon, start, base_temp=10.0):
    n = (date.today() - start).days
    return {"days": [{"date": (start + timedelta(days=i)).isoformat(), "tmax": 34, "tmin": 18, "precipitation": 0} for i in range(n)], "gdd": 0}


@needs_db
def test_quick_log_and_records(client, make_account, monkeypatch):
    fc = _forecast()
    fc["current"].update(wind_speed_10m=9, temperature_2m=24, relative_humidity_2m=40, precipitation=0)
    monkeypatch.setattr(weather, "forecast", lambda db, lat, lon: fc)
    monkeypatch.setattr(weather, "season_summary", _summary)
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "R1", "geometry": FIELD}).json()["id"]
    today = date.today()

    for i in (6, 3):
        r = client.post(f"/api/v1/fields/{fid}/log", headers=a.h, json={"kind": "irrigation", "date": (today - timedelta(days=i)).isoformat(), "amount": 20, "unit": "mm"})
        assert r.status_code == 201, r.text
        assert r.json()["kind"] == "irrigation" and r.json()["status"] == "done"
    assert client.post(f"/api/v1/fields/{fid}/log", headers=a.h, json={"kind": "irrigation", "amount": 5, "unit": "kg/ha"}).status_code == 400
    assert client.post(f"/api/v1/fields/{fid}/log", headers=a.h, json={"kind": "spraying", "amount": 1, "unit": "l/ha"}).status_code == 400
    sp = client.post(f"/api/v1/fields/{fid}/log", headers=a.h, json={"kind": "spraying", "product": "Fungicide X", "target": "rust", "amount": 0.75, "unit": "l/ha", "phi_days": 21, "reentry_h": 12})
    assert sp.status_code == 201
    it = sp.json()["inputs"][0]
    assert it["phi_days"] == 21 and it["weather"]["wind_kmh"] == 9  # the weather of the moment is kept with a spray logged today
    cut = client.post(f"/api/v1/fields/{fid}/log", headers=a.h, json={"kind": "cut", "amount": 420, "unit": "bales"})
    assert cut.status_code == 201 and cut.json()["kind"] == "harvest" and cut.json()["inputs"][0]["cut"] is True

    w = client.get(f"/api/v1/fields/{fid}/records/water", headers=a.h).json()
    assert w["irrigations"] == 2 and w["applied_mm"] == round(2 * 20 * w["efficiency"])  # net of the irrigation efficiency
    assert w["need_mm"] > 0 and w["ratio"] is not None and len(w["weeks"]) >= 1
    s = client.get(f"/api/v1/fields/{fid}/records/spray", headers=a.h).json()
    assert len(s["rows"]) == 1 and s["harvest_from"] == (today + timedelta(days=21)).isoformat() and s["rows"][0]["wind_kmh"] == 9
    for rec in ("water", "spray"):
        for fmt, magic in (("pdf", b"%PDF"), ("xlsx", b"PK")):
            f = client.get(f"/api/v1/fields/{fid}/records/{rec}", headers=a.h, params={"format": fmt, "lang": "ar"})
            assert f.status_code == 200 and f.content[: len(magic)] == magic, (rec, fmt)

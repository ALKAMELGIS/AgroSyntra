"""FieldClimate (METOS) sensors: HMAC signing, connect (keys checked, stored encrypted), station sync with latest
readings and automatic field linking, station data series (both response shapes), manual field link, disconnect,
org isolation and permissions."""

import hashlib
import hmac

import pytest

from app.services.sensors import fieldclimate as fc
from tests.conftest import FIELD, needs_db

B = "/api/v1"
PUB, PRIV = "pub-key-12345678", "priv-key-abcdefgh"


def test_hmac_signature():
    h = fc.sign("GET", "/user/stations", PUB, PRIV, "Sun, 08 Nov 2026 07:00:00 GMT")
    want = hmac.new(PRIV.encode(), b"GET/user/stationsSun, 08 Nov 2026 07:00:00 GMT" + PUB.encode(), hashlib.sha256).hexdigest()
    assert h["Authorization"] == f"hmac {PUB}:{want}" and h["Date"] == "Sun, 08 Nov 2026 07:00:00 GMT"


def test_parse_data_both_shapes():
    listed = {
        "dates": ["2026-11-08 06:00:00", "2026-11-08 07:00:00"],
        "data": [
            {"name": "Precipitation", "unit": "mm", "ch": 5, "code": 6, "values": {"sum": [0, 1.2]}},
            {"name": "HC Air temperature", "unit": "°C", "ch": 1, "code": 506, "values": {"avg": [21.5, 23.0], "max": [22, 24], "min": [21, 22]}},
            {"name": "Soil moisture", "unit": "%", "ch": 8, "code": 1, "depth": "30 cm", "values": {"avg": [31.0, None]}},
        ],
    }
    d = fc.parse_data(listed)
    assert [s["kind"] for s in d["series"]] == ["air_temp", "rain", "soil_moisture"]
    assert d["series"][0]["values"] == [21.5, 23.0] and d["series"][1]["agg"] == "sum" and d["series"][2]["values"] == [31.0, None]
    keyed = {"dates": ["2026-11-08"], "data": {"1_X_X_506": {"name": "HC Relative humidity", "unit": "%", "aggr": {"avg": [55]}}}}
    assert fc.parse_data(keyed)["series"][0]["kind"] == "rh"


@pytest.fixture()
def fake_fc():
    calls = []
    lon, lat = FIELD["coordinates"][0][0]
    state = {
        "stations": [
            {
                "name": {"original": "00206C61", "custom": "Pivot station"},
                "info": {"device_name": "iMetos 3.3"},
                "dates": {"last_communication": "2026-11-08 06:55:00"},
                "position": {"geo": {"coordinates": [lon + 0.0005, lat + 0.0005]}, "altitude": 120},
                "meta": {"airTemp": 28.4, "rh": 41, "rain_last": 0, "rain24h": {"vals": [0, 0.4], "sum": 0.4}, "windSpeed": 3.1, "battery": 6450},
            },
            {"name": {"original": "00FAR001"}, "dates": {}, "position": {"geo": {"coordinates": [lon + 1, lat + 1]}}, "meta": {}},
        ]
    }

    def t(method, path, headers):
        calls.append((method, path, headers))
        if not headers["Authorization"].startswith(f"hmac {PUB}:"):
            return 401, {"message": "unauthorized"}
        if path == "/user":
            return 200, {"username": "farm-manager", "info": {"email": "m@example.com"}}
        if path == "/user/stations":
            return 200, state["stations"]
        if path.startswith("/data/00206C61/hourly/last/"):
            return 200, {"dates": ["2026-11-08 06:00:00", "2026-11-08 07:00:00"], "data": [{"name": "HC Air temperature", "unit": "°C", "ch": 1, "values": {"avg": [27, 28.4]}}]}
        return 404, {"message": "not found"}

    fc._TRANSPORT["fieldclimate"] = t
    yield state, calls
    fc._TRANSPORT.pop("fieldclimate", None)


@needs_db
def test_connect_sync_data_link_disconnect(client, make_account, fake_fc):
    state, calls = fake_fc
    a = make_account()
    f = client.post(f"{B}/fields", headers=a.h, json={"name": "Pivot", "geometry": FIELD}).json()

    bad = client.post(f"{B}/sensors/fieldclimate", headers=a.h, json={"public_key": "wrong-key-000", "private_key": PRIV})
    assert bad.status_code == 400 and "API keys" in bad.text
    assert client.get(f"{B}/sensors", headers=a.h).json()["connections"] == []

    r = client.post(f"{B}/sensors/fieldclimate", headers=a.h, json={"public_key": PUB, "private_key": PRIV})
    assert r.status_code == 201, r.text
    assert r.json()["connection"]["account"] == "farm-manager" and r.json()["sync"]["stations"] == 2
    assert PRIV not in r.text and "secret" not in r.text

    ov = client.get(f"{B}/sensors", headers=a.h).json()
    st = {s["external_id"]: s for s in ov["stations"]}
    near, far = st["00206C61"], st["00FAR001"]
    assert near["name"] == "Pivot station" and near["device"] == "iMetos 3.3" and near["latest"]["air_temp_c"] == 28.4 and near["latest"]["rain_24h_mm"] == 0.4
    assert near["field_id"] == f["id"] and near["field_name"] == "Pivot" and far["field_id"] is None
    assert [s["id"] for s in client.get(f"{B}/fields/{f['id']}/sensors", headers=a.h).json()] == [near["id"]]

    d = client.get(f"{B}/sensors/stations/{near['id']}/data?period=24h", headers=a.h).json()
    assert d["dates"][-1] == "2026-11-08 07:00:00" and d["series"][0]["kind"] == "air_temp" and d["group"] == "hourly"
    assert client.get(f"{B}/sensors/stations/{near['id']}/data?period=1y", headers=a.h).status_code == 400

    # manual link survives a sync; back to automatic
    assert client.patch(f"{B}/sensors/stations/{far['id']}", headers=a.h, json={"field_id": f["id"]}).json()["field_link"] == "manual"
    conn_id = ov["connections"][0]["id"]
    state["stations"][0]["meta"]["airTemp"] = 30.0
    assert client.post(f"{B}/sensors/connections/{conn_id}/sync", headers=a.h).json()["stations"] == 2
    st = {s["external_id"]: s for s in client.get(f"{B}/sensors", headers=a.h).json()["stations"]}
    assert st["00FAR001"]["field_id"] == f["id"] and st["00206C61"]["latest"]["air_temp_c"] == 30.0
    assert client.patch(f"{B}/sensors/stations/{far['id']}", headers=a.h, json={"field_id": None}).json()["field_id"] is None

    # a station removed from the account disappears
    state["stations"].pop()
    client.post(f"{B}/sensors/connections/{conn_id}/sync", headers=a.h)
    assert [s["external_id"] for s in client.get(f"{B}/sensors", headers=a.h).json()["stations"]] == ["00206C61"]

    # isolation
    other = make_account(org_name="Other")
    assert client.get(f"{B}/sensors", headers=other.h).json() == {"connections": [], "stations": []}
    assert client.get(f"{B}/sensors/stations/{near['id']}/data", headers=other.h).status_code == 404
    assert client.delete(f"{B}/sensors/connections/{conn_id}", headers=other.h).status_code == 404

    assert client.delete(f"{B}/sensors/connections/{conn_id}", headers=a.h).status_code == 204
    assert client.get(f"{B}/sensors", headers=a.h).json() == {"connections": [], "stations": []}
    assert client.get(f"{B}/fields/{f['id']}", headers=a.h).status_code == 200  # the field stays

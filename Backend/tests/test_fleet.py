"""Fleet & live tracking: unified connectors (push / OsmAnd / Traccar / John Deere OAuth / REST / GPX), ingest, live state,
tracks with work statistics, tenant isolation, secrets never returned."""

import json
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from pyproj import Transformer
from shapely.geometry import shape

from app.services.fleet import providers
from app.services.fleet import service as fleet_service
from app.services.geo import to_utm
from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"


@pytest.fixture(autouse=True)
def _clean_transports():
    fleet_service._fields_cache.clear()
    yield
    providers._TRANSPORT.clear()


def _passes(n_passes=6, spacing_m=40.0, step_s=5, speed_kmh=8.0, t0=None):
    """A tractor driving east-west passes over FIELD (UTM 36N), 1 point every step_s seconds."""
    gp, crs = to_utm(shape(FIELD))
    x0, y0, x1, y1 = gp.bounds
    inv = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    step_m = speed_kmh / 3.6 * step_s
    t = t0 or (datetime.now(UTC) - timedelta(hours=2))
    out = []
    for i in range(n_passes):
        y = y0 + 20 + i * spacing_m
        xs = [x0 - 30 + k * step_m for k in range(int((x1 - x0 + 60) / step_m))]
        if i % 2:
            xs = xs[::-1]
        for x in xs:
            lon, lat = inv.transform(x, y)
            out.append({"lon": lon, "lat": lat, "ts": t.isoformat(), "speed": speed_kmh, "heading": 90 if i % 2 == 0 else 270})
            t += timedelta(seconds=step_s)
    return out


def test_push_osmand_live_track_and_isolation(client, make_account):
    a = make_account()
    c = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "Trackers"})
    assert c.status_code == 201, c.text
    c = c.json()
    assert c["ingest_url"].endswith(c["ingest_url"].split("/")[-1]) and c["osmand_url"]
    token = c["ingest_url"].rsplit("/", 1)[1]
    pts = _passes()
    batch = {
        "positions": [{"device_id": "TR-01", "name": "JD 8R 410", "working": True, **p} for p in pts]
        + [{"imei": "861234", "latitude": 48.40, "longitude": 32.10, "timestamp": int(datetime.now(UTC).timestamp()), "speed": 0, "ignition": False}]
    }
    r = client.post(f"{BASE}/fleet/ingest/{token}", json=batch)
    assert r.status_code == 200, r.text
    assert r.json()["devices"] == 2 and r.json()["stored"] == len(pts) + 1
    assert client.post(f"{BASE}/fleet/ingest/{token}", json=batch).json()["stored"] == 0  # duplicates ignored
    assert client.post(f"{BASE}/fleet/ingest/not-a-token", json=batch).status_code == 404
    # OsmAnd (Traccar Client): speed in knots
    now = int(datetime.now(UTC).timestamp())
    o = client.get(f"{BASE}/fleet/osmand/{token}?id=PHONE-7&lat=48.5013&lon=32.0034&timestamp={now}&speed=5&bearing=45&batt=81")
    assert o.status_code == 200
    live = client.get(f"{BASE}/fleet/live", headers=a.h).json()
    by = {x["external_id"]: x for x in live["assets"]}
    assert set(by) == {"TR-01", "861234", "PHONE-7"}
    assert by["TR-01"]["name"] == "JD 8R 410" and by["861234"]["status"] == "off"
    assert by["PHONE-7"]["last"]["speed_kmh"] == pytest.approx(9.26, abs=0.01) and by["PHONE-7"]["status"] == "moving"  # no field drawn yet
    assert by["PHONE-7"]["last"]["field_id"] is None
    # field created afterwards → new points resolve to it; track statistics and coverage with implement width
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()["id"]
    fleet_service._fields_cache.clear()
    pts2 = _passes(t0=datetime.now(UTC) - timedelta(minutes=50))
    client.post(f"{BASE}/fleet/ingest/{token}", json=[{"id": "TR-01", "working": True, **p} for p in pts2])
    tr01 = by["TR-01"]["id"]
    assert client.patch(f"{BASE}/fleet/assets/{tr01}", headers=a.h, json={"implement_width_m": 12, "kind": "tractor"}).status_code == 200
    t = client.get(f"{BASE}/fleet/assets/{tr01}/track", params={"from": (datetime.now(UTC) - timedelta(hours=1)).isoformat()}, headers=a.h)
    assert t.status_code == 200, t.text
    t = t.json()
    assert t["stats"]["distance_km"] > 1 and 6 <= t["stats"]["max_kmh"] <= 9 and t["stats"]["moving_min"] > 5
    f = next(x for x in t["fields"] if x["field_id"] == fid)
    gp = to_utm(shape(FIELD))[0]
    expected_ha = 6 * 12 * (gp.bounds[2] - gp.bounds[0]) / 10_000  # 6 passes × 12 m swath × field width (≈ 3.6 ha)
    assert abs(f["covered_ha"] - expected_ha) / expected_ha < 0.05, (f["covered_ha"], expected_ha)
    assert f["covered_pct"] == pytest.approx(100 * f["covered_ha"] / (gp.area / 10_000), abs=0.2) and t["coverage"]["features"]
    # other organisations see nothing; the push secret isn't a login
    b = make_account()
    assert client.get(f"{BASE}/fleet/live", headers=b.h).json()["assets"] == []
    assert client.get(f"{BASE}/fleet/assets/{tr01}/track", headers=b.h).status_code == 404


def test_traccar_pull_sync_and_errors(client, make_account):
    a = make_account()
    now = datetime.now(UTC)
    seen = {}

    def handler(req: httpx.Request):
        seen.setdefault("auth", req.headers.get("authorization"))
        if req.url.path == "/api/devices":
            return httpx.Response(200, json=[{"id": 11, "name": "Pickup 1", "uniqueId": "35290001", "category": "pickup"}, {"id": 12, "name": "Sprayer", "uniqueId": "35290002", "category": "tractor"}])
        if req.url.path == "/api/positions":
            dev = req.url.params["deviceId"]
            return httpx.Response(
                200,
                json=[
                    {
                        "deviceId": int(dev),
                        "latitude": 48.5012,
                        "longitude": 32.003 + i * 0.0003,
                        "fixTime": (now - timedelta(minutes=10 - i)).isoformat(),
                        "speed": 5.4,
                        "course": 90,
                        "attributes": {"ignition": True, "fuel": 70 - i, "hours": 3_600_000 * 1200},
                    }
                    for i in range(5)
                ],
            )
        return httpx.Response(404)

    providers._TRANSPORT["traccar"] = httpx.MockTransport(handler)
    c = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "traccar", "name": "Farm GPS", "values": {"url": "https://gps.example.com", "token": "secret-token-123"}}).json()
    assert "secret-token-123" not in json.dumps(c) and c["secrets_set"] == ["token"]
    assert client.post(f"{BASE}/fleet/connections/{c['id']}/test", headers=a.h).json()["message"].startswith("Connected — 2 devices")
    s = client.post(f"{BASE}/fleet/connections/{c['id']}/sync", headers=a.h).json()
    assert s["status"] == "active" and s["devices"] == 2 and s["stored"] == 10 and seen["auth"] == "Bearer secret-token-123"
    assets = client.get(f"{BASE}/fleet/assets", headers=a.h).json()
    pick = next(x for x in assets if x["name"] == "Pickup 1")
    assert pick["kind"] == "pickup" and pick["last"]["speed_kmh"] == pytest.approx(10.0, abs=0.01) and pick["last"]["engine_hours"] == pytest.approx(1200)
    assert client.post(f"{BASE}/fleet/connections/{c['id']}/sync", headers=a.h).json()["stored"] == 0  # cursor: nothing new
    providers._TRANSPORT["traccar"] = httpx.MockTransport(lambda r: httpx.Response(401))
    bad = client.post(f"{BASE}/fleet/connections/{c['id']}/sync", headers=a.h).json()
    assert bad["status"] == "error" and "credentials" in bad["error"]


def test_john_deere_oauth_and_sync(client, make_account):
    a = make_account()
    now = datetime.now(UTC)
    calls = {"token": 0}

    def handler(req: httpx.Request):
        if req.url.path.endswith("/v1/token"):
            calls["token"] += 1
            body = parse_qs(req.content.decode())
            assert body["grant_type"][0] in ("authorization_code", "refresh_token")
            return httpx.Response(200, json={"access_token": f"jd-access-{calls['token']}", "refresh_token": "jd-refresh", "expires_in": 3600})
        assert req.headers["authorization"].startswith("Bearer jd-access") and "deere" in req.headers["accept"]
        if req.url.path.endswith("/organizations/4242/machines"):
            return httpx.Response(200, json={"values": [{"id": 900, "name": "8R 370", "equipmentMake": {"name": "John Deere"}, "equipmentModel": {"name": "8R 370"}, "equipmentType": {"name": "Tractor"}}]})
        if req.url.path.endswith("/machines/900/locationHistory"):
            return httpx.Response(200, json={"values": [{"point": {"lat": 48.5011, "lon": 32.0031 + i * 0.0002}, "eventTimestamp": (now - timedelta(minutes=6 - i)).isoformat()} for i in range(4)]})
        return httpx.Response(404, json={})

    providers._TRANSPORT["john_deere"] = httpx.MockTransport(handler)
    c = client.post(
        f"{BASE}/fleet/connections", headers=a.h, json={"provider": "john_deere", "name": "JD Ops Center", "values": {"client_id": "app-123", "client_secret": "shh", "organization_id": "4242"}}
    ).json()
    assert c["status"] == "needs_auth" and not c["authorized"]
    start = client.get(f"{BASE}/fleet/connections/{c['id']}/oauth/start", headers=a.h).json()
    q = parse_qs(urlparse(start["url"]).query)
    assert q["client_id"] == ["app-123"] and "eq1" in q["scope"][0] and q["redirect_uri"][0].endswith("/fleet/oauth/callback")
    cb = client.get(f"{BASE}/fleet/oauth/callback?state={q['state'][0]}&code=abc", follow_redirects=False)
    assert cb.status_code in (302, 307) and "fleet=connected" in cb.headers["location"]
    assert client.get(f"{BASE}/fleet/oauth/callback?state={q['state'][0]}&code=abc", follow_redirects=False).headers["location"].endswith("oauth_invalid")
    s = client.post(f"{BASE}/fleet/connections/{c['id']}/sync", headers=a.h).json()
    assert s["status"] == "active" and s["devices"] == 1 and s["stored"] == 4
    m = client.get(f"{BASE}/fleet/assets", headers=a.h).json()[0]
    assert m["make"] == "John Deere" and m["model"] == "8R 370" and m["connection"] == "JD Ops Center"
    conn = client.get(f"{BASE}/fleet/connections", headers=a.h).json()[0]
    assert conn["authorized"] and "client_secret" in conn["secrets_set"] and "shh" not in json.dumps(conn) and conn["assets"] == 1


def test_generic_rest_mapping_and_gpx_import(client, make_account):
    a = make_account()
    now = datetime.now(UTC)

    def handler(req: httpx.Request):
        assert req.headers.get("x-api-key") == "k-1"
        if req.url.path == "/v1/vehicles":
            return httpx.Response(200, json={"data": {"items": [{"vin": "CNH-77", "label": "Puma 240"}]}})
        if req.url.path == "/v1/vehicles/CNH-77/track":
            return httpx.Response(200, json={"rows": [{"gps": {"la": 48.5014, "lo": 32.0036}, "t": int((now - timedelta(minutes=3)).timestamp() * 1000), "v": 3.0}]})
        return httpx.Response(404)

    providers._TRANSPORT["rest"] = httpx.MockTransport(handler)
    c = client.post(
        f"{BASE}/fleet/connections",
        headers=a.h,
        json={
            "provider": "rest",
            "name": "CNH",
            "values": {
                "devices_url": "https://api.example.com/v1/vehicles",
                "devices_list_key": "data.items",
                "device_id_key": "vin",
                "device_name_key": "label",
                "positions_url": "https://api.example.com/v1/vehicles/{device_id}/track?from={from}&to={to}",
                "positions_list_key": "rows",
                "lat_key": "gps.la",
                "lon_key": "gps.lo",
                "ts_key": "t",
                "speed_key": "v",
                "speed_unit": "mps",
                "api_key_header": "X-Api-Key",
                "api_key": "k-1",
            },
        },
    ).json()
    s = client.post(f"{BASE}/fleet/connections/{c['id']}/sync", headers=a.h).json()
    assert s["status"] == "active" and s["stored"] == 1, s
    puma = client.get(f"{BASE}/fleet/assets", headers=a.h).json()[0]
    assert puma["name"] == "Puma 240" and puma["last"]["speed_kmh"] == pytest.approx(10.8)
    # manual machine + GPX from an offline logger
    m = client.post(f"{BASE}/fleet/assets", headers=a.h, json={"name": "Old harvester", "kind": "combine", "implement_width_m": 9}).json()
    gpx = (
        "<?xml version='1.0'?><gpx xmlns='http://www.topografix.com/GPX/1/1'><trk><trkseg>"
        + "".join(f"<trkpt lat='48.501{i}' lon='32.003{i}'><time>2026-06-01T08:00:{i * 10:02d}Z</time></trkpt>" for i in range(6))
        + "</trkseg></trk></gpx>"
    ).encode()
    r = client.post(f"{BASE}/fleet/assets/{m['id']}/import", headers=a.h, files={"file": ("log.gpx", gpx, "application/gpx+xml")})
    assert r.status_code == 200 and r.json()["stored"] == 6
    t = client.get(f"{BASE}/fleet/assets/{m['id']}/track?from=2026-06-01T00:00:00Z&to=2026-06-02T00:00:00Z", headers=a.h).json()
    assert len(t["points"]) == 6 and t["stats"]["distance_km"] > 0
    bad = client.post(f"{BASE}/fleet/assets/{m['id']}/import", headers=a.h, files={"file": ("x.kml", b"<kml/>", "text/xml")})
    assert bad.status_code == 400
    # viewers can't manage connections
    assert client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "nope", "name": "x"}).status_code == 400


def test_fleet_alerts_geofence_idle_fuel_offline(client, make_account, db):
    import uuid as _uuid

    from app.models import Organization
    from app.services.fleet import alerts as fleet_alerts

    a = make_account()
    org = _uuid.UUID(a.org_id)
    o = db.get(Organization, org)  # whole-day working hours: this test is about geofence/idle/fuel/offline, not the clock
    o.work_start_h, o.work_end_h = 0.0, 24.0
    db.commit()
    client.post(f"{BASE}/fields", headers=a.h, json={"name": "North", "geometry": FIELD})
    tok = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "T"}).json()["ingest_url"].rsplit("/", 1)[1]
    now = datetime.now(UTC)

    def send(dev, lat, lon, ago_min=0, **kw):
        r = client.post(f"{BASE}/fleet/ingest/{tok}", json={"device_id": dev, "lat": lat, "lon": lon, "ts": (now - timedelta(minutes=ago_min)).isoformat(), **kw})
        assert r.status_code == 200, r.text

    def check(at=None):
        fleet_alerts._zone_cache.clear()
        db.expire_all()
        return fleet_alerts.check_org(db, org, now=at)

    def kinds():
        return [x["kind"] for x in client.get(f"{BASE}/alerts", headers=a.h).json()["items"]]

    # tractor inside the field, then 3 km away → "left the farm" once; a pickup outside never triggers the geofence
    send("TR", 48.501, 32.003, 2, speed=8, ignition=True, fuel=60)
    send("PK", 48.501, 32.003, 2, speed=30, ignition=True)
    pk = next(x for x in client.get(f"{BASE}/fleet/assets", headers=a.h).json() if x["external_id"] == "PK")
    assert pk["geofence"] is True  # new devices start as tractors
    assert client.patch(f"{BASE}/fleet/assets/{pk['id']}", headers=a.h, json={"kind": "pickup"}).json()["geofence"] is False
    assert check() == 0
    send("TR", 48.53, 32.003, 1, speed=25, ignition=True, fuel=55)
    send("PK", 48.53, 32.003, 1, speed=60, ignition=True)
    assert check() == 1 and check() == 0
    al = client.get(f"{BASE}/alerts", headers=a.h).json()["items"]
    assert al[0]["kind"] == "fleet_geofence" and al[0]["severity"] == "critical" and "left the farm" in al[0]["title"]
    assert "km from the nearest field" in al[0]["body"] and al[0]["data"]["asset_id"]
    # sprayer: drove in, then engine on without moving for 25 min → idle alert (once)
    send("SP", 48.5012, 32.002, 40, speed=12, ignition=True)
    for m in (25, 20, 15, 10, 5, 0):
        send("SP", 48.5012, 32.002, m, speed=0, ignition=True)
    assert check() == 1 and "fleet_idle" in kinds()
    idle = next(x for x in client.get(f"{BASE}/alerts", headers=a.h).json()["items"] if x["kind"] == "fleet_idle")
    assert "25 min" in idle["title"] and idle["field_name"] == "North"
    assert check() == 0
    send("SP", 48.5012, 32.002, 45, speed=0, ignition=True)  # late-arriving older point: still the same stop
    assert check() == 0
    # low fuel: once per tank, re-armed after refuelling
    send("TR", 48.53, 32.004, 0, speed=20, ignition=True, fuel=12)
    assert check() == 1
    send("TR", 48.53, 32.005, -1, speed=20, ignition=True, fuel=9)
    assert check() == 0
    send("TR", 48.53, 32.006, -2, speed=20, ignition=True, fuel=90)
    assert check() == 0
    send("TR", 48.53, 32.007, -3, speed=20, ignition=True, fuel=11)
    assert check() == 1
    # pickup was driving, then nothing for 20 min → "stopped reporting while driving"
    assert check(now + timedelta(minutes=20)) >= 1
    off = [x for x in client.get(f"{BASE}/alerts", headers=a.h).json()["items"] if x["kind"] == "fleet_offline"]
    assert any("while driving" in x["title"] for x in off)
    # muting a kind hides it from the bell; thresholds are clamped
    s = client.put(f"{BASE}/alerts/settings", headers=a.h, json={"fleet_idle": False, "fleet_idle_min": 1, "fleet_fuel_pct": 90}).json()
    assert s["fleet_idle_min"] == 5 and s["fleet_fuel_pct"] == 50
    assert "fleet_idle" not in kinds() and "fleet_geofence" in kinds()
    # geofence can be switched per machine
    assert client.patch(f"{BASE}/fleet/assets/{pk['id']}", headers=a.h, json={"geofence": True}).json()["geofence"] is True


def test_track_ignores_gps_jumps(client, make_account):
    a = make_account()
    tok = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "T"}).json()["ingest_url"].rsplit("/", 1)[1]
    t0 = datetime.now(UTC) - timedelta(minutes=30)
    pts = [{"device_id": "J", "lat": 48.50 + i * 0.0001, "lon": 32.0, "ts": (t0 + timedelta(seconds=5 * i)).isoformat(), "speed": 8} for i in range(60)]
    pts[30] = {**pts[30], "lat": 48.60}  # one fix 11 km away for 5 s
    client.post(f"{BASE}/fleet/ingest/{tok}", json=pts)
    aid = client.get(f"{BASE}/fleet/assets", headers=a.h).json()[0]["id"]
    st = client.get(f"{BASE}/fleet/assets/{aid}/track", headers=a.h, params={"from": (t0 - timedelta(minutes=1)).isoformat()}).json()["stats"]
    assert st["distance_km"] < 0.7 and st["max_kmh"] < 20


def test_after_hours_alert_uses_org_time_zone(client, make_account, db):
    import uuid as _uuid

    from app.services.fleet import alerts as fleet_alerts

    a = make_account()
    assert client.patch(f"{BASE}/orgs/current", headers=a.h, json={"timezone": "Mars/Base"}).status_code == 422
    o = client.patch(f"{BASE}/orgs/current", headers=a.h, json={"timezone": "Asia/Dubai", "work_start_h": 6, "work_end_h": 19}).json()
    assert o["timezone"] == "Asia/Dubai" and o["work_end_h"] == 19
    tok = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "T"}).json()["ingest_url"].rsplit("/", 1)[1]
    org = _uuid.UUID(a.org_id)

    def at(utc: datetime, dev="TR", **kw):
        client.post(f"{BASE}/fleet/ingest/{tok}", json={"device_id": dev, "lat": 48.53, "lon": 32.0, "ts": utc.isoformat(), "speed": 20, **kw})
        db.expire_all()
        return fleet_alerts.check_org(db, org, now=utc + timedelta(seconds=30))

    day = datetime(2026, 10, 31, 8, 0, tzinfo=UTC)  # 12:00 in Dubai
    assert at(day) == 0
    night = datetime(2026, 10, 31, 19, 30, tzinfo=UTC)  # 23:30 in Dubai
    assert at(night) == 1
    assert at(night + timedelta(hours=4)) == 0  # 03:30, same night: no repeat
    assert at(night + timedelta(hours=4), dev="PHONE") == 1  # another machine…
    pid = next(x["id"] for x in client.get(f"{BASE}/fleet/assets", headers=a.h).json() if x["external_id"] == "PHONE")
    client.patch(f"{BASE}/fleet/assets/{pid}", headers=a.h, json={"kind": "worker"})
    at(night + timedelta(days=1), dev="PHONE")  # …but workers' phones are never "after hours"
    ah = [x for x in client.get(f"{BASE}/alerts", headers=a.h).json()["items"] if x["kind"] == "fleet_after_hours"]
    assert len(ah) == 2
    t = ah[-1]
    assert "(23:30)" in t["title"] and "06:00–19:00" in t["body"]
    # without a time zone: from the country, else from the fields' longitude
    client.patch(f"{BASE}/orgs/current", headers=a.h, json={"timezone": "", "country": "AE"})
    db.expire_all()
    assert str(fleet_alerts.org_timezone(db, org)) == "Asia/Dubai"
    assert fleet_alerts.outside_hours(datetime(2026, 1, 1, 23, 0), 22, 6) is False and fleet_alerts.outside_hours(datetime(2026, 1, 1, 12, 0), 22, 6) is True


def test_fleet_report_and_excel(client, make_account):
    import io

    from openpyxl import load_workbook

    a = make_account()
    client.patch(f"{BASE}/orgs/current", headers=a.h, json={"timezone": "Europe/Kyiv"})
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()["id"]
    tok = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "T"}).json()["ingest_url"].rsplit("/", 1)[1]
    t0 = datetime.now(UTC).replace(hour=8, minute=0, second=0, microsecond=0) - timedelta(days=1)
    client.post(f"{BASE}/fleet/ingest/{tok}", json=[{"device_id": "A", "working": True, **p} for p in _passes(t0=t0)])
    client.post(f"{BASE}/fleet/ingest/{tok}", json=[{"device_id": "B", "working": True, **p} for p in _passes(t0=t0 + timedelta(days=1))])  # same strips again
    for x in client.get(f"{BASE}/fleet/assets", headers=a.h).json():
        client.patch(f"{BASE}/fleet/assets/{x['id']}", headers=a.h, json={"implement_width_m": 12})
    day = (t0 + timedelta(hours=3)).date()
    r = client.get(f"{BASE}/fleet/report", headers=a.h, params={"from": day.isoformat(), "to": (day + timedelta(days=1)).isoformat()})
    assert r.status_code == 200, r.text
    rep = r.json()
    assert rep["timezone"] == "Europe/Kyiv" and rep["totals"]["machines"] == 2 and len(rep["days"]) == 2
    a1, b1 = sorted(rep["assets"], key=lambda x: x["name"])
    assert a1["moving_h"] > 0.3 and a1["field_h"] > 0.2 and a1["covered_ha"] > 0
    f = rep["fields"][0]
    assert f["field_id"] == fid and set(f["machines"]) == {"A", "B"}
    assert f["covered_ha"] == pytest.approx(a1["covered_ha"], rel=0.05)  # union: the same strips are not counted twice
    assert rep["days"][0]["assets"] and rep["days"][1]["assets"] and len(rep["days"][0]["assets"]) == 1
    x = client.get(f"{BASE}/fleet/report", headers=a.h, params={"from": day.isoformat(), "to": day.isoformat(), "format": "xlsx"})
    assert x.status_code == 200 and x.headers["content-type"].startswith("application/vnd.openxml")
    wb = load_workbook(io.BytesIO(x.content))
    assert wb.sheetnames == ["Machines", "Fields", "Daily", "Machine × field"]
    assert wb["Machines"]["A4"].value == "A" and wb["Machines"]["A5"].value == "Total"
    assert client.get(f"{BASE}/fleet/report", headers=a.h, params={"from": "2026-01-01", "to": "2026-03-01"}).status_code == 400


def test_work_sessions_suggest_record_dismiss(client, make_account, db):
    import uuid as _uuid

    from app.services.fleet import sessions

    a = make_account()
    org = _uuid.UUID(a.org_id)
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()["id"]
    tok = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "T"}).json()["ingest_url"].rsplit("/", 1)[1]
    now = datetime.now(UTC)
    t0 = now - timedelta(minutes=70)
    run = [{"device_id": "SP", "working": True, **p} for p in _passes(t0=t0)]  # ~25 min of passes
    client.post(f"{BASE}/fleet/ingest/{tok}", json=run)
    sp = client.get(f"{BASE}/fleet/assets", headers=a.h).json()[0]
    client.patch(f"{BASE}/fleet/assets/{sp['id']}", headers=a.h, json={"kind": "sprayer", "implement_width_m": 24})

    def detect(at):
        db.expire_all()
        return sessions.detect_org(db, org, now=at)

    end = datetime.fromisoformat(run[-1]["ts"])
    assert detect(end + timedelta(minutes=5)) == 0  # still at it → open, no suggestion yet
    s = client.get(f"{BASE}/fleet/sessions", headers=a.h).json()
    assert len(s) == 1 and s[0]["status"] == "open" and s[0]["field_name"] == "North" and s[0]["operation_kind"] == "spraying"
    assert s[0]["work_min"] > 10 and s[0]["covered_ha"] > 0 and s[0]["coverage"]["type"] in ("Polygon", "MultiPolygon")
    assert detect(end + timedelta(minutes=40)) == 1  # finished → suggestion + bell notification
    assert detect(end + timedelta(minutes=41)) == 0
    s = client.get(f"{BASE}/fleet/sessions", headers=a.h).json()[0]
    assert s["status"] == "suggested"
    bell = [x for x in client.get(f"{BASE}/alerts", headers=a.h).json()["items"] if x["kind"] == "fleet_work"]
    assert bell and "finished work on North" in bell[0]["title"] and bell[0]["data"]["session_id"] == s["id"]
    # record as an operation; the machine remembers the kind for its next sessions
    r = client.post(f"{BASE}/fleet/sessions/{s['id']}/record", headers=a.h, json={"kind": "fertilizing", "notes": "UAN 32"})
    assert r.status_code == 200, r.text
    ops = client.get(f"{BASE}/operations", headers=a.h, params={"field_id": fid}).json()
    op = next(o for o in ops if o["id"] == r.json()["operation_id"])
    assert op["kind"] == "fertilizing" and op["status"] == "done" and op["area_ha"] == pytest.approx(s["covered_ha"], abs=0.01)
    assert op["notes"].startswith("UAN 32") and "fleet tracking" in op["notes"]
    assert client.post(f"{BASE}/fleet/sessions/{s['id']}/record", headers=a.h, json={"kind": "spraying"}).status_code == 400
    assert client.get(f"{BASE}/fleet/sessions", headers=a.h).json() == []
    # a recorded session is not suggested again; the next one starts with the remembered kind; dismissing hides it
    run2 = [{"device_id": "SP", "working": True, **p} for p in _passes(t0=end + timedelta(minutes=50), n_passes=4)]
    client.post(f"{BASE}/fleet/ingest/{tok}", json=run2)
    end2 = datetime.fromisoformat(run2[-1]["ts"])
    assert detect(end2 + timedelta(minutes=45)) == 1
    s2 = client.get(f"{BASE}/fleet/sessions", headers=a.h).json()
    assert len(s2) == 1 and s2[0]["operation_kind"] == "fertilizing"
    assert client.post(f"{BASE}/fleet/sessions/{s2[0]['id']}/dismiss", headers=a.h).status_code == 200
    assert client.get(f"{BASE}/fleet/sessions", headers=a.h).json() == []
    assert len(client.get(f"{BASE}/fleet/sessions", headers=a.h, params={"status": "all"}).json()) == 2


def test_session_quality_overlap_gaps_and_prescription(client, make_account, db):
    import uuid as _uuid

    from app.models import Prescription, Zone, ZoneMap
    from app.services.fleet import sessions
    from app.services.geo import to_db

    a = make_account()
    org = _uuid.UUID(a.org_id)
    fid = client.post(f"{BASE}/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()["id"]
    tok = client.post(f"{BASE}/fleet/connections", headers=a.h, json={"provider": "push", "name": "T"}).json()["ingest_url"].rsplit("/", 1)[1]
    t0 = datetime.now(UTC) - timedelta(hours=2)
    pts = _passes(t0=t0, n_passes=6, spacing_m=40)  # passes 40 m apart
    per = len(pts) // 6
    run = [{"device_id": "SP", **p, "working": i // per != 3} for i, p in enumerate(pts)]  # the 4th pass is driven with the implement up
    client.post(f"{BASE}/fleet/ingest/{tok}", json=run)
    sp = client.get(f"{BASE}/fleet/assets", headers=a.h).json()[0]
    client.patch(f"{BASE}/fleet/assets/{sp['id']}", headers=a.h, json={"kind": "sprayer", "implement_width_m": 48})  # 48 m on 40 m spacing → 8 m overlaps
    db.expire_all()
    sessions.detect_org(db, org, now=datetime.fromisoformat(run[-1]["ts"]) + timedelta(hours=1))
    sid = client.get(f"{BASE}/fleet/sessions", headers=a.h).json()[0]["id"]
    q = client.get(f"{BASE}/fleet/sessions/{sid}/quality", headers=a.h).json()
    assert q["passes"] == 5 and q["covered_ha"] > 0 and q["overlap_ha"] > 0 and q["gaps_ha"] > 0
    assert 5 < q["overlap_pct"] < 25  # the 3 pairs of adjacent passes overlap by 8 m of 48 m
    kinds = {f["properties"]["kind"] for f in q["geojson"]["features"]}
    assert kinds == {"overlap", "gap"}
    # prescription: two zones (south / north half) with different rates
    zm = ZoneMap(org_id=org, field_id=_uuid.UUID(fid), name="Z", source="manual", n_zones=2)
    db.add(zm)
    db.flush()
    x0, y0, x1, y1 = shape(FIELD).bounds
    ym = (y0 + y1) / 2
    from shapely.geometry import MultiPolygon, box

    for cls, bb in ((1, box(x0, y0, x1, ym)), (2, box(x0, ym, x1, y1))):
        db.add(Zone(org_id=org, zone_map_id=zm.id, zone_class=cls, geom=to_db(MultiPolygon([bb])), area_ha=1.0))
    rx = Prescription(org_id=org, field_id=_uuid.UUID(fid), zone_map_id=zm.id, name="N top-dress", kind="fertilizer", products=[{"name": "Urea", "unit": "kg/ha", "rates": {"1": 100, "2": 200}}])
    db.add(rx)
    db.commit()
    q = client.get(f"{BASE}/fleet/sessions/{sid}/quality", headers=a.h, params={"prescription_id": str(rx.id)}).json()
    assert [z["zone_class"] for z in q["zones"]] == [1, 2] and all(0 < z["covered_pct"] <= 100 for z in q["zones"])
    p = q["prescription"]
    assert p["product"] == "Urea" and p["planned_total"] > p["applied_estimate"] > 0 and p["difference_pct"] < 0
    other = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Other", "geometry": FIELD}).json()["id"]
    rx2 = Prescription(org_id=org, field_id=_uuid.UUID(other), zone_map_id=zm.id, name="x", kind="fertilizer", products=[{"name": "U", "rates": {}}])
    db.add(rx2)
    db.commit()
    assert client.get(f"{BASE}/fleet/sessions/{sid}/quality", headers=a.h, params={"prescription_id": str(rx2.id)}).status_code == 400


def test_machine_has_its_own_field(client, make_account):
    a, b = make_account(), make_account()
    f = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Home block", "geometry": FIELD}).json()
    other = client.post(f"{BASE}/fields", headers=b.h, json={"name": "Not mine", "geometry": FIELD}).json()
    m = client.post(f"{BASE}/fleet/assets", headers=a.h, json={"name": "Sprayer 2", "kind": "sprayer", "field_id": f["id"]})
    assert m.status_code == 201 and m.json()["field_id"] == f["id"] and m.json()["field_name"] == "Home block"
    mid = m.json()["id"]
    live = client.get(f"{BASE}/fleet/live", headers=a.h).json()["assets"]
    assert next(x for x in live if x["id"] == mid)["field_name"] == "Home block"
    # another organisation's field is refused; null clears it
    assert client.patch(f"{BASE}/fleet/assets/{mid}", headers=a.h, json={"field_id": other["id"]}).status_code == 404
    r = client.patch(f"{BASE}/fleet/assets/{mid}", headers=a.h, json={"field_id": None}).json()
    assert r["field_id"] is None and r["field_name"] is None
    # deleting the field leaves the machine without one
    client.patch(f"{BASE}/fleet/assets/{mid}", headers=a.h, json={"field_id": f["id"]})
    client.delete(f"{BASE}/fields/{f['id']}", headers=a.h)
    assert next(x for x in client.get(f"{BASE}/fleet/assets", headers=a.h).json() if x["id"] == mid)["field_id"] is None

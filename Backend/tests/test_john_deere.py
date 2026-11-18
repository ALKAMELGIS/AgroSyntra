"""John Deere Operations Center integration against a simulated John Deere (OAuth sign-in + platform API).

Covers: platform application set by the owner (secret never returned), OAuth 2.0 with PKCE and state, organisations that are
shared vs still need access, field sync with boundaries, automatic link / suggestion / import as new / ignore, operations with
measurement totals imported once, harvest data still being prepared, rotated refresh tokens saved, rate limits retried,
sign-in revoked → reconnect, boundary changes, tenant isolation, roles, the fleet bridge, and disconnect with revoke.
"""

import json
import time
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from app.api.v1 import integrations
from app.services.deere import client as jd
from app.services.fleet import providers
from tests.conftest import FIELD, needs_db

pytestmark = needs_db
BASE = "/api/v1"
J = "/api/v1/integrations/john-deere"


def ring(x0, y0, x1, y1):
    return [{"lat": y0, "lon": x0}, {"lat": y0, "lon": x1}, {"lat": y1, "lon": x1}, {"lat": y1, "lon": x0}, {"lat": y0, "lon": x0}]


def boundary(x0, y0, x1, y1, active=True, bid="b1"):
    return {"id": bid, "active": active, "area": {"valueAsDouble": 0, "unit": "ha"} if False else {}, "multipolygons": [{"rings": [{"type": "exterior", "points": ring(x0, y0, x1, y1)}]}]}


class FakeDeere:
    """Okta sign-in + Operations Center platform API, enough of it for the integration."""

    def __init__(self):
        self.calls: list[str] = []
        self.tokens = 0
        self.refresh_ok = True
        self.revoked: list[str] = []
        self.verifiers: list[str] = []
        self.rate_limit_once = True
        self.harvest_ready = False
        self.a_box = (32.000, 48.500, 32.0068, 48.5027)  # same as the local field FIELD → auto-linked
        self.current_refresh = "jd-refresh-0"

    def __call__(self, req: httpx.Request) -> httpx.Response:
        p = req.url.path
        self.calls.append(f"{req.method} {p}")
        if p.endswith("/v1/token"):
            body = parse_qs(req.content.decode())
            assert req.headers["authorization"].startswith("Basic ")
            if body["grant_type"][0] == "authorization_code":
                self.verifiers.append(body["code_verifier"][0])
                assert body["code"] == ["good-code"] and body["redirect_uri"][0].endswith("/integrations/john-deere/callback")
            else:
                assert body["refresh_token"][0] == self.current_refresh, "used an old (rotated) refresh token"
                if not self.refresh_ok:
                    return httpx.Response(400, json={"error": "invalid_grant"})
            self.tokens += 1
            self.current_refresh = f"jd-refresh-{self.tokens}"
            return httpx.Response(200, json={"access_token": f"jd-access-{self.tokens}", "refresh_token": self.current_refresh, "expires_in": 3600, "scope": "openid profile offline_access ag1 ag2 eq1 files"})
        if p.endswith("/v1/revoke"):
            self.revoked.append(parse_qs(req.content.decode())["token"][0])
            return httpx.Response(200)
        if p.endswith("/v1/userinfo"):
            return httpx.Response(200, json={"sub": "jd-user-1", "name": "Sami Farmer", "email": "sami@farm.example"})
        assert req.headers["authorization"].startswith("Bearer jd-access-") and "deere" in req.headers["accept"] or "zip" in req.headers["accept"]
        if p == "/platform/organizations":
            return httpx.Response(
                200,
                json={
                    "values": [
                        {"id": "4242", "name": "Green Valley Farms", "type": "customer", "member": True, "links": [{"rel": "fields", "uri": "x"}]},
                        {
                            "id": "5151",
                            "name": "Neighbour Co",
                            "type": "customer",
                            "member": True,
                            "links": [{"rel": "connections", "uri": "https://connections.deere.com/connections/app-123/select-organizations"}],
                        },
                    ]
                },
            )
        if p == "/platform/organizations/4242/fields":
            if self.rate_limit_once:
                self.rate_limit_once = False
                return httpx.Response(429, headers={"Retry-After": "0"})
            page = req.url.params.get("page")
            if page != "2":
                return httpx.Response(
                    200,
                    json={
                        "values": [
                            {
                                "id": "fA",
                                "name": "North 40",
                                "farms": {"values": [{"name": "Valley Farm"}]},
                                "clients": {"values": [{"name": "Sami"}]},
                                "boundaries": {"values": [boundary(*self.a_box, active=False, bid="old"), boundary(*self.a_box)]},
                            },
                            {
                                "id": "fB",
                                "name": "River Strip",
                                "farms": {"values": [{"name": "Valley Farm"}]},
                                "clients": {"values": [{"name": "Sami"}]},
                                "boundaries": {"values": [boundary(32.0200, 48.5000, 32.0230, 48.5015)]},
                            },
                        ],
                        "links": [{"rel": "nextPage", "uri": "https://sandboxapi.deere.com/platform/organizations/4242/fields?page=2"}],
                    },
                )
            return httpx.Response(200, json={"values": [{"id": "fC", "name": "East Block", "farms": {"values": [{"name": "Hill Farm"}]}}]})
        if p == "/platform/organizations/4242/fields/fC/boundaries":
            return httpx.Response(200, json={"values": [boundary(32.0105, 48.5000, 32.0135, 48.5015)]})
        if p.startswith("/platform/organizations/4242/fields/") and p.endswith("/fieldOperations"):
            fid = p.split("/")[-2]
            if req.url.params.get("cropSeason") != str(time.gmtime().tm_year):
                return httpx.Response(200, json={"values": []})
            if fid == "fA":
                return httpx.Response(
                    200,
                    json={
                        "values": [
                            {
                                "id": "opH",
                                "fieldOperationType": "harvest",
                                "cropSeason": str(time.gmtime().tm_year),
                                "cropName": "WHEAT",
                                "startDate": "2026-07-01T08:00:00Z",
                                "endDate": "2026-07-01T18:00:00Z",
                                "modifiedTime": "2026-07-02T00:00:00Z",
                                "varieties": [{"name": "Gold 7"}],
                                "fieldOperationMachines": [{"name": "S790"}],
                            },
                            {
                                "id": "opS",
                                "fieldOperationType": "application",
                                "cropSeason": str(time.gmtime().tm_year),
                                "cropName": "WHEAT",
                                "startDate": "2026-04-03T08:00:00Z",
                                "endDate": "2026-04-03T11:00:00Z",
                                "modifiedTime": "2026-04-03T12:00:00Z",
                                "products": [{"name": "Urea 46"}],
                            },
                        ]
                    },
                )
            if fid == "fB":
                return httpx.Response(
                    200,
                    json={
                        "values": [
                            {
                                "id": "opB",
                                "fieldOperationType": "seeding",
                                "cropSeason": str(time.gmtime().tm_year),
                                "cropName": "CORN",
                                "startDate": "2026-03-10T08:00:00Z",
                                "modifiedTime": "2026-03-10T12:00:00Z",
                            }
                        ]
                    },
                )
            return httpx.Response(200, json={"values": []})
        if p.startswith("/platform/fieldOperations/") and p.endswith("/measurementTypes"):
            oid = p.split("/")[-2]
            if oid == "opS":
                return httpx.Response(
                    200,
                    json={
                        "values": [
                            {
                                "measurementName": "ApplicationRateResult",
                                "area": {"value": 14.8, "unitId": "ha"},
                                "averageMaterial": {"value": 120.5, "unitId": "kg1ha-1"},
                                "totalMaterial": {"value": 1783.4, "unitId": "kg"},
                            }
                        ]
                    },
                )
            if oid == "opH":
                return httpx.Response(200, json={"values": [{"measurementName": "HarvestYieldResult", "area": {"value": 36.6, "unitId": "ac"}, "averageYield": {"value": 6.1, "unitId": "t1ha-1"}}]})
            return httpx.Response(200, json={"values": []})
        if p.startswith("/platform/fieldOps/"):
            return httpx.Response(202)  # Operations Center still preparing the harvest file
        if p == "/platform/organizations/4242/machines":
            return httpx.Response(200, json={"values": [{"id": 900, "name": "S790", "equipmentType": {"name": "Combine"}}]})
        if "/locationHistory" in p:
            return httpx.Response(200, json={"values": []})
        return httpx.Response(404, json={})


@pytest.fixture()
def deere(monkeypatch):
    fake = FakeDeere()
    t = httpx.MockTransport(fake)
    jd._TRANSPORT["deere"] = t
    providers._TRANSPORT["john_deere"] = t
    monkeypatch.setattr(integrations, "RUN_INLINE", True)
    monkeypatch.setattr(jd.time, "sleep", lambda s: None)
    yield fake
    jd._TRANSPORT.clear()
    providers._TRANSPORT.clear()


@pytest.fixture()
def platform_app(client, owner):
    r = client.put(f"{BASE}/admin/john-deere", headers=owner.h, json={"client_id": "app-123", "client_secret": "app-secret-xyz", "environment": "sandbox"})
    assert r.status_code == 200, r.text
    assert "app-secret-xyz" not in r.text and r.json()["has_secret"] and r.json()["configured"]
    yield
    client.put(f"{BASE}/admin/john-deere", headers=owner.h, json={"client_id": "", "clear_secret": True})


def _connect(client, a, deere) -> dict:
    url = client.post(f"{J}/connect", headers=a.h).json()["url"]
    q = parse_qs(urlparse(url).query)
    assert url.startswith("https://signin.johndeere.com/oauth2/") and q["client_id"] == ["app-123"] and q["code_challenge_method"] == ["S256"]
    assert "offline_access" in q["scope"][0] and "ag2" in q["scope"][0]
    cb = client.get(f"{J}/callback?state={q['state'][0]}&code=good-code", follow_redirects=False)
    assert cb.status_code in (302, 307) and cb.headers["location"].endswith("/integrations?deere=connected"), cb.headers.get("location")
    import base64
    import hashlib

    v = deere.verifiers[-1]
    assert base64.urlsafe_b64encode(hashlib.sha256(v.encode()).digest()).decode().rstrip("=") == q["code_challenge"][0]
    return q


def test_platform_not_configured(client, make_account):
    a = make_account()
    s = client.get(J, headers=a.h).json()
    assert s["platform"]["configured"] is False and s["connection"] is None
    r = client.post(f"{J}/connect", headers=a.h)
    assert r.status_code == 400 and "Platform settings" in r.json()["detail"]["message"]


def test_connect_sync_map_import_and_disconnect(client, make_account, deere, platform_app, db):
    a = make_account()
    l1 = client.post(f"{BASE}/fields", headers=a.h, json={"name": "Home field", "geometry": FIELD}).json()
    near = {"type": "Polygon", "coordinates": [[[32.0110, 48.5000], [32.0140, 48.5000], [32.0140, 48.5015], [32.0110, 48.5015], [32.0110, 48.5000]]]}
    l2 = client.post(f"{BASE}/fields", headers=a.h, json={"name": "East", "geometry": near}).json()

    q = _connect(client, a, deere)
    # the state is single-use
    assert client.get(f"{J}/callback?state={q['state'][0]}&code=good-code", follow_redirects=False).headers["location"].endswith("deere=invalid")
    s = client.get(J, headers=a.h).json()
    c = s["connection"]
    assert c["status"] == "active" and c["account"]["email"] == "sami@farm.example" and c["environment"] == "sandbox"
    assert c["sync"]["state"] == "idle" and c["runs"][0]["ok"] and c["runs"][0]["reason"] == "connected"
    assert "jd-access" not in json.dumps(s) and "jd-refresh" not in json.dumps(s) and "app-secret" not in json.dumps(s)

    orgs = client.get(f"{J}/organizations", headers=a.h).json()["organizations"]
    by = {o["id"]: o for o in orgs}
    assert by["4242"]["access"] == "granted" and by["4242"]["selected"] and by["4242"]["fields"] == 3
    assert by["5151"]["access"] == "needs_access" and "select-organizations" in by["5151"]["connections_url"] and "redirect_uri=" in by["5151"]["connections_url"]
    assert client.put(f"{J}/organizations/selection", headers=a.h, json={"ids": ["4242", "5151"]}).status_code == 400

    fl = {f["deere_id"]: f for f in client.get(f"{J}/fields", headers=a.h).json()["fields"]}
    assert fl["fA"]["link"] == "linked" and fl["fA"]["field_id"] == l1["id"] and fl["fA"]["farm"] == "Valley Farm"  # same boundary → linked
    assert fl["fB"]["link"] == "none" and fl["fB"]["suggestion_id"] is None and fl["fB"]["has_boundary"]
    assert fl["fC"]["link"] == "none" and fl["fC"]["suggestion_id"] == l2["id"] and 0.4 <= fl["fC"]["suggestion_score"] < 0.85  # boundary fetched separately

    ops = {o["deere_id"]: o for o in client.get(f"{J}/operations", headers=a.h).json()["operations"]}
    assert ops["opS"]["status"] == "imported" and ops["opS"]["summary"]["Average rate"] == "120.5 kg/ha" and ops["opS"]["area_ha"] == 14.8
    assert ops["opH"]["status"] == "pending" and ops["opH"]["varieties"] == ["Gold 7"] and ops["opH"]["machines"] == ["S790"]
    mine = client.get(f"{BASE}/operations", headers=a.h).json()
    mine = mine["items"] if isinstance(mine, dict) else mine
    spray = [o for o in mine if "John Deere" in (o.get("notes") or "")]
    assert len(spray) == 1 and spray[0]["kind"] == "fertilizing" and spray[0]["status"] == "done" and spray[0]["field_id"] == l1["id"]

    # import B as a new field (farm from John Deere), accept the suggestion for C
    r = client.post(f"{J}/fields/import", headers=a.h, json={"ids": [fl["fB"]["id"]]}).json()
    assert r["imported"] == 1
    newf = client.get(f"{BASE}/fields", headers=a.h).json()
    newf = newf["items"] if isinstance(newf, dict) else newf
    river = next(f for f in newf if f["name"] == "River Strip")
    assert river["farm_id"]
    assert client.post(f"{J}/fields/accept-suggestions", headers=a.h, json={}).json()["linked"] == 1
    fl = {f["deere_id"]: f for f in client.get(f"{J}/fields", headers=a.h).json()["fields"]}
    assert fl["fB"]["link"] == "imported" and fl["fC"]["link"] == "linked" and fl["fC"]["field_id"] == l2["id"]
    ops = {o["deere_id"]: o for o in client.get(f"{J}/operations", headers=a.h).json()["operations"]}
    assert ops["opB"]["status"] == "imported" and ops["opB"]["field_id"] == river["id"]  # fetched right after the import
    # one field can't be linked twice
    r = client.post(f"{J}/fields/{fl['fC']['id']}/link", headers=a.h, json={"field_id": l1["id"]})
    assert r.status_code == 400 and "already linked" in r.json()["detail"]["message"]

    # re-sync: nothing imported twice; harvest still waiting; refresh token rotated and saved
    from app.models import FleetConnection
    from app.services.fleet.secrets import seal, unseal

    conn = db.get(FleetConnection, c["id"])
    sec = unseal(conn.secret_enc)
    sec["expires_at"] = 0
    conn.secret_enc = seal(sec)
    db.commit()
    deere.a_box = (32.000, 48.500, 32.0070, 48.5030)  # boundary edited in John Deere
    r = client.post(f"{J}/sync", headers=a.h).json()["connection"]
    assert r["sync"]["state"] == "idle" and r["runs"][0]["ok"]
    db.expire_all()
    assert unseal(db.get(FleetConnection, c["id"]).secret_enc)["refresh_token"] == deere.current_refresh
    mine2 = client.get(f"{BASE}/operations", headers=a.h).json()
    mine2 = mine2["items"] if isinstance(mine2, dict) else mine2
    assert len([o for o in mine2 if "John Deere" in (o.get("notes") or "")]) == 2  # spray + seeding, once each
    fl = {f["deere_id"]: f for f in client.get(f"{J}/fields", headers=a.h).json()["fields"]}
    assert fl["fA"]["boundary_changed"] and client.get(f"{J}/fields?show=changed", headers=a.h).json()["fields"][0]["deere_id"] == "fA"
    before = next(f for f in (lambda x: x["items"] if isinstance(x, dict) else x)(client.get(f"{BASE}/fields", headers=a.h).json()) if f["id"] == l1["id"])["area_ha"]
    assert client.post(f"{J}/fields/{fl['fA']['id']}/apply-boundary", headers=a.h).json()["ok"]
    after = next(f for f in (lambda x: x["items"] if isinstance(x, dict) else x)(client.get(f"{BASE}/fields", headers=a.h).json()) if f["id"] == l1["id"])["area_ha"]
    assert after > before and not client.get(f"{J}/fields?show=changed", headers=a.h).json()["fields"]

    # harvest data ready later → still pending; ignore / restore; settings validation
    assert client.post(f"{J}/fields/{fl['fC']['id']}/ignore", headers=a.h).json()["ok"]
    assert client.get(f"{J}/fields?show=ignored", headers=a.h).json()["fields"][0]["deere_id"] == "fC"
    assert client.post(f"{J}/fields/{fl['fC']['id']}/restore", headers=a.h).json()["ok"]
    assert client.patch(f"{J}/settings", headers=a.h, json={"interval_h": 5}).status_code == 400
    st = client.patch(f"{J}/settings", headers=a.h, json={"interval_h": 12, "auto_import_fields": True}).json()["connection"]["settings"]
    assert st["interval_h"] == 12 and st["auto_import_fields"]

    # the same sign-in feeds machine tracking (fleet), with the platform application, never stored on the connection
    fleet = client.get(f"{BASE}/fleet/connections", headers=a.h).json()
    jdc = next(x for x in fleet if x["provider"] == "john_deere")
    assert jdc["managed"] and "app-secret" not in json.dumps(fleet)
    assert client.post(f"{BASE}/fleet/connections/{jdc['id']}/sync", headers=a.h).json()["devices"] == 1
    assert client.delete(f"{BASE}/fleet/connections/{jdc['id']}", headers=a.h).status_code == 400

    # isolation: another organisation sees nothing and can't touch these rows
    b = make_account(org_name="Other")
    assert client.get(J, headers=b.h).json()["connection"] is None
    assert client.post(f"{J}/fields/{fl['fA']['id']}/unlink", headers=b.h).status_code == 404

    # disconnect: tokens revoked at John Deere, account forgotten, imported fields stay
    r = client.delete(J, headers=a.h).json()
    assert r["revoked"] and deere.current_refresh in deere.revoked
    assert client.get(J, headers=a.h).json()["connection"] is None
    left = client.get(f"{BASE}/fields", headers=a.h).json()
    assert len(left["items"] if isinstance(left, dict) else left) == 3


def test_revoked_sign_in_needs_reconnect_and_roles(client, make_account, deere, platform_app, db):
    a = make_account()
    _connect(client, a, deere)
    from app.models import FleetConnection, Membership, User
    from app.services.fleet.secrets import seal, unseal

    s = client.get(J, headers=a.h).json()["connection"]
    conn = db.get(FleetConnection, s["id"])
    sec = unseal(conn.secret_enc)
    sec["expires_at"] = 0
    conn.secret_enc = seal(sec)
    db.commit()
    deere.refresh_ok = False  # the customer removed AgroSyntra in John Deere
    r = client.post(f"{J}/sync", headers=a.h).json()["connection"]
    assert r["status"] == "needs_auth" and "connect again" in r["last_error"] and not r["runs"][0]["ok"]
    assert client.post(f"{J}/refresh-token", headers=a.h).status_code == 400
    deere.refresh_ok = True
    _connect(client, a, deere)  # reconnect keeps the mapping
    assert client.get(J, headers=a.h).json()["connection"]["status"] == "active"

    # a viewer sees the connection but can't sync, map or disconnect; an agronomist can map but not disconnect
    v = make_account(org_name="Viewer home")
    u = db.query(User).filter_by(email=v.email).one()
    db.add(Membership(user_id=u.id, org_id=a.org_id, role="viewer"))
    db.commit()
    vh = {**v.h, "X-Org-Id": a.org_id}
    assert client.get(J, headers=vh).json()["connection"]["counts"]["fields"] == 3
    assert client.get(J, headers=vh).json()["permissions"] == {"manage": False, "write": False}
    assert client.post(f"{J}/sync", headers=vh).status_code == 403
    assert client.delete(J, headers=vh).status_code == 403
    assert client.post(f"{J}/connect", headers=vh).status_code == 403
    m = db.query(Membership).filter_by(user_id=u.id, org_id=a.org_id).one()
    m.role = "agronomist"
    db.commit()
    fid = client.get(f"{J}/fields?show=unlinked", headers=vh).json()["fields"][0]["id"]
    assert client.post(f"{J}/fields/{fid}/ignore", headers=vh).status_code == 200
    assert client.delete(J, headers=vh).status_code == 403
    assert client.patch(f"{J}/settings", headers=vh, json={"auto_sync": False}).status_code == 403


def test_cancelled_sign_in_and_admin_secret(client, make_account, owner, deere, platform_app):
    a = make_account()
    url = client.post(f"{J}/connect", headers=a.h).json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    cb = client.get(f"{J}/callback?state={state}&error=access_denied", follow_redirects=False)
    assert cb.headers["location"].endswith("deere=cancelled")
    assert client.get(J, headers=a.h).json()["connection"]["status"] == "needs_auth"
    cfg = client.get(f"{BASE}/admin/john-deere", headers=owner.h).json()
    assert cfg["client_id"] == "app-123" and cfg["environment"] == "sandbox" and "secret" not in json.dumps({k: v for k, v in cfg.items() if k != "has_secret"})
    assert cfg["redirect_uri"].endswith("/api/v1/integrations/john-deere/callback")
    assert client.put(f"{BASE}/admin/john-deere", headers=owner.h, json={"scopes": "ag1 ag2"}).status_code == 400  # offline_access required
    assert client.get(f"{BASE}/admin/john-deere", headers=a.h).status_code == 403

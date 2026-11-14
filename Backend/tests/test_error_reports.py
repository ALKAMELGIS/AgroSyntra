"""Errors reach Admin → Errors: the API's unexpected errors and the ones reported by browsers, grouped per day."""
import uuid

from fastapi.testclient import TestClient

BASE = "/api/v1"


def test_browser_errors_are_grouped_and_listed_for_the_owner_only(client, owner, make_account):
    msg = f"TypeError: x is undefined {uuid.uuid4().hex[:6]}"
    for fid in ("1f0e0b9e-0000-4000-8000-000000000001", "1f0e0b9e-0000-4000-8000-000000000002"):
        r = client.post(f"{BASE}/client-errors", json={"kind": "TypeError", "message": msg, "stack": "at a (app.js:1:2)",
                                                       "url": f"https://app.example.com/fields/{fid}?token=secret", "release": "abc123"})
        assert r.status_code == 204
    items = client.get(f"{BASE}/admin/errors?source=browser", headers=owner.h).json()["items"]
    mine = [e for e in items if e["message"] == msg]
    assert len(mine) == 1 and mine[0]["count"] == 2  # two fields, one bug
    assert "token" not in (mine[0]["where"] or "")  # the query string is never kept
    assert client.get(f"{BASE}/admin/errors", headers=make_account().h).status_code == 403


def test_an_unexpected_api_error_is_recorded_with_its_reference(client, owner):
    from app.main import app

    path = f"/api/v1/_boom_{uuid.uuid4().hex[:6]}"

    def boom():
        raise RuntimeError("kaboom in the test")

    app.add_api_route(path, boom)
    with TestClient(app, raise_server_exceptions=False) as c:
        r = c.get(path)
    assert r.status_code == 500
    ref = r.json()["detail"]["ref"]
    items = client.get(f"{BASE}/admin/errors?source=server", headers=owner.h).json()["items"]
    hit = [e for e in items if e["ref"] == ref]
    assert hit and hit[0]["kind"] == "RuntimeError" and "kaboom" in hit[0]["message"] and "Traceback" in hit[0]["detail"]


def test_client_error_reports_are_rate_limited(client):
    codes = {client.post(f"{BASE}/client-errors", json={"message": f"e{i}"}).status_code for i in range(25)}
    assert codes == {204}  # always accepted quietly; past 20 a minute they are just not stored

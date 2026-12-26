"""Continue with GitHub / Google by redirect: start → provider → callback → one-time code → session."""
import uuid
from urllib.parse import parse_qs, urlsplit

import pytest

RETURN = "http://localhost:5173/login"


@pytest.fixture()
def github(monkeypatch):
    from app.api.v1 import oauth
    from app.core import config

    s = config.get_settings()
    monkeypatch.setattr(s, "github_client_id", "gh-client")
    monkeypatch.setattr(s, "github_client_secret", "gh-secret")
    who = {"id": str(uuid.uuid4().int)[:9], "email": f"gh{uuid.uuid4().hex[:8]}@example.com", "name": "Omar"}
    monkeypatch.setattr(oauth, "_profile", lambda provider, code, creds: (who["id"], who["email"], who["name"]) if code == "good" else (_ for _ in ()).throw(oauth.Unauthorized("sign_in_refused")))
    return who


def _start(client, provider="github", ret=RETURN):
    r = client.get(f"/api/v1/auth/oauth/{provider}/start", params={"return": ret}, follow_redirects=False)
    return r


def _callback(client, state, code="good", provider="github"):
    r = client.get(f"/api/v1/auth/oauth/{provider}/callback", params={"state": state, "code": code}, follow_redirects=False)
    assert r.status_code == 303
    return parse_qs(urlsplit(r.headers["location"]).query), r.headers["location"]


def test_github_sign_in_makes_one_account_and_the_code_works_once(client, github):
    assert client.get("/api/v1/auth/providers").json()["oauth"]["github"] is True
    r = _start(client)
    assert r.status_code == 303 and r.headers["location"].startswith("https://github.com/login/oauth/authorize?")
    q = parse_qs(urlsplit(r.headers["location"]).query)
    assert q["client_id"] == ["gh-client"] and q["redirect_uri"][0].endswith("/api/v1/auth/oauth/github/callback")
    back, url = _callback(client, q["state"][0])
    assert url.startswith(RETURN + "?") and "oauth" in back
    t = client.post("/api/v1/auth/oauth/exchange", json={"code": back["oauth"][0]})
    assert t.status_code == 200
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {t.json()['access_token']}"}).json()
    assert me["user"]["email"] == github["email"] and me["user"]["email_verified_at"] and len(me["memberships"]) == 1
    # the code is spent
    assert client.post("/api/v1/auth/oauth/exchange", json={"code": back["oauth"][0]}).status_code == 401
    # the second sign-in finds the same account
    r = _start(client)
    back, _ = _callback(client, parse_qs(urlsplit(r.headers["location"]).query)["state"][0])
    t2 = client.post("/api/v1/auth/oauth/exchange", json={"code": back["oauth"][0]}).json()
    me2 = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {t2['access_token']}"}).json()
    assert me2["user"]["id"] == me["user"]["id"]


def test_github_links_an_existing_account_with_the_same_email(client, github, make_account):
    acc = make_account(email=github["email"])
    r = _start(client)
    back, _ = _callback(client, parse_qs(urlsplit(r.headers["location"]).query)["state"][0])
    t = client.post("/api/v1/auth/oauth/exchange", json={"code": back["oauth"][0]}).json()
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {t['access_token']}"}).json()
    assert me["memberships"][0]["org_id"] == acc.org_id


def test_only_our_own_pages_receive_a_sign_in(client, github):
    assert _start(client, ret="https://evil.example/login").status_code == 400
    assert _start(client, provider="myspace").status_code == 404


def test_another_browser_cannot_finish_the_sign_in(client, github):
    r = _start(client)
    state = parse_qs(urlsplit(r.headers["location"]).query)["state"][0]
    client.cookies.clear()  # the callback arrives without this browser's cookie
    back, _ = _callback(client, state)
    assert back == {"oauth_error": ["expired"]}


def test_refused_or_cancelled_sign_in_goes_back_with_a_reason(client, github):
    r = _start(client)
    state = parse_qs(urlsplit(r.headers["location"]).query)["state"][0]
    back, _ = _callback(client, state, code="bad")
    assert back == {"oauth_error": ["sign_in_refused"]}
    r = _start(client)
    state = parse_qs(urlsplit(r.headers["location"]).query)["state"][0]
    c = client.get("/api/v1/auth/oauth/github/callback", params={"state": state, "error": "access_denied"}, follow_redirects=False)
    assert parse_qs(urlsplit(c.headers["location"]).query) == {"oauth_error": ["cancelled"]}


def test_a_provider_without_a_client_says_so(client):
    assert client.get("/api/v1/auth/providers").json()["oauth"]["github"] is False
    r = _start(client)
    assert r.status_code == 303 and parse_qs(urlsplit(r.headers["location"]).query) == {"oauth_error": ["github_not_set_up"]}

"""Closing an account (App Store / Google Play): own farms go with all their data and files; shared farms keep going."""

from app.services import storage

FIELD = {"type": "Polygon", "coordinates": [[[36.0, 50.0], [36.01, 50.0], [36.01, 50.01], [36.0, 50.01], [36.0, 50.0]]]}


def test_account_deletion(client, make_account):
    owner = make_account("Team farm")
    helper = make_account("Helper home")
    inv = client.post("/api/v1/orgs/current/invitations", headers=owner.h, json={"email": helper.email, "role": "viewer"})
    client.post("/api/v1/invitations/accept", headers={"Authorization": helper.h["Authorization"]}, json={"token": inv.json()["token"]})
    fid = client.post("/api/v1/fields", headers=helper.h, json={"name": "Mine", "geometry": FIELD}).json()["id"]
    storage.put_at(f"orgs/{helper.org_id}/test/x.txt", b"x")
    ok = {"password": "super-secret-pass", "confirm_email": helper.email}
    # wrong email or password: nothing happens
    assert client.post("/api/v1/auth/me/delete", headers=helper.h, json={**ok, "confirm_email": "x@y.z"}).status_code == 400
    assert client.post("/api/v1/auth/me/delete", headers=helper.h, json={**ok, "password": "nope-nope-nope"}).status_code == 400
    # the only owner of a farm that has other members must hand it over first
    owner_del = client.post("/api/v1/auth/me/delete", headers=owner.h, json={"password": "super-secret-pass", "confirm_email": owner.email})
    assert owner_del.status_code == 409 and "Team farm" in owner_del.text
    # the helper goes: their own farm, its fields and files are gone; the shared farm stays, without them
    assert client.post("/api/v1/auth/me/delete", headers=helper.h, json=ok).status_code == 204
    assert not storage.exists(f"orgs/{helper.org_id}/test/x.txt")
    assert client.get("/api/v1/auth/me", headers=helper.h).status_code == 401
    login = client.post("/api/v1/auth/login", json={"email": helper.email, "password": "super-secret-pass"})
    assert login.status_code in (400, 401)
    members = client.get("/api/v1/orgs/current/members", headers=owner.h).json()
    assert [m["email"] for m in members] == [owner.email]
    from app.db.session import SessionLocal
    from app.models import Field

    db = SessionLocal()
    try:
        assert db.get(Field, __import__("uuid").UUID(fid)) is None
    finally:
        db.close()
    # now alone, the owner can close the account too
    assert client.post("/api/v1/auth/me/delete", headers=owner.h, json={"password": "super-secret-pass", "confirm_email": owner.email}).status_code == 204

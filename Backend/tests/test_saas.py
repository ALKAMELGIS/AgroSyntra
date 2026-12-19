"""Accounts and SaaS: the trial, its end and reminders, failed-payment notices, deletion grace, two-step sign-in,
Google sign-in, and the owner console (figures, attention list, accounts, drawer actions, staff access)."""
import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.core import totp


def _me(client, h):
    return client.get("/api/v1/auth/me", headers=h).json()


@pytest.mark.trial
def test_new_farm_starts_on_a_14_day_trial_without_a_name(client):
    email = f"t{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "long-enough-pass", "full_name": "Mona"})
    assert r.status_code == 201
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    m = _me(client, h)["memberships"][0]
    assert m["plan"] == "professional" and m["org_name"] == "Mona's farm"
    hh = {**h, "X-Org-Id": m["org_id"]}
    b = client.get("/api/v1/billing", headers=hh).json()
    assert b["subscription"]["status"] == "trialing"
    end = datetime.fromisoformat(b["subscription"]["current_period_end"])
    assert 13.9 < (end - datetime.now(UTC)).total_seconds() / 86400 <= 14.01
    # the first step names the farm and its crops
    r = client.patch("/api/v1/orgs/current", headers=hh, json={"name": "Al Ain Palms", "crops": ["Date palm", " Alfalfa "], "onboarded": True})
    assert r.status_code == 200 and r.json()["crops"] == ["Date palm", "Alfalfa"] and r.json()["onboarded_at"]


@pytest.mark.trial
def test_trial_reminders_once_then_free_plan_with_data_kept(client, db):
    from app.models import AuditLog, Subscription
    from app.services import billing, lifecycle

    email = f"t{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "long-enough-pass"})
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    org_id = uuid.UUID(_me(client, h)["memberships"][0]["org_id"])
    sub = billing.current_subscription(db, org_id)
    start = sub.current_period_end
    # 7 days left, twice in the same hour: one reminder
    lifecycle.run(db, at=start - timedelta(days=7))
    lifecycle.run(db, at=start - timedelta(days=7, hours=-1))
    lifecycle.run(db, at=start - timedelta(hours=12))  # the last day
    db.commit()
    steps = sorted(a.data["step"] for a in db.query(AuditLog).filter_by(org_id=org_id, action="email.trial"))
    assert steps == [0, 7]
    stats = lifecycle.run(db, at=start + timedelta(minutes=5))
    db.commit()
    assert stats.get("trials_ended") >= 1
    now_sub = billing.current_subscription(db, org_id)
    assert billing.current_plan(db, org_id).code == "free" and now_sub.status == "active"
    assert db.query(Subscription).filter_by(org_id=org_id).count() == 1


@pytest.mark.trial
def test_owner_console_figures_attention_drawer_and_actions(client, owner, db):
    from app.models import User
    from app.services import billing

    email = f"t{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "long-enough-pass", "org_name": "Green Oasis"})
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    org_id = _me(client, h)["memberships"][0]["org_id"]
    sub = billing.current_subscription(db, uuid.UUID(org_id))
    sub.current_period_end = datetime.now(UTC) + timedelta(days=2)
    db.commit()

    c = client.get("/api/v1/admin/console", headers=owner.h).json()
    assert c["trials"] >= 1 and c["trials_ending_7d"] >= 1 and len(c["signups_per_day"]) == 14
    assert any(a["org"] == "Green Oasis" and a["kind"] == "trial_ending" for a in c["attention"])
    rows = client.get("/api/v1/admin/accounts", headers=owner.h, params={"q": email[:9], "status": "trialing"}).json()["items"]
    assert [x["name"] for x in rows] == ["Green Oasis"] and rows[0]["owner_email"] == email and rows[0]["trial_days_left"] in (1, 2)
    d = client.get(f"/api/v1/admin/accounts/{org_id}", headers=owner.h).json()
    assert {u["key"] for u in d["usage"]} == {"area", "fields", "members", "credits"} and d["members_list"][0]["email"] == email

    r = client.post(f"/api/v1/admin/accounts/{org_id}/extend-trial", headers=owner.h, json={"days": 7})
    assert r.status_code == 200 and r.json()["trial_days_left"] >= 8

    # sign in as: a short session of the owner, logged
    r = client.post(f"/api/v1/admin/accounts/{org_id}/impersonate", headers=owner.h)
    assert r.status_code == 200
    as_owner = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert _me(client, as_owner)["user"]["email"] == email
    hist = client.get(f"/api/v1/admin/accounts/{org_id}", headers=owner.h).json()["history"]
    assert any(x["action"] == "support.signed_in_as" for x in hist) and any(x["action"] == "admin.trial_extended" for x in hist)

    # deletion: suspended at once, restorable, then gone after the grace
    r = client.post(f"/api/v1/admin/accounts/{org_id}/delete", headers=owner.h)
    assert r.json()["status"] == "deleting"
    assert client.get("/api/v1/fields", headers={**h, "X-Org-Id": org_id}).status_code == 403
    assert client.post(f"/api/v1/admin/accounts/{org_id}/restore", headers=owner.h).json()["status"] == "trialing"
    client.post(f"/api/v1/admin/accounts/{org_id}/delete", headers=owner.h)
    from app.services import lifecycle

    db.expire_all()
    assert lifecycle.run(db, at=datetime.now(UTC) + timedelta(days=31))["deleted"] >= 1
    db.commit()
    assert client.get(f"/api/v1/admin/accounts/{org_id}", headers=owner.h).status_code == 404

    # support staff: may read and sign in as, may not touch money or trials
    staff_email = f"s{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": staff_email, "password": "long-enough-pass"})
    sh = {"Authorization": f"Bearer {r.json()['access_token']}"}
    u = db.query(User).filter_by(email=staff_email).one()
    assert client.patch(f"/api/v1/admin/users/{u.id}", headers=owner.h, json={"platform_role": "support"}).status_code == 200
    assert client.get("/api/v1/admin/console", headers=sh).status_code == 200
    assert client.post(f"/api/v1/admin/accounts/{owner.org_id}/extend-trial", headers=sh, json={"days": 3}).status_code == 403
    assert client.get("/api/v1/admin/plans", headers=sh).status_code == 403


def test_failed_payment_notices_on_days_1_3_7(client, make_account, db):
    from app.models import AuditLog
    from app.services import billing, lifecycle

    a = make_account("Sahara Agri")
    org_id = uuid.UUID(a.org_id)
    sub = billing.current_subscription(db, org_id)
    due = datetime.now(UTC) - timedelta(days=3, hours=1)
    sub.status, sub.current_period_end = "past_due", due
    db.commit()
    lifecycle.dunning(db, datetime.now(UTC))
    lifecycle.dunning(db, datetime.now(UTC))
    db.commit()
    assert [x.data["step"] for x in db.query(AuditLog).filter_by(org_id=org_id, action="email.dunning")] == [3]
    lifecycle.dunning(db, due + timedelta(days=7, minutes=1))
    db.commit()
    assert sorted(x.data["step"] for x in db.query(AuditLog).filter_by(org_id=org_id, action="email.dunning")) == [3, 7]


def test_two_step_sign_in(client, make_account):
    a = make_account("Two step farm")
    s = client.post("/api/v1/auth/2fa/setup", headers=a.h).json()
    assert s["otpauth_url"].startswith("otpauth://totp/AgroSyntra:")
    assert client.post("/api/v1/auth/2fa/enable", headers=a.h, json={"secret": s["secret"], "code": "000000"}).status_code == 400
    assert client.post("/api/v1/auth/2fa/enable", headers=a.h, json={"secret": s["secret"], "code": totp.code_at(s["secret"], time.time())}).status_code == 204
    r = client.post("/api/v1/auth/login", json={"email": a.email, "password": "super-secret-pass"})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "two_factor_required"
    assert client.post("/api/v1/auth/login", json={"email": a.email, "password": "super-secret-pass", "otp": "123456"}).status_code == 401
    r = client.post("/api/v1/auth/login", json={"email": a.email, "password": "super-secret-pass", "otp": totp.code_at(s["secret"], time.time())})
    assert r.status_code == 200
    assert _me(client, a.h)["user"]["two_factor"] is True


def test_totp_matches_rfc_6238():
    import base64

    secret = base64.b32encode(b"12345678901234567890").decode()
    assert totp.code_at(secret, 59, digits=8) == "94287082"
    assert totp.code_at(secret, 1111111109, digits=8) == "07081804"
    assert totp.code_at(secret, 2000000000, digits=8) == "69279037"


@pytest.mark.trial
def test_google_sign_in_creates_once_and_links(client, db, monkeypatch):
    from app.api.v1 import auth
    from app.services import settings_store

    monkeypatch.setitem(settings_store.DEFAULTS, "google_client_id", "client-123.apps.googleusercontent.com")
    email = f"g{uuid.uuid4().hex[:8]}@gmail.com"
    claims = {"aud": "client-123.apps.googleusercontent.com", "iss": "https://accounts.google.com", "email": email, "email_verified": "true", "sub": "1093", "name": "Sara"}
    monkeypatch.setattr(auth, "_google_claims", lambda cred, cid: claims if cid == claims["aud"] else {})
    assert client.get("/api/v1/auth/providers").json()["google_client_id"].startswith("client-123")
    r1 = client.post("/api/v1/auth/google", json={"credential": "x"})
    r2 = client.post("/api/v1/auth/google", json={"credential": "x"})
    assert r1.status_code == r2.status_code == 200
    me = _me(client, {"Authorization": f"Bearer {r2.json()['access_token']}"})
    assert me["user"]["email"] == email and me["user"]["email_verified_at"] and len(me["memberships"]) == 1
    assert me["memberships"][0]["org_name"] == "Sara's farm"

"""Report delivery: admin e-mail server, scheduled e-mails of the reports, and share links."""
from datetime import UTC, datetime, timedelta
from email import message_from_bytes

from tests.test_api import FIELD


class FakeSMTP:
    sent: list = []

    def __init__(self, host, port, timeout=None):
        self.host, self.port = host, port

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self):
        pass

    def login(self, user, password):
        assert user == "mailer" and password == "s3cret"

    def send_message(self, msg):
        FakeSMTP.sent.append(message_from_bytes(msg.as_bytes()))


def test_email_settings_schedule_and_share(client, make_account, owner, monkeypatch):
    import smtplib

    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    FakeSMTP.sent = []
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "North", "geometry": FIELD}).json()["id"]

    # no e-mail server yet: the overview says so and "send now" records why it failed
    ov = client.get("/api/v1/reports/delivery", headers=a.h).json()
    assert ov["email_configured"] is False and ov["schedules"] == []
    body = {"name": "Weekly to owner", "kind": "field", "field_ids": [fid], "format": "pdf", "lang": "ar", "frequency": "weekly", "weekday": 6, "hour": 7,
            "recipients": ["owner@example.com"]}
    s = client.post("/api/v1/reports/schedules", headers=a.h, json=body)
    assert s.status_code == 201, s.text
    s = s.json()
    assert s["next_run_at"] and datetime.fromisoformat(s["next_run_at"]) > datetime.now(UTC)
    r = client.post(f"/api/v1/reports/schedules/{s['id']}/send", headers=a.h).json()
    assert r["status"] == "failed" and "e-mail server" in r["error"]

    # admin sets the server; the password is never returned and generic settings don't list it
    assert client.put("/api/v1/admin/email", headers=a.h, json={"host": "x"}).status_code == 403
    cfg = client.put("/api/v1/admin/email", headers=owner.h, json={"host": "smtp.example.com", "port": 587, "user": "mailer", "password": "s3cret",
                                                                  "sender": "AgroSyntra <reports@example.com>", "tls": True}).json()
    assert cfg["has_password"] and "password" not in cfg and "password_enc" not in cfg and cfg["active_source"] == "admin"
    assert "smtp" not in client.get("/api/v1/admin/settings", headers=owner.h).json()["settings"]
    assert client.put("/api/v1/admin/settings/smtp", headers=owner.h, json={"value": {}}).status_code == 404
    assert client.post("/api/v1/admin/email/test", headers=owner.h, json={"to": "me@example.com"}).json()["ok"]

    # send now: an Arabic e-mail with the verdict per field and the PDF attached
    r = client.post(f"/api/v1/reports/schedules/{s['id']}/send", headers=a.h).json()
    assert r["status"] == "sent" and r["schedule"]["last_sent_at"], r
    m = FakeSMTP.sent[-1]
    assert m["To"] == "owner@example.com" and "North" in str(m["Subject"])
    parts = list(m.walk())
    html = next(p for p in parts if p.get_content_type() == "text/html").get_payload(decode=True).decode()
    assert 'dir="rtl"' in html and "North" in html
    pdf = next(p for p in parts if p.get_content_type() == "application/pdf")
    assert pdf.get_filename().endswith(".pdf") and pdf.get_payload(decode=True)[:4] == b"%PDF"

    # due schedules go out from the background run, then move to the next week
    from app.db.session import SessionLocal
    from app.models import ReportSchedule
    from app.services.report_delivery import run_due

    db = SessionLocal()
    row = db.get(ReportSchedule, __import__("uuid").UUID(s["id"]))
    row.next_run_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    n = len(FakeSMTP.sent)
    assert run_due(db)["sent"] == 1 and len(FakeSMTP.sent) == n + 1
    db.refresh(row)
    assert datetime.now(UTC) + timedelta(days=1) < row.next_run_at <= datetime.now(UTC) + timedelta(days=7)  # the next weekly slot
    db.close()

    # validation and editing
    assert client.post("/api/v1/reports/schedules", headers=a.h, json={**body, "recipients": ["not-an-email"]}).status_code == 422
    assert client.post("/api/v1/reports/schedules", headers=a.h, json={**body, "recipients": []}).status_code == 422
    up = client.put(f"/api/v1/reports/schedules/{s['id']}", headers=a.h, json={**body, "frequency": "monthly", "day_of_month": 1, "enabled": False}).json()
    assert up["frequency"] == "monthly" and up["next_run_at"] is None
    season = client.post("/api/v1/reports/schedules", headers=a.h, json={**body, "kind": "season", "format": "xlsx", "lang": "en", "field_ids": []}).json()
    r = client.post(f"/api/v1/reports/schedules/{season['id']}/send", headers=a.h).json()
    assert r["status"] == "sent"
    att = [p for p in FakeSMTP.sent[-1].walk() if p.get_filename()]
    assert att and att[0].get_filename().endswith(".xlsx")

    # share link: opens without signing in, can be revoked
    sh = client.post("/api/v1/reports/shares", headers=a.h, json={"kind": "field", "field_id": fid, "format": "pdf", "lang": "ar", "days": 7}).json()
    token = sh["url"].rsplit("/", 1)[-1]
    pub = client.get(f"/api/v1/public/reports/{token}")
    assert pub.status_code == 200 and pub.content[:4] == b"%PDF" and pub.headers["content-disposition"].startswith("inline")
    ov = client.get("/api/v1/reports/delivery", headers=a.h).json()
    assert ov["email_configured"] and ov["shares"][0]["opens"] == 1 and len(ov["schedules"]) == 2
    other = make_account(org_name="Other")
    assert client.delete(f"/api/v1/reports/shares/{sh['id']}", headers=other.h).status_code == 404
    assert client.delete(f"/api/v1/reports/shares/{sh['id']}", headers=a.h).status_code == 204
    gone = client.get(f"/api/v1/public/reports/{token}")
    assert gone.status_code == 404 and "انتهت" in gone.text
    assert client.get("/api/v1/public/reports/" + "x" * 30).status_code == 404
    assert client.delete(f"/api/v1/reports/schedules/{s['id']}", headers=a.h).status_code == 204

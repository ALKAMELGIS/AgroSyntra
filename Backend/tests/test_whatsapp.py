"""WhatsApp alerts (verified numbers, Arabic wording, minimum severity) and the daily weather brief."""

import json
import re
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx

from tests.test_api import FIELD
from tests.test_report_delivery import FakeSMTP

SENT: list = []


def _meta(request: httpx.Request) -> httpx.Response:
    SENT.append({"url": str(request.url), "auth": request.headers.get("authorization"), "body": json.loads(request.content)})
    return httpx.Response(200, json={"messages": [{"id": f"wamid.{len(SENT)}"}]})


def _twilio(request: httpx.Request) -> httpx.Response:
    SENT.append({"url": str(request.url), "form": dict(x.split("=", 1) for x in request.content.decode().split("&"))})
    return httpx.Response(201, json={"sid": "SM1"})


def _params(m: dict) -> list[str]:
    return [p["text"] for p in m["body"]["template"]["components"][0]["parameters"]]


def _forecast(db, lat, lon):
    today = date.today()
    days = [(today + timedelta(days=i)).isoformat() for i in range(7)]
    hours = [f"{days[0]}T{h:02d}:00" for h in range(24)]
    return {
        "provider": "test",
        "step_hours": 1,
        "daily": {"time": days, "temperature_2m_max": [47, 38] + [35] * 5, "temperature_2m_min": [29, 26] + [24] * 5, "wind_speed_10m_max": [12, 45] + [10] * 5, "precipitation_sum": [0] * 7},
        "hourly": {"time": hours, "wind_speed_10m": [8] * 24, "precipitation": [0] * 24, "precipitation_probability": [0] * 24, "temperature_2m": [22 if 5 <= h <= 9 else 35 for h in range(24)]},
    }


def test_whatsapp_alerts_and_weather_brief(client, make_account, owner, monkeypatch):
    import smtplib

    from app.db.session import SessionLocal
    from app.models import Alert, AlertPreference
    from app.services import notify, weather, whatsapp

    monkeypatch.setattr(whatsapp, "_TRANSPORT", {"meta": httpx.MockTransport(_meta), "twilio": httpx.MockTransport(_twilio)})
    monkeypatch.setattr(weather, "forecast", _forecast)
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    SENT.clear()
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD}).json()["id"]
    assert client.get("/api/v1/alerts/channels", headers=a.h).json()["whatsapp_configured"] is False
    assert client.post("/api/v1/alerts/whatsapp/verify", headers=a.h, json={"phone": "+971501234567"}).status_code == 400

    # admin connects Meta; the token is never returned
    cfg = client.put(
        "/api/v1/admin/whatsapp", headers=owner.h, json={"provider": "meta", "meta_phone_number_id": "1055", "secret": "EAAG-token", "template_ar": "agrosyntra_alert", "template_en": "agrosyntra_alert"}
    ).json()
    assert cfg["configured"] and cfg["has_secret"] and "secret" not in cfg and "secret_enc" not in cfg
    assert client.put("/api/v1/admin/whatsapp", headers=a.h, json={}).status_code == 403
    assert client.post("/api/v1/admin/whatsapp/test", headers=owner.h, json={"to": "+971 50 000 0000"}).json()["ok"]
    assert SENT[-1]["auth"] == "Bearer EAAG-token" and SENT[-1]["url"].endswith("/1055/messages")

    # verification: a bad number, a wrong code, then the right one
    assert client.post("/api/v1/alerts/whatsapp/verify", headers=a.h, json={"phone": "0501234"}).status_code == 400
    r = client.post("/api/v1/alerts/whatsapp/verify", headers=a.h, json={"phone": "00971 50 123 4567", "lang": "ar"})
    assert r.status_code == 200 and r.json()["sent_to"] == "+971501234567"
    m = SENT[-1]["body"]
    assert m["to"] == "971501234567" and m["template"]["language"]["code"] == "ar"
    code = re.search(r"\d{6}", _params(SENT[-1])[1]).group(0)
    assert client.post("/api/v1/alerts/whatsapp/verify", headers=a.h, json={"phone": "+971501234567"}).status_code == 400  # one code a minute
    assert "_wa_code" not in client.get("/api/v1/alerts/settings", headers=a.h).json()
    wrong = "000000" if code != "000000" else "111111"
    assert client.post("/api/v1/alerts/whatsapp/confirm", headers=a.h, json={"code": wrong}).status_code == 400
    p = client.post("/api/v1/alerts/whatsapp/confirm", headers=a.h, json={"code": code}).json()
    assert p["whatsapp"] is True and p["whatsapp_phone"] == "+971501234567"
    assert client.post("/api/v1/alerts/whatsapp/test", headers=a.h).json()["ok"]

    # alerts: critical heat in Arabic, info never, then nothing twice
    db = SessionLocal()
    org = uuid.UUID(a.org_id)

    from app.services.fleet.alerts import org_timezone

    tomorrow = (datetime.now(org_timezone(db, org)).date() + timedelta(days=1)).isoformat()  # the farm's tomorrow
    db.add_all(
        [
            Alert(
                org_id=org,
                kind="heat",
                severity="critical",
                title="Extreme heat tomorrow: 47 °C",
                body="Pivot A. Irrigate early.",
                dedupe_key=f"h{uuid.uuid4()}",
                data={"date": tomorrow, "value": 47.2, "fields": "Pivot A"},
            ),
            Alert(org_id=org, field_id=uuid.UUID(fid), kind="new_image", severity="info", title="New clear image", body="", dedupe_key=f"i{uuid.uuid4()}", data={}),
            Alert(
                org_id=org,
                field_id=uuid.UUID(fid),
                kind="vegetation_drop",
                severity="warning",
                title="Vegetation dropped in Pivot A",
                body="Scout",
                dedupe_key=f"v{uuid.uuid4()}",
                data={"date": date.today().isoformat(), "mean_delta": -0.14, "area_ha": 3.2, "share_pct": 12},
            ),
        ]
    )
    db.commit()
    n = len(SENT)
    assert notify.dispatch_alerts(db)["sent"] == 2
    texts = [_params(x) for x in SENT[n:]]
    assert any(h.startswith("حر شديد") and "47" in h and "غداً" in h for h, _ in texts)
    assert any("تراجع النمو في Pivot A" in h and "12%" in d and "/fields/" in d for h, d in texts)
    assert notify.dispatch_alerts(db)["sent"] == 0
    # only critical from now on; English
    client.put("/api/v1/alerts/settings", headers=a.h, json={"whatsapp_min": "critical", "lang": "en"})
    db.add(Alert(org_id=org, kind="wind", severity="warning", title="Strong wind", body="Postpone spraying", dedupe_key=f"w{uuid.uuid4()}", data={}))
    db.add(Alert(org_id=org, kind="frost", severity="critical", title="Frost risk tomorrow: 1 °C", body="Protect crops", dedupe_key=f"f{uuid.uuid4()}", data={}))
    db.commit()
    n = len(SENT)
    assert notify.dispatch_alerts(db)["sent"] == 1 and _params(SENT[n])[0] == "Frost risk tomorrow: 1 °C"

    # daily weather brief at the chosen hour, once a day, WhatsApp + e-mail
    client.put("/api/v1/admin/email", headers=owner.h, json={"host": "smtp.example.com", "user": "mailer", "password": "s3cret", "sender": "x@example.com"})
    client.put("/api/v1/alerts/settings", headers=a.h, json={"lang": "ar", "weather_brief": True, "weather_brief_hour": 6, "weather_brief_email": True})
    prev = client.get("/api/v1/alerts/weather-brief", headers=a.h, params={"lang": "ar"}).json()
    assert prev["heading"].startswith("مزرعتك اليوم") and "أولويات اليوم" in prev["text"] and "حر شديد" in prev["text"] and "الرش ممكن 05:00–10:00" in prev["text"]
    from app.services.fleet.alerts import org_timezone

    tz = org_timezone(db, org)
    at6 = datetime.now(tz).replace(hour=6, minute=30).astimezone(UTC)
    n, mails = len(SENT), len(FakeSMTP.sent)
    assert notify.send_briefs(db, at6)["sent"] == 2
    assert _params(SENT[n])[0].startswith("مزرعتك اليوم") and len(FakeSMTP.sent) == mails + 1
    assert notify.send_briefs(db, at6 + timedelta(minutes=30))["sent"] == 0  # already sent today
    assert notify.send_briefs(db, at6 - timedelta(hours=2))["sent"] == 0  # before the hour (other day) — nothing
    assert client.post("/api/v1/alerts/weather-brief/send", headers=a.h).status_code == 200
    pref = db.query(AlertPreference).filter_by(org_id=org).one()
    db.refresh(pref)
    assert pref.prefs["weather_brief_last"] and not pref.prefs.get("weather_brief_error")
    db.close()

    # Twilio, then unlink
    client.put("/api/v1/admin/whatsapp", headers=owner.h, json={"provider": "twilio", "twilio_sid": "AC1", "twilio_from": "+14155238886", "secret": "tok", "mode": "text"})
    assert client.post("/api/v1/alerts/whatsapp/test", headers=a.h).json()["ok"]
    f = SENT[-1]["form"]
    assert SENT[-1]["url"].endswith("/Accounts/AC1/Messages.json") and "whatsapp%3A%2B971501234567" in f["To"] and "Body" in f
    p = client.delete("/api/v1/alerts/whatsapp", headers=a.h).json()
    assert p["whatsapp"] is False and "whatsapp_phone" not in p

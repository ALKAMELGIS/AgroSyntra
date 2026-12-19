"""The Advisor's actions on the server: roles decide who may confirm what; crops with the rotation's verdict; field notes
pinned where the phone is; reports e-mailed only by the owner or an admin; the farm's memory; today's priorities; next
week's irrigation; farm tables."""

from datetime import date, timedelta

from tests.test_api import FIELD
from tests.test_whatsapp import _forecast


def _member(client, owner, member, role):
    inv = client.post("/api/v1/orgs/current/invitations", headers=owner.h, json={"email": member.email, "role": role})
    client.post("/api/v1/invitations/accept", headers={"Authorization": member.h["Authorization"]}, json={"token": inv.json()["token"]})
    return {"Authorization": member.h["Authorization"], "X-Org-Id": owner.org_id}


def _ask(client, h, msg, lang="en"):
    return client.post("/api/v1/assistant/chat", headers=h, json={"message": msg, "lang": lang}).json()


def test_roles_crops_notes_reports(client, make_account, monkeypatch):
    from app.services import weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    boss = make_account("Roles farm")
    fid = client.post("/api/v1/fields", headers=boss.h, json={"name": "Pivot 4", "geometry": FIELD}).json()["id"]
    worker = _member(client, boss, make_account("Worker home"), "operator")
    # a worker records work, but may not plan: the card says so and the server refuses
    rec = _ask(client, worker, "record 20 mm irrigation on Pivot 4")["card"]["commands"][0]
    assert rec["allowed"] and client.post(f"/api/v1/assistant/actions/{rec['id']}/confirm", headers=worker).json()["status"] == "confirmed"
    plan = _ask(client, worker, "schedule spraying on Pivot 4 tomorrow")["card"]["commands"][0]
    assert plan["allowed"] is False
    assert client.post(f"/api/v1/assistant/actions/{plan['id']}/confirm", headers=worker).status_code == 403
    assert client.post(f"/api/v1/assistant/actions/{plan['id']}/confirm", headers=boss.h).json()["status"] == "confirmed"

    # a crop for the season, with the rotation's verdict from the field's history
    old = client.post("/api/v1/seasons", headers=boss.h, json={"name": "2025/26", "start_date": "2025-09-01", "end_date": "2026-08-31"}).json()["id"]
    cur = client.post("/api/v1/seasons", headers=boss.h, json={"name": "2026/27", "start_date": "2026-09-01", "end_date": "2027-08-31"}).json()["id"]
    client.put(f"/api/v1/fields/{fid}/crops", headers=boss.h, json={"season_id": old, "crop": "Wheat, winter"})
    from app.db.session import SessionLocal
    from app.models import Organization
    from app.services import agent_commands

    with SessionLocal() as db:
        org = db.get(Organization, __import__("uuid").UUID(boss.org_id))
        c = agent_commands.command(db, org.id, {"action": "set_crop", "field": "pivot 4", "crop": "Wheat, winter", "season": "2026/27"}, None, "en")
    assert c["rotation"] == "risk" and "Wheat" in c["summary"] and c["payload"]["season_id"] == cur
    from app.services import agent_actions

    with SessionLocal() as db:
        a = agent_actions.store(db, org.id, None, c)
        db.commit()
        aid = str(a.id)
    assert client.post(f"/api/v1/assistant/actions/{aid}/confirm", headers=worker).status_code == 403
    assert client.post(f"/api/v1/assistant/actions/{aid}/confirm", headers=boss.h).json()["status"] == "confirmed"
    from app.models import FieldSeason

    with SessionLocal() as db:
        assert db.query(FieldSeason).filter_by(field_id=__import__("uuid").UUID(fid), season_id=__import__("uuid").UUID(cur)).one().crop == "Wheat, winter"

    # a field note pinned where the phone is (inside the field), else on the field
    with SessionLocal() as db:
        n = agent_commands.command(db, org.id, {"action": "note", "field": "Pivot 4", "note": "yellow patches in the north"}, None, "en")
        a = agent_actions.store(db, org.id, None, n)
        db.commit()
        nid = str(a.id)
    r = client.post(f"/api/v1/assistant/actions/{nid}/confirm", headers=worker, json={"lat": 48.5020, "lon": 32.0030}).json()
    assert r["status"] == "confirmed" and r["result"]["gps"]
    notes = client.get(f"/api/v1/notes?field_id={fid}", headers=boss.h).json()
    notes = notes.get("items") if isinstance(notes, dict) else notes
    assert notes[0]["text"] == "yellow patches in the north" and abs(notes[0]["lat"] - 48.502) < 1e-4

    # sending a report: only the owner or an admin; without an e-mail server it fails with the reason
    with SessionLocal() as db:
        s = agent_commands.command(db, org.id, {"action": "send_report", "report": "brief", "field": "Pivot 4", "to": ["boss@example.com"]}, None, "en")
        assert agent_commands.command(db, org.id, {"action": "send_report", "report": "brief", "field": "Pivot 4", "to": ["Nobody Known"]}, None, "en")["error"].startswith("Unknown")
        a = agent_actions.store(db, org.id, None, s)
        db.commit()
        sid = str(a.id)
    assert client.post(f"/api/v1/assistant/actions/{sid}/confirm", headers=worker).status_code == 403
    r = client.post(f"/api/v1/assistant/actions/{sid}/confirm", headers=boss.h)
    assert r.status_code == 400 and "e-mail" in r.json()["detail"]["message"].lower()
    log = client.get("/api/v1/assistant/actions?status=failed", headers=boss.h).json()
    assert [x["action"] for x in log] == ["send_report"]


def test_memory_today_irrigation_tables(client, make_account, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import Alert, Operation
    from app.services import irrigation, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account("Memory farm")
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot 7", "geometry": FIELD, "irrigation": "center pivot"}).json()["id"]
    # memory: kept, replaced on the same subject, listed, deleted
    r = _ask(client, a.h, "تذكّر أن سعر بالة البرسيم 45 درهم", "ar")
    assert r["card"]["memory"] == ["سعر بالة البرسيم 45 درهم"]
    _ask(client, a.h, "remember that our water quota is 1.5 million m3")
    _ask(client, a.h, "تذكر ان سعر بالة البرسيم 50 درهم")
    mem = client.get("/api/v1/assistant/memory", headers=a.h).json()
    assert sorted(m["text"] for m in mem) == ["our water quota is 1.5 million m3", "سعر بالة البرسيم 50 درهم"]
    assert client.delete(f"/api/v1/assistant/memory/{mem[0]['id']}", headers=a.h).status_code == 204

    # today: an overdue job (done / postpone) and a drop to scout
    with SessionLocal() as db:
        import uuid

        org = uuid.UUID(a.org_id)
        db.add(Operation(org_id=org, field_id=uuid.UUID(fid), kind="fertilizing", status="planned", planned_date=date.today() - timedelta(days=3)))
        db.add(Alert(org_id=org, field_id=uuid.UUID(fid), kind="vegetation_drop", severity="warning", title="Drop on Pivot 7", body="", dedupe_key="d1", data={"share_pct": 18}))
        db.commit()
    items = client.get("/api/v1/assistant/today?lang=en", headers=a.h).json()["items"]
    kinds = [(x["action"], x.get("kind")) for x in items]
    assert ("done", "fertilizing") in kinds and ("postpone", "fertilizing") in kinds and ("plan", "scouting") in kinds
    done = next(x for x in items if x["action"] == "done")
    assert "3 days late" in done["summary"]
    post = next(x for x in items if x["action"] == "postpone")
    assert client.post(f"/api/v1/assistant/actions/{post['id']}/confirm", headers=a.h).json()["result"]["planned_date"] == (date.today() + timedelta(days=2)).isoformat()
    again = client.get("/api/v1/assistant/today?lang=en", headers=a.h).json()["items"]
    assert done["operation_id"] and not any(x.get("operation_id") == done["operation_id"] for x in again)  # postponed: no longer due
    scout = next(x for x in items if x.get("kind") == "scouting")
    assert scout["sheet"].endswith("lang=en")

    # next week's irrigation: one planned job per irrigated field, from the water balance
    monkeypatch.setattr(irrigation, "plan", lambda db, f, today=None: {"week": {"gross_mm": 42.0, "volume_m3": 9100}, "schedule": {"type": "pivot", "passes": 3, "gross_mm_per_pass": 14.0, "speed_pct": 40},
                                                                     "next_irrigation": date.today().isoformat(), "status": "irrigate_now"})
    r = _ask(client, a.h, "plan irrigation this week")
    (c,) = r["card"]["commands"]
    assert c["action"] == "plan" and c["kind"] == "irrigation" and "42.0 mm" in c["summary"] and "3 passes" in c["summary"]
    assert client.post(f"/api/v1/assistant/actions/{c['id']}/confirm", headers=a.h).json()["status"] == "confirmed"

    # a farm table
    r = _ask(client, a.h, "which fields are behind? overdue jobs")
    (tb,) = r["card"]["tables"]
    assert tb["kind"] == "work" and tb["rows"][0]["field"] == "Pivot 7" and tb["rows"][0]["late"] == 0 and r["answer"] == "No overdue jobs"


def test_manager_week(client, make_account, monkeypatch):
    import io
    import uuid

    from pypdf import PdfReader

    from app.db.session import SessionLocal
    from app.models import Operation

    a = make_account("Manager farm")
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot 9", "geometry": FIELD}).json()["id"]
    with SessionLocal() as db:
        org, f = uuid.UUID(a.org_id), uuid.UUID(fid)
        db.add(Operation(org_id=org, field_id=f, kind="spraying", status="planned", planned_date=date.today() - timedelta(days=2)))
        db.add(Operation(org_id=org, field_id=f, kind="irrigation", status="done", planned_date=date.today() - timedelta(days=1), completed_date=date.today() - timedelta(days=1)))
        db.commit()
    d = client.get("/api/v1/reports/manager-week?format=json", headers=a.h).json()
    assert d["planned"] == 2 and d["done"] == 1 and d["late"] == [{"field": "Pivot 9", "job": "spraying", "date": (date.today() - timedelta(days=2)).isoformat(), "days": 2}]
    assert d["work"]["rows"] == [{"field": "Pivot 9", "crop": "", "done": 1, "next": 0, "late": 1}]
    assert any("Pivot 9" in x for x in d["first"])
    for lang in ("en", "ar"):
        body = client.get(f"/api/v1/reports/manager-week?format=pdf&lang={lang}", headers=a.h).content
        assert len(PdfReader(io.BytesIO(body)).pages) == 1
    assert "1 jobs overdue" in PdfReader(io.BytesIO(client.get("/api/v1/reports/manager-week?format=pdf", headers=a.h).content)).pages[0].extract_text()
    assert client.get("/api/v1/reports/manager-week?format=xlsx&lang=ar", headers=a.h).content[:2] == b"PK"
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "manager summary report for the week"}).json()
    assert r["card"]["files"][0]["report"] == "manager_week"


def test_today_one_item_per_field_when_alerts_repeat(client, make_account, monkeypatch):
    """Several irrigation alerts on one field (the screen showed the same 'Irrigate' line five times) give one item."""
    import uuid

    from app.db.session import SessionLocal
    from app.models import Alert
    from app.services import irrigation, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    monkeypatch.setattr(irrigation, "plan", lambda db, f, today=None: {"week": {"gross_mm": 63.6, "volume_m3": 9100}, "schedule": {"type": "pivot", "passes": 5, "gross_mm_per_pass": 12.7, "speed_pct": 40},
                                                                     "next_irrigation": date.today().isoformat(), "status": "irrigate_now"})
    a = make_account("Repeat farm")
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "AOI 1", "geometry": FIELD, "irrigation": "center pivot"}).json()["id"]
    with SessionLocal() as db:
        for i, kind in enumerate(["irrigation", "irrigation", "irrigation_critical", "irrigation", "irrigation"]):
            db.add(Alert(org_id=uuid.UUID(a.org_id), field_id=uuid.UUID(fid), kind=kind, severity="warning", title="Water", body="", dedupe_key=f"w{i}", data={}))
        db.commit()
    items = client.get("/api/v1/assistant/today?lang=en", headers=a.h).json()["items"]
    irr = [x for x in items if x.get("kind") == "irrigation"]
    assert len(irr) == 1 and "63.6 mm" in irr[0]["summary"]

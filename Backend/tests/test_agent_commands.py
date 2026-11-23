"""The Advisor acts: it makes the reports asked for (download links in the card) and prepares records and planned jobs
that are saved only when the user confirms (the card carries the exact API call); the built-in advisor answers a report
request in plain words without the AI."""

import json
from datetime import date, timedelta

import httpx

from tests.test_api import FIELD
from tests.test_whatsapp import _forecast


def _act_script(request: httpx.Request) -> httpx.Response:
    """A fake model: asks for a report and two records, then answers."""
    body = json.loads(request.content)
    last = body["messages"][-1]["content"]
    results = [b for b in last if isinstance(b, dict) and b.get("type") == "tool_result"] if isinstance(last, list) else []
    if not results:
        return httpx.Response(
            200,
            json={
                "stop_reason": "tool_use",
                "content": [
                    {"type": "tool_use", "id": "r1", "name": "make_report", "input": {"report": "water", "field": "بيفوت 1"}},
                    {"type": "tool_use", "id": "c1", "name": "propose_command", "input": {"action": "log", "kind": "irrigation", "field": "Pivot 1", "amount": 25, "unit": "mm"}},
                    {"type": "tool_use", "id": "c2", "name": "propose_command", "input": {"action": "plan", "kind": "cut", "field": "pivot 1", "date": (date.today() + timedelta(days=3)).isoformat()}},
                    {"type": "tool_use", "id": "c3", "name": "propose_command", "input": {"action": "log", "kind": "irrigation", "field": "Pivot 1", "date": (date.today() + timedelta(days=2)).isoformat()}},
                ],
            },
        )
    data = {r["tool_use_id"]: json.loads(r["content"]) for r in results}
    assert data["r1"]["ready"] and data["c1"]["needs_confirm"] and data["c2"]["request"]["path"] == "/operations"
    assert "plan" in data["c3"]["error"]  # a record cannot be in the future
    answer = {"headline": "تقرير الري جاهز، وتسجيل ري 25 مم وحشّة مجدولة بانتظار تأكيدك", "facts": [], "actions": [], "sources": [{"label": "AgroSyntra", "kind": "farm"}]}
    return httpx.Response(200, json={"stop_reason": "tool_use", "content": [{"type": "tool_use", "id": "answer-1", "name": "answer", "input": answer}]})


def test_agent_makes_reports_and_prepares_commands(client, make_account, owner, monkeypatch):
    from app.services import assistant, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot 1", "geometry": FIELD}).json()["id"]
    client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot 12", "geometry": FIELD})
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_act_script)})
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "اعطني تقرير الري لبيفوت 1 وسجل ري 25 مم اليوم وجدول حشة بعد 3 أيام"}).json()
    card = r["card"]
    (rep,) = card["files"]
    assert rep["field_id"] == fid and rep["title"] == "تقرير استهلاك الماء" and [f["format"] for f in rep["files"]] == ["pdf", "xlsx"]
    assert rep["files"][0]["url"] == f"/api/v1/fields/{fid}/records/water?format=pdf&lang=ar"
    log, plan = card["commands"]
    assert log["request"] == {"method": "POST", "path": f"/fields/{fid}/log", "body": {"kind": "irrigation", "date": date.today().isoformat(), "amount": 25.0, "unit": "mm", "notes": ""}}
    assert plan["request"]["body"]["kind"] == "harvest" and plan["request"]["body"]["status"] == "planned" and plan["summary"].startswith("جدولة حصاد")
    # nothing was saved by the Advisor: the user's confirm makes the same call
    ops = client.get(f"/api/v1/operations?field_id={fid}", headers=a.h).json()
    assert not (ops.get("items") if isinstance(ops, dict) else ops)
    m = log["request"]
    assert client.post(f"/api/v1{m['path']}", headers=a.h, json=m["body"]).status_code == 201
    p = plan["request"]
    assert client.post(f"/api/v1{p['path']}", headers=a.h, json=p["body"]).status_code == 201
    # the report link works for this user
    assert client.get(rep["files"][1]["url"], headers=a.h).content[:2] == b"PK"
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})


def test_built_in_advisor_answers_report_requests(client, make_account, monkeypatch):
    from app.services import weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot 2", "geometry": FIELD}).json()["id"]
    client.post("/api/v1/fields", headers=a.h, json={"name": "Olive A", "geometry": FIELD})
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "ابي تقرير الموجز الأسبوعي لبيفوت 2 pdf"}).json()
    assert r["source"] == "builtin"
    (rep,) = r["card"]["files"]
    assert rep["report"] == "brief" and rep["field_id"] == fid and [f["format"] for f in rep["files"]] == ["pdf"]
    assert "جاهز" in r["answer"]
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "farm report for this month", "lang": "en"}).json()
    assert r["card"]["files"][0]["report"] == "farm_month"
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "water report please"}).json()
    assert r["answer"].startswith("Which field?") and "Olive A" in r["answer"] and "card" not in r
    # an ordinary question is still answered by the advisor
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How is Pivot 2 doing?"}).json()
    assert "card" not in r or not r["card"].get("files")


def test_find_field_folds_arabic_and_numbers():
    from app.services.agent_commands import _norm

    assert _norm("بيفوت  2") == "بيفوت 2" and _norm("Pivot_2") == "pivot 2" and _norm("أإآا") == "اااا"


def test_built_in_advisor_prepares_records(client, make_account, monkeypatch):
    from app.services import weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot 2", "geometry": FIELD}).json()["id"]
    client.post("/api/v1/fields", headers=a.h, json={"name": "Olive A", "geometry": FIELD})
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "سجّل ري 25 مم لبيفوت 2"}).json()
    (c,) = r["card"]["commands"]
    assert c["request"]["path"] == f"/fields/{fid}/log" and c["request"]["body"]["amount"] == 25 and c["request"]["body"]["unit"] == "mm" and c["action"] == "log"
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "schedule a cut on Pivot 2 in 3 days"}).json()
    (c,) = r["card"]["commands"]
    assert c["action"] == "plan" and c["request"]["body"]["kind"] == "harvest" and c["date"] == (date.today() + timedelta(days=3)).isoformat()
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "record a spray today"}).json()
    assert r["answer"].startswith("Which field?") and "card" not in r
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "سجل 800 بالة حشة لبيفوت 2 امس"}).json()
    (c,) = r["card"]["commands"]
    assert c["request"]["body"] == {"kind": "cut", "date": (date.today() - timedelta(days=1)).isoformat(), "amount": 800.0, "unit": "bales", "notes": ""}
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "سجل الري لبيفوت 2 اليوم 3 ساعات"}).json()
    (c,) = r["card"]["commands"]
    assert c["kind"] == "irrigation" and c["request"]["body"]["unit"] == "h" and c["request"]["body"]["amount"] == 3

"""The Advisor agent: the model calls tools that read the organization's own data and the knowledge base; photos go
along only when sent; other organizations' fields are invisible; the built-in advisor answers general questions from
the knowledge base without a model."""
import json
from datetime import date, timedelta

import httpx

from tests.test_api import FIELD
from tests.test_whatsapp import _forecast

SENT: list = []


def _script(request: httpx.Request) -> httpx.Response:
    """A fake model: first asks for tools, then answers with what the tools returned."""
    body = json.loads(request.content)
    SENT.append(body)
    msgs = body["messages"]
    last = msgs[-1]["content"]
    results = [b for b in last if isinstance(b, dict) and b.get("type") == "tool_result"] if isinstance(last, list) else []
    if not results:
        return httpx.Response(200, json={"stop_reason": "tool_use", "content": [
            {"type": "text", "text": "Looking it up."},
            {"type": "tool_use", "id": "t1", "name": "index_history", "input": {"field": "pivot a", "index": "ndvi", "days": 60}},
            {"type": "tool_use", "id": "t2", "name": "knowledge_search", "input": {"query": "wheat sowing date", "crop": "wheat", "region": "sudan"}},
            {"type": "tool_use", "id": "t3", "name": "field_details", "input": {"field": "Secret field"}},
            {"type": "tool_use", "id": "t4", "name": "field_records", "input": {"field": "Pivot A", "kind": "notes"}},
        ]})
    data = {r["tool_use_id"]: json.loads(r["content"].split("…(truncated)")[0]) for r in results}
    ndvi = data["t1"]["latest"]["mean"]
    kb = data["t2"]["results"][0]["id"]
    return httpx.Response(200, json={"stop_reason": "end_turn", "content": [{"type": "text", "text": f"NDVI {ndvi} · {kb} · {data['t3'].get('error', 'seen')}"}]})


def test_agent_reads_real_data_with_tools(client, make_account, owner, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import assistant, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a, other = make_account(), make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD, "irrigation": "pivot"}).json()["id"]
    client.post("/api/v1/fields", headers=other.h, json={"name": "Secret field", "geometry": FIELD})
    with SessionLocal() as db:
        today = date.today()
        for i, v in enumerate((0.71, 0.64, 0.58)):
            db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id=f"S{i}", acquired_on=today - timedelta(days=30 - 12 * i),
                                    index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_script)})
    SENT.clear()
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "متى أزرع القمح؟ وكيف حال الحقل؟", "field_id": fid}).json()
    assert r["source"] == "ai"
    # the numbers come from the database, the calendar from the knowledge base, another org's field stays invisible
    assert r["answer"] == "NDVI 0.58 · crop-wheat · No field named 'Secret field'"
    assert r["tools"] == ["index_history", "knowledge_search", "field_details", "field_records"]
    assert len(SENT) == 2 and SENT[0]["system"].startswith("You are AgroSyntra Advisor")
    first = SENT[0]["messages"][-1]["content"]
    assert any("Pivot A" in b.get("text", "") for b in first)  # the open field is named in the context

    # a photo the user agreed to send goes to the model as an image
    SENT.clear()
    img = client.post("/api/v1/assistant/files", headers=a.h, files={"file": ("leaf.jpg", b"\xff\xd8\xff\xe0fakejpeg", "image/jpeg")}).json()
    assert img["kind"] == "image"
    client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "What is this?", "files": [img["id"]], "send_photos": True})
    assert any(b.get("type") == "image" for b in SENT[0]["messages"][-1]["content"])
    # without consent the photo stays on the server
    SENT.clear()
    client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "What is this?", "files": [img["id"]]})
    assert not any(b.get("type") == "image" for b in SENT[0]["messages"][-1]["content"])
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})


def test_builtin_answers_general_questions_from_the_knowledge_base(client, make_account, monkeypatch):
    from app.services import knowledge, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD})
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How to control red palm weevil?"}).json()
    assert r["source"] == "builtin" and "Red palm weevil" in r["answer"] and "Do:" in r["answer"] and len(r["answer"].splitlines()) <= 4
    ar = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "متى موعد زراعة القمح في السودان؟", "lang": "ar"}).json()["answer"]
    assert "القمح · السودان" in ar and "نوفمبر" in ar and "مرجع عام" not in ar and "Wheat" not in ar and len(ar.splitlines()) <= 4
    y = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "كم إنتاجية الطماطم في الإمارات", "lang": "ar"}).json()["answer"]
    assert "طن/هكتار" in y and "الخليج" in y
    pest = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "علاج سوسة النخيل", "lang": "ar"}).json()["answer"]
    assert "سوسة" in pest and "افعل" in pest and not any(c.isascii() and c.isalpha() for c in pest.replace("DDVP", ""))
    # Arabic words find English entries; every entry names a source
    assert knowledge.search("سوسة النخيل")[0]["id"] == "pest-red-palm-weevil"
    assert knowledge.search("ملوحة التربة")[0]["id"] == "practice-salinity"
    assert all(e["source"] and e["text"] for e in knowledge.entries())


def test_region_of():
    from app.services.advisor_agent import region_of
    assert region_of(24.4, 54.5) == "gulf"  # Abu Dhabi
    assert region_of(14.4, 33.5) == "sudan"  # Gezira
    assert region_of(30.8, 31.0) == "egypt"  # Delta
    assert region_of(33.9, -6.8) == "north_africa"  # Rabat

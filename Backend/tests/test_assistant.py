"""AgroSyntra Assistant: the built-in advisor answers from the farm's data; with a key, the model gets the same snapshot."""
import json
from datetime import date, timedelta

import httpx

from tests.test_api import FIELD
from tests.test_whatsapp import _forecast

CALLS: list = []


def _claude(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    CALLS.append({"key": request.headers.get("x-api-key"), "body": body})
    return httpx.Response(200, json={"content": [{"type": "text", "text": "Irrigate Pivot A tonight."}]})


def test_assistant_builtin_and_model(client, make_account, owner, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import assistant, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    # no fields yet: a helpful nudge, not an error
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "What needs my attention today?"}).json()
    assert r["source"] == "builtin" and "no fields" in r["answer"].lower()

    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD, "irrigation": "pivot"}).json()["id"]
    with SessionLocal() as db:
        today = date.today()
        for i, v in enumerate((0.71, 0.58)):  # a 0.13 drop in 14 days
            db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id=f"S{i}", acquired_on=today - timedelta(days=20 - 14 * i),
                                    index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()

    today_ans = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "What needs my attention today?"}).json()
    assert "Pivot A" in today_ans["answer"] and "0.13" in today_ans["answer"] and len(today_ans["suggestions"]) >= 3
    ar = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "هل الطقس مناسب للرش؟", "lang": "ar"}).json()
    assert "الرش" in ar["answer"]
    f = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How is this field?", "field_id": fid}).json()
    assert "NDVI 0.58" in f["answer"]
    other = make_account()
    assert client.post("/api/v1/assistant/chat", headers=other.h, json={"message": "hi", "field_id": fid}).status_code == 404

    # the platform owner connects a model: the key is sealed, never returned, and the answer comes from the model
    assert client.put("/api/v1/admin/assistant", headers=a.h, json={}).status_code == 403
    cfg = client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"}).json()
    assert cfg["configured"] and "secret" not in cfg and "secret_enc" not in cfg
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_claude)})
    CALLS.clear()
    m = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "Should I irrigate?", "history": [{"role": "assistant", "content": "Hello"}]}).json()
    assert m["source"] == "ai" and m["answer"] == "Irrigate Pivot A tonight."
    sent = CALLS[-1]
    assert sent["key"] == "sk-ant-test" and sent["body"]["messages"][0]["role"] == "user"  # history never starts with the assistant
    last = sent["body"]["messages"][-1]["content"]
    text = "".join(b.get("text", "") for b in last if b.get("type") == "text")
    assert "Should I irrigate?" in text and {t["name"] for t in sent["body"]["tools"]} >= {"index_history", "knowledge_search", "climate_normals"}
    assert client.get("/api/v1/assistant/status", headers=a.h).json()["ai"] is True

    # the model failing falls back to the built-in advisor
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(lambda req: httpx.Response(529, json={}))})
    fb = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "What needs my attention today?"}).json()
    assert fb["source"] == "builtin" and "Pivot A" in fb["answer"]
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})

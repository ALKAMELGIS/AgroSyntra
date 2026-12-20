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
        return httpx.Response(
            200,
            json={
                "stop_reason": "tool_use",
                "content": [
                    {"type": "text", "text": "Looking it up."},
                    {"type": "tool_use", "id": "t1", "name": "index_history", "input": {"field": "pivot a", "index": "ndvi", "days": 60}},
                    {"type": "tool_use", "id": "t2", "name": "knowledge_search", "input": {"query": "wheat sowing date", "crop": "wheat", "region": "sudan"}},
                    {"type": "tool_use", "id": "t3", "name": "field_details", "input": {"field": "Secret field"}},
                    {"type": "tool_use", "id": "t4", "name": "field_records", "input": {"field": "Pivot A", "kind": "notes"}},
                ],
            },
        )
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
            db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id=f"S{i}", acquired_on=today - timedelta(days=30 - 12 * i), index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_script)})
    SENT.clear()
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "متى أزرع القمح؟ وكيف حال الحقل؟", "field_id": fid}).json()
    assert r["source"] == "ai"
    # the numbers come from the database, the calendar from the knowledge base, another org's field stays invisible
    assert r["answer"] == "NDVI 0.58 · crop-wheat · No field or Location ID 'Secret field'"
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


CARD_SENT: list = []


def _card_script(request: httpx.Request) -> httpx.Response:
    """A fake model that reads the new data tools, then answers with a card: first with a made-up number (rejected),
    then with the tools' own numbers."""
    body = json.loads(request.content)
    CARD_SENT.append(body)
    last = body["messages"][-1]["content"]
    results = [b for b in last if isinstance(b, dict) and b.get("type") == "tool_result"] if isinstance(last, list) else []
    if not results:
        return httpx.Response(
            200,
            json={
                "stop_reason": "tool_use",
                "content": [
                    {"type": "tool_use", "id": name, "name": name, "input": inp}
                    for name, inp in (
                        ("compare_fields", {"metric": "ndvi"}),
                        ("zones", {"field": "Pivot A"}),
                        ("yield_classes", {"field": "Pivot A"}),
                        ("layers", {"field": "Pivot A"}),
                        ("sensors", {}),
                        ("machinery", {}),
                        ("trials", {}),
                    )
                ],
            },
        )
    answer = {
        "headline": "Pivot B is the weakest: NDVI 0.31 vs 0.74 on Pivot A",
        "facts": [{"label": "NDVI", "value": "0.31", "note": "6 days ago", "tone": "bad"}, {"label": "Loss", "value": "17.3", "unit": "t"}],
        "actions": [{"text": "Scout Pivot B this week", "field": "pivot b", "kind": "task", "op": "scouting"}, {"text": "Open the zones", "field": "Pivot A", "kind": "zones"}],
        "missing": ["No soil analysis for Pivot B"],
        "sources": [{"label": "Sentinel-2", "kind": "farm"}, {"label": "FAO", "kind": "general"}],
        "follow_ups": ["Why is Pivot B weak?"],
    }
    errs = [r for r in results if r.get("is_error")]
    if errs:  # the check named the made-up number: answer again without it
        assert "17.3" in errs[0]["content"]
        answer["facts"] = answer["facts"][:1]
    if not errs and not any(r["tool_use_id"].startswith("answer") for r in results):
        return httpx.Response(200, json={"stop_reason": "tool_use", "content": [{"type": "tool_use", "id": "answer-1", "name": "answer", "input": answer}]})
    return httpx.Response(200, json={"stop_reason": "tool_use", "content": [{"type": "tool_use", "id": "answer-2", "name": "answer", "input": answer}]})


def test_agent_answers_with_a_checked_card(client, make_account, owner, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import assistant, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    fa = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD}).json()["id"]
    fb = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot B", "geometry": FIELD}).json()["id"]
    with SessionLocal() as db:
        for fid, v in ((fa, 0.74), (fb, 0.31)):
            db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S1", acquired_on=date.today() - timedelta(days=6), index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_card_script)})
    CARD_SENT.clear()
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "Which field is weakest?"}).json()
    assert r["source"] == "ai"
    card = r["card"]
    # the made-up 17.3 t was sent back once and left out; the tools' numbers stay
    assert card["checked"] is True and [f["value"] for f in card["facts"]] == ["0.31"]
    assert card["headline"].startswith("Pivot B is the weakest")
    task, zones = card["actions"]
    assert task["field_id"] == fb and task["kind"] == "task" and task["op"] == "scouting" and task["date"] == date.today().isoformat()
    assert zones["field_id"] == fa and zones["kind"] == "zones"
    assert card["missing"] == ["No soil analysis for Pivot B"] and r["suggestions"] == ["Why is Pivot B weak?"]
    assert "0.31" in r["answer"] and "Missing:" in r["answer"]
    # what the answer was built on: the compare tool ranked B last, empty sources are marked
    used = {u["tool"]: u for u in r["used"]}
    assert set(used) == {"compare_fields", "zones", "yield_classes", "layers", "sensors", "machinery", "trials"}
    assert used["zones"]["empty"] and used["sensors"]["empty"] and not used["compare_fields"]["empty"]
    cmp = next(json.loads(b["content"]) for b in CARD_SENT[1]["messages"][-1]["content"] if b.get("tool_use_id") == "compare_fields")
    assert [x["field"] for x in cmp["ranked_high_to_low"]] == ["Pivot A", "Pivot B"]
    assert len(CARD_SENT) == 3 and "answer" in {t["name"] for t in CARD_SENT[0]["tools"]}

    # coverage: images yes, soil lab and yield no; another org's field is refused
    cov = {c["key"]: c for c in client.get(f"/api/v1/assistant/coverage?field_id={fb}", headers=a.h).json()}
    assert cov["images"]["have"] and cov["images"]["date"] == (date.today() - timedelta(days=6)).isoformat()
    assert not cov["soil_lab"]["have"] and not cov["yield"]["have"]
    assert client.get(f"/api/v1/assistant/coverage?field_id={fb}", headers=make_account().h).status_code == 404
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})


def test_number_check():
    from app.services.advisor_agent import _pool, check_card, numbers_in, supported

    pool = _pool(['{"ndvi":0.281,"m3":1138.6,"sw":0.32,"chg":-0.092}'])
    assert all(supported(t, pool) for t in ("0.28", "1,140", "32", "0.09", "-0.09", "2026", "3"))
    assert not supported("6.2", pool) and not supported("45.4", pool)
    assert numbers_in("NDVI ٠٫٢٨ و −0.09") == ["0.28", "-0.09"]
    assert check_card({"headline": "NDVI 0.28, EC 6.2 dS/m", "facts": [{"value": "45.4"}]}, pool) == ["6.2", "45.4"]


def _events(text: str) -> list[dict]:
    return [json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")]


def test_stream_shows_each_step_then_the_checked_answer(client, make_account, owner, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import assistant, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a = make_account()
    # without the AI the built-in advisor still answers through the stream
    ev = _events(client.post("/api/v1/assistant/chat/stream", headers=a.h, json={"message": "How are my fields?"}).text)
    assert [e["type"] for e in ev] == ["answer", "end"] and ev[0]["source"] == "builtin" and ev[0]["answer"]

    fa = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD}).json()["id"]
    fb = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot B", "geometry": FIELD}).json()["id"]
    with SessionLocal() as db:
        for fid, v in ((fa, 0.74), (fb, 0.31)):
            db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S1", acquired_on=date.today() - timedelta(days=6), index="ndvi", mean=v, valid_fraction=0.9))
        db.commit()
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_card_script)})
    r = client.post("/api/v1/assistant/chat/stream", headers=a.h, json={"message": "Which field is weakest?"})
    assert r.headers["content-type"].startswith("text/event-stream")
    ev = _events(r.text)
    kinds = [e["type"] for e in ev]
    assert kinds[0] == "think" and kinds[-2:] == ["answer", "end"]
    runs = [e for e in ev if e["type"] == "step" and e["state"] == "run"]
    done = {e["tool"]: e for e in ev if e["type"] == "step" and e["state"] == "done"}
    assert len(runs) == 7 and set(done) == {e["tool"] for e in runs}
    # each finished step says what it found: the comparison names the weakest field with its value
    assert done["compare_fields"]["finding"] == "lowest: Pivot B · NDVI 0.31"
    assert done["zones"]["empty"] and done["compare_fields"]["as_of"] == date.today().isoformat()
    # the number check ran twice: the made-up figure was sent back, the second card passed
    checks = [e for e in ev if e["type"] == "checked"]
    assert [(c["ok"], c["retry"]) for c in checks] == [(False, True), (True, False)]
    assert ev[-2]["card"]["checked"] is True and ev[-2]["source"] == "ai"
    # another organization's field is refused before anything streams
    assert client.post("/api/v1/assistant/chat/stream", headers=make_account().h, json={"message": "x", "field_id": fa}).status_code == 404
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})


GEM_SENT: list = []


def _gemini_script(request: httpx.Request) -> httpx.Response:
    """Gemini: reads the comparison (a call with a thought signature and no id), then answers with a card. Claude is the
    fallback; listing models checks the key."""
    url = str(request.url)
    if request.method == "GET" and "generativelanguage" in url:
        assert request.headers["x-goog-api-key"] == "gem-key"
        return httpx.Response(
            200,
            json={
                "models": [
                    {"name": "models/gemini-flash-latest", "supportedGenerationMethods": ["generateContent", "countTokens"]},
                    {"name": "models/gemini-pro-latest", "supportedGenerationMethods": ["generateContent"]},
                    {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"]},
                    {"name": "models/gemini-embedding-001", "supportedGenerationMethods": ["embedContent", "generateContent"]},
                ]
            },
        )
    if "anthropic.com" in url:
        return httpx.Response(200, json={"stop_reason": "end_turn", "content": [{"type": "text", "text": "Claude answered."}]})
    body = json.loads(request.content)
    GEM_SENT.append(body)
    if "fail" in url:
        return httpx.Response(500, json={"error": {"message": "boom"}})
    assert request.headers["x-goog-api-key"] == "gem-key" and ":generateContent" in url
    last = body["contents"][-1]
    if not any("functionResponse" in p for p in last["parts"]):
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {"content": {"role": "model", "parts": [{"text": "thinking", "thought": True}, {"functionCall": {"name": "compare_fields", "args": {"metric": "ndvi"}}, "thoughtSignature": "sig-1"}]}}
                ]
            },
        )
    return httpx.Response(
        200,
        json={
            "candidates": [
                {
                    "content": {
                        "role": "model",
                        "parts": [
                            {
                                "functionCall": {
                                    "name": "answer",
                                    "args": {"headline": "Pivot B is the weakest: NDVI 0.31", "facts": [{"label": "NDVI", "value": "0.31"}], "sources": [{"label": "Sentinel-2", "kind": "farm"}]},
                                },
                                "thoughtSignature": "sig-2",
                            }
                        ],
                    }
                }
            ]
        },
    )


def test_gemini_answers_with_the_same_tools_and_check(client, make_account, owner, monkeypatch):
    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import assistant, llm, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_gemini_script)})
    a = make_account()
    fb = client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot B", "geometry": FIELD}).json()["id"]
    with SessionLocal() as db:
        db.add(IndexObservation(org_id=a.org_id, field_id=fb, scene_id="S1", acquired_on=date.today() - timedelta(days=6), index="ndvi", mean=0.31, valid_fraction=0.9))
        db.commit()
    for p in ("anthropic", "gemini"):  # no keys left by other tests
        client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "", "remove_key": p})
    # the key check lists the models that generate text (embeddings left out); the key is not saved by the check
    t = client.post("/api/v1/admin/assistant/test", headers=owner.h, json={"provider": "gemini", "secret": "gem-key"}).json()
    assert t["ok"] and t["models"] == ["gemini-flash-latest", "gemini-pro-latest"]
    assert client.post("/api/v1/admin/assistant/test", headers=owner.h, json={"provider": "gemini"}).status_code == 400
    assert client.post("/api/v1/admin/assistant/test", headers=a.h, json={"provider": "gemini"}).status_code in (401, 403)

    cfg = client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "gemini", "secret": "gem-key"}).json()
    assert cfg["configured"] and cfg["chain"] == ["gemini"] and cfg["model"] == "gemini-flash-lite-latest"
    assert cfg["providers"]["gemini"]["has_secret"] and not cfg["providers"]["anthropic"]["has_secret"]
    assert "gem-key" not in json.dumps(cfg)

    GEM_SENT.clear()
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "Which field is weakest?"}).json()
    assert r["source"] == "ai" and r["provider"] == "gemini" and r["card"]["checked"] is True
    assert r["tools"] == ["compare_fields"]
    first, second = GEM_SENT
    # the tools went over in Gemini's schema: upper-case types, no keys it refuses
    # fast: no long reasoning, and the farm summary goes with the question (most answers need no look-up)
    assert first["generationConfig"]["thinkingConfig"] == {"thinkingBudget": 0}
    assert "<farm>" in first["contents"][-1]["parts"][-1]["text"] and "Pivot B" in first["contents"][-1]["parts"][-1]["text"]
    decl = {d["name"]: d for d in first["tools"][0]["functionDeclarations"]}
    assert decl["compare_fields"]["parameters"]["properties"]["metric"] == {"type": "STRING"}
    assert '"default":' not in json.dumps(first["tools"]) and decl["answer"]["parameters"]["type"] == "OBJECT"
    # Gemini's own turn went back untouched (thought signature kept), then the result, matched to the call by name
    model_turn = second["contents"][-2]
    assert model_turn["role"] == "model" and model_turn["parts"][1]["thoughtSignature"] == "sig-1"
    resp = second["contents"][-1]["parts"][0]["functionResponse"]
    assert resp["name"] == "compare_fields" and "id" not in resp and resp["response"]["metric"] == "ndvi"

    # with Claude's key saved too, a Gemini failure falls to Claude, then to the built-in advisor
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    cfg = client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "gemini", "model": "gemini-fail-test"}).json()
    assert cfg["chain"] == ["gemini", "anthropic"] and cfg["providers"]["anthropic"]["model"] == llm.DEFAULT_MODEL["anthropic"]
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How are my fields?"}).json()
    assert r["provider"] == "anthropic" and r["answer"] == "Claude answered."
    cfg = client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "gemini", "remove_key": "anthropic"}).json()
    assert cfg["chain"] == ["gemini"]
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How are my fields?"}).json()
    assert r["source"] == "builtin"
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})


def test_keys_in_env_take_over_and_the_app_cannot_change_them(client, make_account, owner, monkeypatch):
    from app.core.config import get_settings
    from app.services import assistant

    s = get_settings()
    monkeypatch.setattr(s, "gemini_api_key", "gem-key")
    monkeypatch.setattr(s, "anthropic_api_key", "sk-ant-test")
    monkeypatch.setattr(s, "ai_provider", "")
    monkeypatch.setattr(s, "gemini_model", "")
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(_gemini_script)})
    cfg = client.get("/api/v1/admin/assistant", headers=owner.h).json()
    # Gemini first by default, Claude behind it; no key ever leaves the server
    assert cfg["source"] == "env" and cfg["chain"] == ["gemini", "anthropic"] and cfg["model"] == "gemini-flash-lite-latest"
    assert "gem-key" not in json.dumps(cfg) and "sk-ant" not in json.dumps(cfg)
    monkeypatch.setattr(s, "ai_provider", "anthropic")
    assert client.get("/api/v1/admin/assistant", headers=owner.h).json()["chain"] == ["anthropic", "gemini"]
    # the app cannot set or change them
    r = client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "gemini", "secret": "other"})
    assert r.status_code == 400 and ".env" in r.text
    # the saved key check uses the server's key
    assert client.post("/api/v1/admin/assistant/test", headers=owner.h, json={"provider": "gemini"}).json()["models"][0] == "gemini-flash-latest"
    monkeypatch.setattr(s, "ai_provider", "gemini")
    a = make_account()
    client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot B", "geometry": FIELD})
    monkeypatch.setattr(s, "gemini_model", "gemini-fail-test")  # Gemini down: Claude answers
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How are my fields?"}).json()
    assert r["provider"] == "anthropic" and r["answer"] == "Claude answered."


def test_slow_ai_gives_way_to_the_built_in_advisor(client, make_account, owner, monkeypatch):
    """Past the time budget the farmer gets the built-in answer instead of waiting."""
    import time as _t

    from app.core.config import get_settings
    from app.services import assistant

    def slow(request: httpx.Request) -> httpx.Response:
        _t.sleep(1.5)
        raise httpx.ReadTimeout("slow", request=request)

    s = get_settings()
    monkeypatch.setattr(s, "gemini_api_key", "gem-key")
    monkeypatch.setattr(s, "anthropic_api_key", "")
    monkeypatch.setattr(s, "ai_time_budget", 3.0)
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(slow)})
    a = make_account()
    client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot B", "geometry": FIELD})
    t0 = _t.monotonic()
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How are my fields?"}).json()
    assert r["source"] == "builtin" and r["answer"] and _t.monotonic() - t0 < 6


def test_stream_shows_the_built_in_draft_when_the_ai_is_slow(client, make_account, monkeypatch):
    import time as _t

    from app.api.v1 import assistant as api
    from app.core.config import get_settings
    from app.services import assistant

    def slow(request: httpx.Request) -> httpx.Response:
        _t.sleep(1.2)
        raise httpx.ReadTimeout("slow", request=request)

    s = get_settings()
    monkeypatch.setattr(s, "gemini_api_key", "gem-key")
    monkeypatch.setattr(s, "anthropic_api_key", "")
    monkeypatch.setattr(api, "DRAFT_AFTER", 0.3)
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx.MockTransport(slow)})
    a = make_account()
    client.post("/api/v1/fields", headers=a.h, json={"name": "Pivot B", "geometry": FIELD})
    ev = _events(client.post("/api/v1/assistant/chat/stream", headers=a.h, json={"message": "How are my fields?"}).text)
    kinds = [e["type"] for e in ev]
    assert "draft" in kinds and kinds.index("draft") < kinds.index("answer") and ev[kinds.index("draft")]["answer"]


def test_answer_depth_sets_steps_and_time(client, make_account, owner, monkeypatch):
    """Quick / Balanced / Deep: how many model calls the Advisor may make and how long it may think."""
    from app.services import advisor_agent

    a = make_account()
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    seen = []

    def fake_ask(db, org_id, **kw):
        seen.append((kw["max_steps"], kw["deadline"]))
        return {"answer": "ok", "tools": [], "sources": []}

    monkeypatch.setattr(advisor_agent, "ask", fake_ask)
    for d in ("quick", "balanced", "deep"):
        assert client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "How is the farm?", "depth": d}).status_code == 200
    assert [s for s, _ in seen] == [3, 8, 12]
    assert client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "x", "depth": "forever"}).status_code == 422
    client.put("/api/v1/admin/assistant", headers=owner.h, json={"provider": ""})


def test_salinity_tool_reads_si_severity_and_ndsi(client, make_account):
    """Stored SI-severity / NDSI readings of the latest clear image are read back with their class and shares; nothing
    is computed (or charged) when they are there."""
    import uuid as _uuid

    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import advisor_agent

    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "Saline block", "geometry": FIELD}).json()["id"]
    day = date.today() - timedelta(days=4)
    with SessionLocal() as db:
        db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S9", acquired_on=day, index="ndvi", mean=0.2, valid_fraction=0.95))
        db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S9", acquired_on=day, index="salsev", mean=0.17, valid_fraction=0.95,
                                class_shares=[0.1, 0.2, 0.4, 0.2, 0.1]))
        db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S9", acquired_on=day, index="ndsal", mean=-0.05, valid_fraction=0.95))
        db.commit()
        r = advisor_agent._t_salinity({"db": db, "org_id": _uuid.UUID(str(a.org_id)), "focus_id": None}, {"field": "Saline block"})
    assert r["si"] == 0.17 and r["severity"]["en"] == "Moderately saline" and r["ndsal"] == -0.05
    assert r["share_of_field"] == {"Non-saline": 10, "Slightly saline": 20, "Moderately saline": 40, "Highly saline": 20, "Extremely saline": 10}
    assert "salsev_error" not in r and "ndsal_error" not in r


def test_builtin_advisor_answers_a_salinity_question(client, make_account):
    import uuid as _uuid

    from app.db.session import SessionLocal
    from app.models import IndexObservation
    from app.services import assistant

    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "AOI 1", "geometry": FIELD}).json()["id"]
    day = date.today() - timedelta(days=2)
    with SessionLocal() as db:
        db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S1", acquired_on=day, index="salsev", mean=0.22, valid_fraction=0.9, class_shares=[0.3, 0.2, 0.2, 0.2, 0.1]))
        db.add(IndexObservation(org_id=a.org_id, field_id=fid, scene_id="S1", acquired_on=day, index="ndsal", mean=0.02, valid_fraction=0.9))
        db.commit()
        out = assistant.builtin_answer(db, _uuid.UUID(str(a.org_id)), "هل التربة في AOI 1 مالحة؟", lang="ar")
    assert "ملوحة عالية" in out["answer"] and "70%" in out["answer"] and "0.22" in out["answer"]
    c = out["card"]
    assert "SI = **0.22**" in c["body"] and "## " not in c["body"] and c["map_layer"]["index"] == "salsev" and c["actions"][0]["kind"] == "layer" and "rec_id" not in c["actions"][0]
    assert c["actions"][1]["classes"] == ["Slightly saline", "Moderately saline", "Highly saline", "Extremely saline"] and c["actions"][-1]["kind"] == "sampling"

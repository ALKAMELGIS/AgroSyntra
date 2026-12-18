"""The Advisor is rate-limited per person per minute and per farm per day (caps the AI provider's bill)."""

from app.core.config import get_settings


def test_advisor_questions_are_rate_limited(make_account, monkeypatch):
    a = make_account()
    monkeypatch.setattr(get_settings(), "assistant_rate_limit_per_minute", 2)
    ask = lambda: a.client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "hello", "lang": "en"})
    assert ask().status_code == 200
    assert ask().status_code == 200
    r = ask()
    assert r.status_code == 429 and "rate_limited" in r.text
    # the streamed answer shares the same allowance
    assert a.client.post("/api/v1/assistant/chat/stream", headers=a.h, json={"message": "hello"}).status_code == 429


def test_advisor_daily_cap_per_farm(make_account, monkeypatch):
    a = make_account()
    monkeypatch.setattr(get_settings(), "assistant_daily_limit_per_org", 1)
    assert a.client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "hello"}).status_code == 200
    r = a.client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "hello"})
    assert r.status_code == 429 and "today" in r.text
    b = make_account()  # another farm is not affected
    assert b.client.post("/api/v1/assistant/chat", headers=b.h, json={"message": "hello"}).status_code == 200

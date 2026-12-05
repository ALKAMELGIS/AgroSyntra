def test_a_long_chat_is_answered_not_refused(client, make_account):
    """A chat longer than the history the advisor reads (or with a long answer in it) used to fail with
    "Invalid request" (422); now the latest turns are kept and long ones cut."""
    a = make_account()
    history = [{"role": "assistant" if i % 2 else "user", "content": "x" * (9000 if i == 3 else 20)} for i in range(26)]
    r = client.post("/api/v1/assistant/chat", headers=a.h, json={"message": "What needs my attention today?", "history": history, "lang": "en"})
    assert r.status_code == 200, r.text
    assert r.json()["answer"]

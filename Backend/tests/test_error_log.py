"""An unexpected error answers with a reference and lands, with its traceback, in storage/logs/api-errors.log."""
import os


def test_unexpected_error_is_logged_with_a_reference(client, make_account, monkeypatch):
    from app.api.v1 import assistant as assistant_api
    from app.core.config import get_settings

    a = make_account()

    def boom(*a_, **k):
        raise RuntimeError("kaboom-for-the-log")

    monkeypatch.setattr(assistant_api.assistant, "configured", boom)
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app, raise_server_exceptions=False)
    r = c.get("/api/v1/assistant/status", headers=a.h)
    assert r.status_code == 500
    ref = r.json()["detail"]["ref"]
    assert ref in r.json()["detail"]["message"]
    log = open(os.path.join(get_settings().storage_dir, "logs", "api-errors.log"), encoding="utf-8").read()
    assert f"ref={ref}" in log and "kaboom-for-the-log" in log

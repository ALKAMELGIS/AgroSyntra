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


def test_full_disk_gets_a_clear_message(client, make_account, monkeypatch):
    import errno

    from app.api.v1 import fields as fields_api

    a = make_account()

    def full(*_a, **_k):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(fields_api, "field_out", full)
    from fastapi.testclient import TestClient

    from app.main import app
    from tests.conftest import FIELD

    r = TestClient(app, raise_server_exceptions=False).post("/api/v1/fields", headers=a.h, json={"name": "x", "geometry": FIELD})
    assert r.status_code == 507 and r.json()["detail"]["code"] == "disk_full"

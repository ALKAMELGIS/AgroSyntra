"""The API notices its own code changing (single-machine installs) — the handover itself is checked by hand."""

import sys

from app.services import self_restart


def test_code_stamp_and_arguments(monkeypatch):
    assert self_restart.code_stamp() > 0
    monkeypatch.setattr(sys, "argv", ["uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8123"])
    assert self_restart._uvicorn_args() == ["app.main:app", "--host", "127.0.0.1", "--port", "8123"]
    monkeypatch.setattr(sys, "argv", ["pytest"])
    assert self_restart._uvicorn_args()[0] == "app.main:app"


def test_off_with_reload_or_when_disabled(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["uvicorn", "app.main:app", "--reload"])
    assert self_restart.watch() is None
    monkeypatch.setattr(sys, "argv", ["uvicorn", "app.main:app"])
    monkeypatch.setenv("AGS_AUTO_RESTART", "0")
    assert self_restart.watch() is None

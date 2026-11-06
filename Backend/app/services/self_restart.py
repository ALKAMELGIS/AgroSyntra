"""Single-machine installs: the API restarts itself when its code is updated.

The launcher starts uvicorn without auto-reload (on Windows a reload can hang the server). An update that lands while
the API runs (git pull, an unpacked release) would otherwise keep serving the old code until someone restarts it by
hand. A watcher notices the change, hands over to a small helper that waits for the port to free up, installs any new
packages and starts uvicorn again with the same arguments; then this process exits.
"""
from __future__ import annotations

import logging
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

log = logging.getLogger("agrosyntra.restart")
BACKEND = Path(__file__).resolve().parents[2]
APP = BACKEND / "app"


def code_stamp() -> float:
    newest = 0.0
    for p in APP.rglob("*.py"):
        try:
            newest = max(newest, p.stat().st_mtime)
        except OSError:
            continue
    return newest


def _uvicorn_args() -> list[str]:
    """The arguments this server was started with (app, host, port), so the new one listens in the same place."""
    argv = sys.argv[1:]
    if not argv or "app.main:app" not in argv:
        return ["app.main:app", "--host", "127.0.0.1", "--port", "8000"]
    return argv


def restart_now() -> None:
    args = _uvicorn_args()
    logs = BACKEND.parent / ".local" / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    out = open(logs / "api.log", "a", encoding="utf-8")  # noqa: SIM115 - handed to the child
    flags = 0
    if os.name == "nt":
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW  # type: ignore[attr-defined]
    subprocess.Popen([sys.executable, str(BACKEND / "restart_api.py"), *args], cwd=BACKEND, stdout=out, stderr=out,
                     stdin=subprocess.DEVNULL, creationflags=flags, close_fds=True, start_new_session=os.name != "nt")
    log.warning("code updated: restarting the API")
    time.sleep(0.5)
    os._exit(0)


def watch(interval: float = 5.0) -> threading.Thread | None:
    if "--reload" in sys.argv or os.environ.get("AGS_AUTO_RESTART", "1") == "0":
        return None
    start = code_stamp()

    def loop() -> None:
        while True:
            time.sleep(interval)
            s = code_stamp()
            if s <= start:
                continue
            time.sleep(4)  # let the whole update land
            if code_stamp() == code_stamp():
                restart_now()

    t = threading.Thread(target=loop, name="self-restart", daemon=True)
    t.start()
    return t

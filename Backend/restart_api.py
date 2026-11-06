"""Helper for app.services.self_restart: wait for the old API to free its port, install new packages, start uvicorn."""
import os
import socket
import subprocess
import sys
import time

args = sys.argv[1:] or ["app.main:app", "--host", "127.0.0.1", "--port", "8000"]
host = args[args.index("--host") + 1] if "--host" in args else "127.0.0.1"
port = int(args[args.index("--port") + 1]) if "--port" in args else 8000
for _ in range(60):
    with socket.socket() as s:
        s.settimeout(0.5)
        if s.connect_ex((host, port)) != 0:
            break
    time.sleep(0.5)
here = os.path.dirname(os.path.abspath(__file__))
subprocess.call([sys.executable, os.path.join(here, "ensure_deps.py")], cwd=here)
sys.exit(subprocess.call([sys.executable, "-m", "uvicorn", *args], cwd=here))

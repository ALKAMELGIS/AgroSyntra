"""Install any package from requirements.txt that this Python environment is missing.

Run before starting the API (the launcher and the web app's dev server do): an update that adds a library then just works,
instead of the API failing to import it. Fast when nothing is missing (no network, no pip).

    python ensure_deps.py          # exit 0 = all present (installed if needed), 1 = install failed
"""
from __future__ import annotations

import re
import subprocess
import sys
from importlib import metadata
from pathlib import Path

HERE = Path(__file__).resolve().parent


def missing(req_file: Path) -> list[str]:
    out = []
    for raw in req_file.read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line or line.startswith("-"):
            continue
        name = re.split(r"[\[=<>~!; ]", line, maxsplit=1)[0]
        try:
            metadata.version(name)
        except metadata.PackageNotFoundError:
            out.append(line)
    return out


def main() -> int:
    req = HERE / "requirements.txt"
    need = missing(req)
    if not need:
        print("Python packages: OK")
        return 0
    print("Installing missing Python packages: " + ", ".join(n.split("==")[0] for n in need), flush=True)
    # only what is missing: packages already installed are left exactly as they are
    r = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *need])
    if r.returncode != 0:  # a pinned version may have no build for this Python: take the newest that installs
        bare = [re.split(r"[=<>~!; ]", n, maxsplit=1)[0] for n in missing(req)]
        r = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *bare])
    if missing(req):
        print("Some Python packages could not be installed; see the messages above.", flush=True)
        return 1
    print("Python packages: installed", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

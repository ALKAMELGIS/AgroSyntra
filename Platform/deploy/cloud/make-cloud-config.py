#!/usr/bin/env python3
"""Writes the cloud-config for a new AgroSyntra cloud server, from this computer's settings.

    python Platform/deploy/cloud/make-cloud-config.py

Creates (both private, never committed: .local is ignored by git)
  .local/cloud/deploy-key, deploy-key.pub   a read-only GitHub deploy key for the private repository
  .local/cloud/cloud-config.yaml            paste into the provider's "Cloud config" / "User data" box
and prints only the public key, for GitHub -> repository Settings -> Deploy keys.

The server gets this computer's service keys (weather, Sentinel Hub, Mapbox, Stripe, the Advisor's AI) but makes its own JWT secret and
database password on first boot (Platform/deploy/cloud/setup.sh). Nothing secret is printed.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

REPO = "git@github.com:ALKAMELGIS/AgroSyntra.git"
# service keys the server needs; secrets of this computer's own install (JWT, database) are made fresh on the server
CARRY = ("OPENWEATHER_API_KEY", "WEATHER_PROVIDER", "STAC_URL", "STAC_COLLECTION", "OPEN_METEO_URL", "OPEN_METEO_ARCHIVE_URL",
         "SENTINEL_HUB_CLIENT_ID", "SENTINEL_HUB_CLIENT_SECRET", "SENTINEL_HUB_INSTANCE_ID", "VITE_MAPBOX_ACCESS_TOKEN",
         "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "AI_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL")

root = Path(__file__).resolve().parents[3]
out = root / ".local" / "cloud"
out.mkdir(parents=True, exist_ok=True)


def read_env(*files: Path) -> dict[str, str]:
    vals: dict[str, str] = {}
    for f in files:
        if not f.exists():
            continue
        for line in f.read_text(encoding="utf-8-sig").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                if v.strip() and k.strip() not in vals:
                    vals[k.strip()] = v.strip()
    return vals


key = out / "deploy-key"
if not key.exists():
    subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "agrosyntra-cloud-server", "-f", str(key)], check=True)
private = key.read_text().strip()
public = (out / "deploy-key.pub").read_text().strip()

env = read_env(root / ".env", root / "Backend" / ".env")
secrets = "\n".join(f"{k}={env[k]}" for k in CARRY if k in env)


def block(text: str, pad: str = "      ") -> str:
    return "\n".join(pad + line for line in text.splitlines())


config = f"""#cloud-config
# AgroSyntra cloud server. PRIVATE: holds a deploy key and service keys. Do not share or commit.
package_update: true
packages: [git, curl, ca-certificates]
write_files:
  - path: /root/.ssh/agrosyntra_deploy
    permissions: "0600"
    content: |
{block(private)}
  - path: /root/.ssh/config
    permissions: "0600"
    content: |
      Host github.com
        IdentityFile /root/.ssh/agrosyntra_deploy
        IdentitiesOnly yes
        StrictHostKeyChecking accept-new
  - path: /opt/agrosyntra-secrets.env
    permissions: "0600"
    content: |
{block(secrets) if secrets else '      # no service keys'}
runcmd:
  - curl -fsSL https://get.docker.com | sh
  - git clone {REPO} /opt/agrosyntra
  - bash /opt/agrosyntra/Platform/deploy/cloud/setup.sh
"""
(out / "cloud-config.yaml").write_text(config, encoding="utf-8")
(out / "cloud-config.yaml").chmod(0o600)
print("Carried service keys:", ", ".join(k for k in CARRY if k in env) or "none")
print("Deploy key (GitHub > AgroSyntra > Settings > Deploy keys > Add, read-only):")
print(public)
print(f"Cloud config written to {out / 'cloud-config.yaml'}", file=sys.stderr)

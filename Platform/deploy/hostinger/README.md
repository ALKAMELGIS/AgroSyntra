# AgroSyntra on Hostinger

## Web hosting (the website and the web app, no server)
The landing page and the web app are static files (Next.js static export), so Hostinger's web hosting serves them as
they are: `bash Platform/deploy/hostinger/build-static.sh` builds `.local/hostinger/public_html` (landing at `/`, the
app at `/app/`, `plans.json`, `.htaccess` from `htaccess`) and `agrosyntra-hostinger.zip`. hPanel → Files → File
Manager → `public_html`: upload the zip, Extract here (replace), delete the zip. Build it in a clean clone: a repo-root
`.env` would put keys into public files, so the script stops. Without an API server the app offers the recorded demo;
with one, `API_URL=https://api.example bash …` points it there.

## VPS (the API and PostgreSQL + PostGIS, no Docker)

Uses the same scripts as `Platform/deploy/cloud`; this folder only adds what an existing Hostinger VPS needs.

## Before you start
1. **VPS:** Ubuntu 24.04, KVM 2 or larger (2 vCPU, 8 GB). hPanel → VPS → OS → Ubuntu 24.04 (plain, no panel).
2. **Domain:** hPanel → Domains → DNS: an `A` record for `@` and for `www` pointing to the VPS IP. Wait until
   `ping farm.example` answers with that IP.
3. **Service keys** (optional now, can be added later): on the VPS, as root, create `/opt/agrosyntra-secrets.env`
   with `chmod 600`, one `KEY=value` per line. Names the server reads:
   `OPENWEATHER_API_KEY`, `SENTINEL_HUB_CLIENT_ID`, `SENTINEL_HUB_CLIENT_SECRET`, `SENTINEL_HUB_INSTANCE_ID`,
   `VITE_MAPBOX_ACCESS_TOKEN`, `AI_PROVIDER`, `GEMINI_API_KEY` or `ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY`,
   `STRIPE_WEBHOOK_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (sign-in
   with Google / GitHub; redirect URLs in `.env.example`). Never put them in GitHub.

## Install (one command, as root over SSH)
```
curl -fsSL https://raw.githubusercontent.com/ALKAMELGIS/AgroSyntra/main/Platform/deploy/hostinger/install.sh \
  | DOMAIN=farm.example SITE_ALIASES=www.farm.example bash
```
About 10 minutes: PostgreSQL 16 + PostGIS, Python, Node 22, Caddy with a Let's Encrypt certificate, the firewall
(SSH, 80, 443 only), daily backups, and the 2-minute update that follows GitHub `main`.

The first platform admin (asks for a password, at least 12 characters; it is never shown or stored in a file):
```
cd /opt/agrosyntra/Backend && set -a && . ../.env && set +a && \
  sudo -E -u agrosyntra /opt/agrosyntra-venv/bin/python -m app.cli create-owner you@farm.example
```

## Day to day
| Task | Command |
|---|---|
| Change or add the domain | `bash /opt/agrosyntra/Platform/deploy/hostinger/set-domain.sh farm.example www.farm.example` |
| Add a service key later | edit `/opt/agrosyntra/.env`, then `systemctl restart agrosyntra-api` (Mapbox: `FORCE=1 bash Platform/deploy/cloud/update.sh` to rebuild) |
| Is it up? | `curl -s 127.0.0.1:8000/health` (on the server) · `systemctl status agrosyntra-api caddy` |
| Logs | `journalctl -u agrosyntra-api -n 200` · `/var/log/agrosyntra-update.log` |
| Go back to an earlier version | `bash /opt/agrosyntra/Platform/deploy/hostinger/rollback.sh <tag or commit>` |
| Follow `main` again | `bash /opt/agrosyntra/Platform/deploy/hostinger/rollback.sh --resume` |
| Backups | `/var/backups/agrosyntra` (02:00 UTC daily) · copy them off the server; restore: `Platform/deploy/backup/restore.sh` |

Hostinger also offers its own firewall in hPanel; if you use it, open 22, 80 and 443 there too.

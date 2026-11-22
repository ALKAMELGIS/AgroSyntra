# AgroSyntra on a cloud server (no Docker)

The phone app (Mobile/android/) and any browser use this server; no computer has to stay on.

0. On the computer that runs AgroSyntra: `python Platform/deploy/cloud/make-cloud-config.py` writes `.local/cloud/cloud-config.yaml`
   (private: deploy key + service keys) and prints the deploy key's public half.
1. GitHub → repository Settings → Deploy keys → Add deploy key: that public key, read-only (works with a private repository).
2. Any provider with cloud-init (Hetzner, Hostinger VPS…): Ubuntu 24.04, 2 vCPU / 4 GB, paste the generated
   cloud-config into "Cloud config". Nothing else to do.
3. First boot (~10 min, `setup.sh` → `install.sh`): PostgreSQL 16 + PostGIS, Python, Node 22 and Caddy from Ubuntu's
   packages, a fresh `.env` (JWT and database passwords), HTTPS for `<ip>.sslip.io` (Let's Encrypt), build and start.
   The address is announced on the phone app's channel.
4. Every 2 minutes `update.sh` follows `main`: a push rebuilds and restarts by itself (`deploy.sh`).
   Log: `/var/log/agrosyntra-update.log`.

| What | Where |
|---|---|
| API (uvicorn, 127.0.0.1:8000) | `systemctl status agrosyntra-api` · `journalctl -u agrosyntra-api` |
| Database | PostgreSQL service, database and role `agrosyntra`, 127.0.0.1 only |
| Web app / landing page | `/var/www/agrosyntra/app`, `/var/www/agrosyntra/site`, served by Caddy (`Caddyfile`) |
| Stored files | `/var/lib/agrosyntra/storage` |
| Renewals | `agrosyntra-renewals.timer`, every hour |
| Backups | `agrosyntra-backup.timer`, 02:00 UTC, into `/var/backups/agrosyntra` · restore: `Platform/deploy/backup/restore.sh` |

A server that ran the old Docker stack moves over by itself on its next update (`migrate-from-docker.sh`): the
database and files are copied into the local PostgreSQL and storage folder, the new API is started and checked, then
the containers stop and Docker is turned off. If the new web server does not answer, the containers start again.
Docker's volumes are kept until you delete them.

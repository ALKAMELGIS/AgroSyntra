# AgroSyntra on a cloud server

The phone app (Mobile/android/) and any browser use this server; no computer has to stay on.

0. On the computer that runs AgroSyntra: `python Platform/deploy/cloud/make-cloud-config.py` writes `.local/cloud/cloud-config.yaml`
   (private: deploy key + service keys) and prints the deploy key's public half.
1. GitHub → repository Settings → Deploy keys → Add deploy key: that public key, read-only (works with a private repository).
2. Hetzner Cloud (or any provider with cloud-init): Ubuntu 24.04, 2 vCPU / 4 GB (CX22), paste the generated
   cloud-config (deploy key + service keys) into "Cloud config". Nothing else to do.
3. First boot (~10 min): Docker, clone, `.env` (fresh JWT and database passwords), HTTPS for `<ip>.sslip.io`
   (Caddy, Let's Encrypt), build and start. The address is announced on the phone app's channel.
3b. The address opens the landing page at `/` (Caddyfile), the app on the same address behind it.
4. Every 2 minutes `update.sh` follows `main`: a push redeploys by itself. Log: `/var/log/agrosyntra-update.log`.

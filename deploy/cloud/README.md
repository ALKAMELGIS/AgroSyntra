# AgroSyntra on a cloud server

The phone app (AndroidApp/) and any browser use this server; no computer has to stay on.

1. GitHub → repository Settings → Deploy keys → Add deploy key: the server's public key, read-only.
2. Hetzner Cloud (or any provider with cloud-init): Ubuntu 24.04, 2 vCPU / 4 GB (CX22), paste the generated
   cloud-config (deploy key + service keys) into "Cloud config". Nothing else to do.
3. First boot (~10 min): Docker, clone, `.env` (fresh JWT and database passwords), HTTPS for `<ip>.sslip.io`
   (Caddy, Let's Encrypt), build and start. The address is announced on the phone app's channel.
4. Every 2 minutes `update.sh` follows `main`: a push redeploys by itself. Log: `/var/log/agrosyntra-update.log`.

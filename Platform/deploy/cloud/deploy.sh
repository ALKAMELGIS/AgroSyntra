#!/usr/bin/env bash
# Builds and (re)starts AgroSyntra from the checked-out code, without Docker. Run as root by update.sh.
# A server that still runs the old Docker stack is moved over once (migrate-from-docker.sh) on its first run.
set -euo pipefail
cd /opt/agrosyntra
env_get() { grep -m1 "^$1=" .env | cut -d= -f2- || true; }
VENV=/opt/agrosyntra-venv
MARK=/var/lib/agrosyntra/native

bash Platform/deploy/cloud/install.sh

# the API's Python packages, again only when requirements.txt changed
[ -x "$VENV/bin/python" ] || python3 -m venv "$VENV"
req=$(sha256sum Backend/requirements.txt | cut -c1-16)
if [ "$(cat "$VENV/.req" 2>/dev/null)" != "$req" ]; then
  "$VENV/bin/pip" install -q -U pip && "$VENV/bin/pip" install -q -r Backend/requirements.txt && echo "$req" > "$VENV/.req"
fi

# the web app and the landing page (built for /site/ on the same address), installed only when package-lock changed
npm_ci() { local h; h=$(sha256sum package-lock.json | cut -c1-16); [ "$(cat node_modules/.lock 2>/dev/null)" = "$h" ] || { npm ci --no-audit --no-fund --loglevel=error && echo "$h" > node_modules/.lock; }; }
(cd Frontend && npm_ci && NODE_OPTIONS=--max-old-space-size=3072 VITE_API_URL="" VITE_SITE_URL="" VITE_BASEMAP_URL="$(env_get VITE_BASEMAP_URL)" \
  VITE_BASEMAP_ATTRIBUTION="$(env_get VITE_BASEMAP_ATTRIBUTION)" VITE_DEFAULT_BASEMAP="$(env_get VITE_DEFAULT_BASEMAP)" \
  VITE_MAPBOX_ACCESS_TOKEN="$(env_get VITE_MAPBOX_ACCESS_TOKEN)" npm run build --silent)
(cd Frontend/site && npm_ci && VITE_API_URL="" VITE_APP_URL="/" npx tsc -b && VITE_API_URL="" VITE_APP_URL="/" node ../scripts/build.mjs --cwd . --base /site/)

# the data of an old Docker server, once, before the new API starts
if [ ! -f "$MARK" ] && command -v docker >/dev/null && docker ps -a --format '{{.Names}}' | grep -qx 'agrosyntra-db-1'; then
  bash Platform/deploy/cloud/migrate-from-docker.sh copy
fi

rsync -a --delete Frontend/dist/ /var/www/agrosyntra/app/
rsync -a --delete Frontend/site/dist/ /var/www/agrosyntra/site/
systemctl start agrosyntra-migrate.service          # alembic upgrade head (waits until it is done)
systemctl restart agrosyntra-api.service
for _ in $(seq 60); do curl -fs http://127.0.0.1:8000/health >/dev/null && break; sleep 2; done
curl -fs http://127.0.0.1:8000/health >/dev/null || { echo "the API did not start: journalctl -u agrosyntra-api"; exit 1; }
systemctl start agrosyntra-renewals.timer agrosyntra-backup.timer

if [ ! -f "$MARK" ] && command -v docker >/dev/null && docker ps --format '{{.Names}}' | grep -q '^agrosyntra-'; then
  bash Platform/deploy/cloud/migrate-from-docker.sh switch   # stops the containers, Caddy takes ports 80/443
else
  systemctl enable --now caddy >/dev/null 2>&1; systemctl reload-or-restart caddy
fi
touch "$MARK"
systemctl enable --now agrosyntra-update.timer >/dev/null 2>&1

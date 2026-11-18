#!/usr/bin/env bash
# Every 2 minutes (systemd timer): new commits on GitHub main -> rebuild and restart; announce the address to the phone app.
set -uo pipefail
cd /opt/agrosyntra
LOG=/var/log/agrosyntra-update.log
exec >>"$LOG" 2>&1
DOMAIN=$(grep -m1 '^DOMAIN=' .env | cut -d= -f2-)
COMPOSE="docker compose -f docker-compose.yml -f Platform/deploy/cloud/compose.yml"

git fetch -q origin main || { echo "$(date -Is) GitHub not reachable"; exit 0; }
if [ "${FORCE:-}" = "1" ] || [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  git reset -q --hard origin/main
  echo "$(date -Is) deploying $(git log -1 --format='%h %s')"
  if $COMPOSE up -d --build --remove-orphans; then echo "$(date -Is) deployed"; docker image prune -f >/dev/null; else echo "$(date -Is) deploy FAILED"; fi
fi

# the phone app finds the server on its channel (ntfy keeps a message 12 h): say it every 2 hours
STAMP=/var/lib/agrosyntra-announced
CHANNEL=$(tr -d '\r\n' < Mobile/android/channel.txt)
if [ -z "$(find "$STAMP" -mmin -120 2>/dev/null)" ]; then
  curl -fsS -H "Title: server" -d "https://$DOMAIN" "https://ntfy.sh/$CHANNEL" >/dev/null && touch "$STAMP"
fi

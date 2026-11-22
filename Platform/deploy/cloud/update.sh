#!/usr/bin/env bash
# Every 2 minutes (agrosyntra-update.timer): new commits on GitHub main -> build and restart (deploy.sh);
# announce the address to the phone app. Log: /var/log/agrosyntra-update.log
# All in one function, read before it runs: `git reset` below rewrites this file while it runs.
main() {
  set -uo pipefail
  cd /opt/agrosyntra
  exec >>/var/log/agrosyntra-update.log 2>&1
  git fetch -q origin main || { echo "$(date -Is) GitHub not reachable"; return 0; }
  if [ "${FORCE:-}" = "1" ] || [ ! -f /var/lib/agrosyntra/native ] || [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    git reset -q --hard origin/main
    echo "$(date -Is) deploying $(git log -1 --format='%h %s')"
    if bash Platform/deploy/cloud/deploy.sh; then echo "$(date -Is) deployed"; else echo "$(date -Is) deploy FAILED"; fi
  fi

  # the phone app finds the server on its channel (ntfy keeps a message 12 h): say it every 2 hours
  local domain channel stamp=/var/lib/agrosyntra-announced
  domain=$(grep -m1 '^DOMAIN=' .env | cut -d= -f2-)
  channel=$(tr -d '\r\n' < Mobile/android/channel.txt)
  if [ -z "$(find "$stamp" -mmin -120 2>/dev/null)" ]; then
    curl -fsS -H "Title: server" -d "https://$domain" "https://ntfy.sh/$channel" >/dev/null && touch "$stamp"
  fi
}
main "$@"; exit

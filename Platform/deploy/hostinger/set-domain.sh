#!/usr/bin/env bash
# Moves a running AgroSyntra server to its own domain (or adds www). As root:
#   bash /opt/agrosyntra/Platform/deploy/hostinger/set-domain.sh farm.example [www.farm.example]
# Rewrites DOMAIN, SITE_ALIASES, PUBLIC_WEB_URL and CORS_ORIGINS in .env, then reloads Caddy (new certificate) and the API.
set -euo pipefail
DOMAIN="${1:?usage: set-domain.sh <domain> [aliases]}"; ALIASES="${2:-}"
cd /opt/agrosyntra
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
origins="\"https://$DOMAIN\""; for a in ${ALIASES//,/ }; do origins="$origins,\"https://$a\""; done
set_env DOMAIN "$DOMAIN"
set_env SITE_ALIASES "$ALIASES"
set_env PUBLIC_WEB_URL "https://$DOMAIN"
set_env CORS_ORIGINS "[$origins]"
bash Platform/deploy/cloud/install.sh
systemctl restart caddy agrosyntra-api
echo "now serving https://$DOMAIN ${ALIASES:+(and $ALIASES)}"

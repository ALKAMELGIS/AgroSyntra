#!/usr/bin/env bash
# AgroSyntra on a Hostinger VPS (Ubuntu 24.04) that is already running. One command over SSH, as root:
#
#   curl -fsSL https://raw.githubusercontent.com/ALKAMELGIS/AgroSyntra/main/Platform/deploy/hostinger/install.sh \
#     | DOMAIN=farm.example SITE_ALIASES=www.farm.example bash
#
# The domain's A record (and www's) must point to this server's IP first, or Let's Encrypt cannot issue the certificate.
# Service keys (weather, Sentinel Hub, the Advisor's AI, Stripe) go in /opt/agrosyntra-secrets.env BEFORE running this,
# one KEY=value per line (see Platform/deploy/hostinger/README.md); they are copied into the server's .env and the file is removed.
# Afterwards the server follows GitHub main by itself every 2 minutes (Platform/deploy/cloud/update.sh).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root (sudo -i)"; exit 1; }
[ -n "${DOMAIN:-}" ] || echo "DOMAIN not set: the server will use <ip>.sslip.io until you run set-domain.sh"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq git curl ca-certificates openssl >/dev/null
if [ ! -d /opt/agrosyntra/.git ]; then
  git clone -q https://github.com/ALKAMELGIS/AgroSyntra.git /opt/agrosyntra
fi
cd /opt/agrosyntra
if [ -f .env ] && [ -n "${DOMAIN:-}" ]; then
  bash Platform/deploy/hostinger/set-domain.sh "$DOMAIN" "${SITE_ALIASES:-}"
else
  DOMAIN="${DOMAIN:-}" bash Platform/deploy/cloud/setup.sh
  if [ -n "${SITE_ALIASES:-}" ]; then echo "SITE_ALIASES=$SITE_ALIASES" >> .env && bash Platform/deploy/cloud/install.sh && systemctl restart caddy; fi
fi
echo "AgroSyntra: https://$(grep -m1 '^DOMAIN=' .env | cut -d= -f2-)"

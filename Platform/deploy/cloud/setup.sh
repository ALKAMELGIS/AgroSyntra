#!/usr/bin/env bash
# First boot of the AgroSyntra cloud server (run by cloud-init), without Docker: settings, swap, then the first deploy
# (install.sh: PostgreSQL + PostGIS, Python, Node, Caddy, the services), which also starts the 2-minute update timer.
set -euo pipefail
cd /opt/agrosyntra
IP=$(curl -fsS http://169.254.169.254/hetzner/v1/metadata/public-ipv4 2>/dev/null || curl -fsS https://api.ipify.org)
DOMAIN="${DOMAIN:-${IP//./-}.sslip.io}"   # your own domain (Hostinger: DOMAIN=farm.example bash …), else sslip.io: a name for this IP

if [ ! -f .env ]; then
  {
    echo "ENV=production"
    echo "DOMAIN=$DOMAIN"
    echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)"
    echo "PUBLIC_WEB_URL=https://$DOMAIN"
    echo "CORS_ORIGINS=[\"https://$DOMAIN\"]"
    echo "MONITORING_ENABLED=true"
    [ -f /opt/agrosyntra-secrets.env ] && cat /opt/agrosyntra-secrets.env
  } > .env
  chmod 600 .env
fi
rm -f /opt/agrosyntra-secrets.env

# room for the builds on a small server
if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi

FORCE=1 bash Platform/deploy/cloud/update.sh

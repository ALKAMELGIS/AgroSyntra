#!/usr/bin/env bash
# First boot of the AgroSyntra cloud server (run by cloud-init): settings, swap, the update timer, first start.
set -euo pipefail
cd /opt/agrosyntra
IP=$(curl -fsS http://169.254.169.254/hetzner/v1/metadata/public-ipv4 2>/dev/null || curl -fsS https://api.ipify.org)
DOMAIN="${IP//./-}.sslip.io"   # sslip.io: a name for this IP, so Caddy can get a real HTTPS certificate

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

# room for the image builds on a small server
if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi

cat > /etc/systemd/system/agrosyntra-update.service <<UNIT
[Unit]
Description=AgroSyntra: follow GitHub main and redeploy
After=docker.service network-online.target
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/agrosyntra/Platform/deploy/cloud/update.sh
UNIT
cat > /etc/systemd/system/agrosyntra-update.timer <<UNIT
[Unit]
Description=AgroSyntra update check every 2 minutes
[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now agrosyntra-update.timer
FORCE=1 bash Platform/deploy/cloud/update.sh

#!/usr/bin/env bash
# Installs what AgroSyntra needs on an Ubuntu 24.04 server, without Docker, and wires its services. Safe to run again:
# it only adds what is missing. Run as root from setup.sh (first boot) and deploy.sh (every update).
#   PostgreSQL 16 + PostGIS   the database, on 127.0.0.1 only
#   Python venv               the API (uvicorn) and its jobs, as the system user "agrosyntra"
#   Node 22                   builds the web app and the landing page
#   Caddy                     HTTPS (Let's Encrypt) in front of everything, serves the built pages
set -euo pipefail
cd /opt/agrosyntra
export DEBIAN_FRONTEND=noninteractive
env_get() { grep -m1 "^$1=" .env | cut -d= -f2- || true; }

missing=()
# a managed database (DATABASE_URL set in .env to a host other than this machine, e.g. Supabase): no local PostgreSQL,
# only a client as new as that server (backups use its pg_dump)
DB_URL=$(env_get DATABASE_URL)
EXTERNAL_DB=0
case "$DB_URL" in postgresql*) case "$DB_URL" in *@127.0.0.1*|*@localhost*) ;; *) EXTERNAL_DB=1 ;; esac ;; esac
PKGS="python3-venv python3-dev build-essential caddy rsync curl git"
[ "$EXTERNAL_DB" = 1 ] || PKGS="postgresql postgresql-16-postgis-3 $PKGS"
for p in $PKGS; do
  dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
done
if [ ${#missing[@]} -gt 0 ]; then apt-get update -qq && apt-get install -y -qq "${missing[@]}" >/dev/null; fi
if ! node -v 2>/dev/null | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null && apt-get install -y -qq nodejs >/dev/null
fi

id agrosyntra >/dev/null 2>&1 || useradd --system --home-dir /var/lib/agrosyntra --shell /usr/sbin/nologin agrosyntra
install -d -o agrosyntra -g agrosyntra /var/lib/agrosyntra /var/lib/agrosyntra/storage
install -d -m 755 /var/www/agrosyntra /var/www/agrosyntra/app /var/www/agrosyntra/site
install -d -m 700 /var/backups/agrosyntra

if [ "$EXTERNAL_DB" = 1 ]; then
  if ! command -v pg_dump >/dev/null || [ "$(pg_dump --version | grep -oE '[0-9]+' | head -1)" -lt 17 ]; then
    install -d /usr/share/postgresql-common/pgdg
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
    . /etc/os-release
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" > /etc/apt/sources.list.d/pgdg.list
    apt-get update -qq && apt-get install -y -qq postgresql-client-17 >/dev/null
  fi
fi

# the database: one role and one database, PostGIS on; the password is the one setup.sh wrote into .env
if [ "$EXTERNAL_DB" = 0 ]; then
PW=$(env_get POSTGRES_PASSWORD)
[ -n "$PW" ] || { echo "POSTGRES_PASSWORD missing in .env"; exit 1; }
systemctl enable --now postgresql >/dev/null
psql_root() { runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtA "$@"; }
[ "$(psql_root -c "select 1 from pg_roles where rolname='agrosyntra'")" = "1" ] || psql_root -c "create role agrosyntra login password '$PW'"
[ "$(psql_root -c "select 1 from pg_database where datname='agrosyntra'")" = "1" ] || runuser -u postgres -- createdb -O agrosyntra agrosyntra
psql_root -d agrosyntra -c "create extension if not exists postgis" >/dev/null
grep -q '^DATABASE_URL=' .env || echo "DATABASE_URL=postgresql+psycopg://agrosyntra:$PW@127.0.0.1:5432/agrosyntra" >> .env
fi
grep -q '^STORAGE_DIR=' .env || echo "STORAGE_DIR=/var/lib/agrosyntra/storage" >> .env

# services, timers and the web server
install -m 644 Platform/deploy/cloud/systemd/* /etc/systemd/system/
install -m 644 Platform/deploy/cloud/Caddyfile /etc/caddy/Caddyfile
install -d /etc/systemd/system/caddy.service.d
# Caddy's site addresses: DOMAIN, plus SITE_ALIASES (e.g. "www.farm.example") when set
SITES="$(env_get DOMAIN)"; [ -n "$(env_get SITE_ALIASES)" ] && SITES="$SITES, $(env_get SITE_ALIASES)"
printf '[Service]\nEnvironment="DOMAIN=%s"\n' "$SITES" > /etc/systemd/system/caddy.service.d/agrosyntra.conf
# firewall: only SSH (whatever port sshd listens on), HTTP and HTTPS
if command -v ufw >/dev/null || apt-get install -y -qq ufw >/dev/null; then
  for p in $(ss -tlnpH 2>/dev/null | awk '/sshd/ {n=split($4,a,":"); print a[n]}' | sort -u) 22; do ufw allow "$p/tcp" >/dev/null; done
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
  ufw status | grep -q "Status: active" || ufw --force enable >/dev/null
fi
# the update log does not grow without end
printf '/var/log/agrosyntra-update.log {\n  weekly\n  rotate 8\n  compress\n  missingok\n  notifempty\n  copytruncate\n}\n' > /etc/logrotate.d/agrosyntra
systemctl daemon-reload
systemctl enable agrosyntra-api.service agrosyntra-renewals.timer agrosyntra-backup.timer agrosyntra-update.timer >/dev/null 2>&1

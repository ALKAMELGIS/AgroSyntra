#!/usr/bin/env bash
# Moves a server that ran AgroSyntra in Docker to the plain services, once (deploy.sh calls it):
#   copy    the database (pg_dump from the container, restored into the local PostgreSQL) and the stored files
#   switch  stops the containers and starts Caddy on 80/443; if Caddy does not come up, the containers start again
# Nothing in Docker is deleted: its volumes stay until you remove them (docker volume ls), so the move can be undone.
set -euo pipefail
cd /opt/agrosyntra
step=${1:?copy or switch}
ids() { docker ps -aq --filter label=com.docker.compose.project=agrosyntra; }

if [ "$step" = copy ]; then
  # only into a database the app has not used yet (no schema version table)
  if [ "$(runuser -u postgres -- psql -qtA -d agrosyntra -c "select to_regclass('public.alembic_version') is null")" = "t" ]; then
    docker start agrosyntra-db-1 >/dev/null
    for _ in $(seq 30); do docker exec agrosyntra-db-1 pg_isready -U agrosyntra -d agrosyntra >/dev/null 2>&1 && break; sleep 2; done
    dump=/var/backups/agrosyntra/from-docker-$(date -u +%Y%m%d-%H%M).dump
    docker exec agrosyntra-db-1 pg_dump -U agrosyntra -d agrosyntra -Fc > "$dump"
    pg_restore --list "$dump" >/dev/null
    # PostGIS is already there (only a superuser can add it): its "already exists" messages are expected
    runuser -u postgres -- pg_restore --no-owner --role=agrosyntra -d agrosyntra "$dump" 2>/var/log/agrosyntra-restore.log || true
    [ "$(runuser -u postgres -- psql -qtA -d agrosyntra -c "select to_regclass('public.alembic_version') is not null")" = "t" ] \
      || { echo "the database copy failed: /var/log/agrosyntra-restore.log"; exit 1; }
    echo "database copied from Docker ($(du -h "$dump" | cut -f1))"
  fi
  if docker ps -a --format '{{.Names}}' | grep -qx agrosyntra-api-1 && [ -z "$(ls -A /var/lib/agrosyntra/storage)" ]; then
    docker cp agrosyntra-api-1:/data/storage/. /var/lib/agrosyntra/storage/ && chown -R agrosyntra:agrosyntra /var/lib/agrosyntra/storage
    echo "files copied from Docker"
  fi
  exit 0
fi

# switch
docker update --restart=no $(ids) >/dev/null
docker stop $(ids) >/dev/null
systemctl enable --now caddy >/dev/null 2>&1; systemctl restart caddy
sleep 5
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: $(grep -m1 '^DOMAIN=' .env | cut -d= -f2-)" http://127.0.0.1/ || true)
if systemctl is-active -q caddy && [ "${code:0:1}" = 2 -o "${code:0:1}" = 3 ]; then
  systemctl disable --now docker.socket docker.service >/dev/null 2>&1 || true
  echo "moved off Docker: the containers are stopped and Docker is off (its volumes are kept)"
else
  echo "Caddy did not answer: starting the Docker containers again"
  systemctl stop caddy || true
  docker update --restart=unless-stopped $(ids) >/dev/null; docker start $(ids) >/dev/null
  exit 1
fi

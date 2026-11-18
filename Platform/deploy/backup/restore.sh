#!/usr/bin/env bash
# Restore AgroSyntra from a backup made by backup.sh. Run on the server, from the repository folder:
#   bash Platform/deploy/backup/restore.sh              # lists the backups
#   bash Platform/deploy/backup/restore.sh 20261115-0200 # restores the database and files of that backup
# The API is stopped while restoring and started again after. Everything in the database is replaced.
set -euo pipefail
cd "$(dirname "$0")/../../.."
dc() { docker compose -f docker-compose.yml ${COMPOSE_EXTRA:-} "$@"; }

if [ $# -eq 0 ]; then
  dc run --rm --no-deps --entrypoint sh backup -c 'ls -1 /backups/db | sed -n "s/^agrosyntra-\(.*\)\.dump$/\1/p" | sort -r'
  exit 0
fi
stamp="$1"
read -r -p "Replace the current database and files with backup $stamp? Type yes: " ok
[ "$ok" = "yes" ] || { echo "Cancelled."; exit 1; }

dc stop api renewals
dc run --rm --entrypoint sh backup -c "
  set -e
  test -f /backups/db/agrosyntra-$stamp.dump
  pg_restore --clean --if-exists --no-owner -d \"\$PGDATABASE\" /backups/db/agrosyntra-$stamp.dump
  if [ -f /backups/storage/storage-$stamp.tar.gz ]; then
    find /data/storage -mindepth 1 -delete && tar -C /data/storage -xzf /backups/storage/storage-$stamp.tar.gz
  fi
  echo restored $stamp"
dc start api renewals

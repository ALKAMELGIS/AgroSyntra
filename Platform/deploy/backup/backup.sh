#!/bin/sh
# AgroSyntra backups: the database (pg_dump, custom format) and the stored files (rasters, uploads, reports), kept
# BACKUP_KEEP_DAYS days. On the server it runs daily from agrosyntra-backup.timer (02:00 UTC); one now, by hand:
#   systemctl start agrosyntra-backup
#
# The backups live in /var/backups/agrosyntra ON THE SAME SERVER. Copy them off the server too (BACKUP_RSYNC_TARGET, or
# your provider's volume snapshots): a backup that dies with the server is not a backup.
set -eu
: "${PGHOST:=127.0.0.1}" "${PGUSER:=agrosyntra}" "${PGDATABASE:=agrosyntra}" "${PGPASSWORD:=${POSTGRES_PASSWORD:-}}"
DEST="${BACKUP_DIR:-/var/backups/agrosyntra}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
HOUR="${BACKUP_HOUR:-2}"
STORAGE="${STORAGE_DIR:-/var/lib/agrosyntra/storage}"
export PGHOST PGUSER PGDATABASE PGPASSWORD

log() { echo "$(date -u +%FT%TZ) backup: $*"; }

run_once() {
  stamp=$(date -u +%Y%m%d-%H%M)
  mkdir -p "$DEST/db" "$DEST/storage"
  tmp="$DEST/db/.agrosyntra-$stamp.dump.part"
  # the database the API uses (a local PostgreSQL or a managed one such as Supabase), else the PG* variables
  if [ -n "${DATABASE_URL:-}" ] && [ "${DATABASE_URL#sqlite}" = "$DATABASE_URL" ]; then
    pg_dump -Fc -Z 6 -f "$tmp" -d "$(printf '%s' "$DATABASE_URL" | sed 's#^postgresql+[a-z0-9]*://#postgresql://#')"
  else
    pg_dump -Fc -Z 6 -f "$tmp"
  fi
  pg_restore --list "$tmp" > /dev/null          # the dump must be readable before it replaces anything
  mv "$tmp" "$DEST/db/agrosyntra-$stamp.dump"
  if [ -d "$STORAGE" ]; then
    tar -C "$STORAGE" -czf "$DEST/storage/.storage-$stamp.tar.gz.part" . && mv "$DEST/storage/.storage-$stamp.tar.gz.part" "$DEST/storage/storage-$stamp.tar.gz"
  fi
  find "$DEST/db" "$DEST/storage" -type f \( -name '*.dump' -o -name '*.tar.gz' \) -mtime +"$KEEP" -delete
  find "$DEST" -name '*.part' -mmin +120 -delete
  if [ -n "${BACKUP_RSYNC_TARGET:-}" ]; then
    command -v rsync > /dev/null || { apt-get update -qq && apt-get install -y -qq rsync openssh-client > /dev/null; }
    rsync -a --delete -e "ssh -o StrictHostKeyChecking=accept-new -p ${BACKUP_RSYNC_PORT:-22}" "$DEST/" "$BACKUP_RSYNC_TARGET" && log "copied off-server"
  fi
  date -u +%FT%TZ > "$DEST/last-ok"
  log "done: db $(du -h "$DEST/db/agrosyntra-$stamp.dump" | cut -f1), kept ${KEEP} days"
}

if [ "${1:-}" = "now" ]; then run_once; exit 0; fi

log "daily at ${HOUR}:00 UTC, kept ${KEEP} days, into $DEST"
while true; do
  now=$(date -u +%s); h=$(date -u +%H | sed 's/^0//'); m=$(date -u +%M | sed 's/^0//')
  wait=$(( ((HOUR - h + 24) % 24) * 3600 - m * 60 ))
  [ "$wait" -le 0 ] && wait=$(( wait + 86400 ))
  sleep "$wait"
  run_once || log "FAILED (will retry tomorrow)"
done

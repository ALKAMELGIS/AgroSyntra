#!/usr/bin/env bash
# Restore AgroSyntra from a backup made by backup.sh. Run on the server as root:
#   bash /opt/agrosyntra/Platform/deploy/backup/restore.sh              # lists the backups
#   bash /opt/agrosyntra/Platform/deploy/backup/restore.sh 20261115-0200 # restores the database and files of that backup
# The API is stopped while restoring and started again after. Everything in the database is replaced.
set -euo pipefail
DEST=/var/backups/agrosyntra
STORAGE=/var/lib/agrosyntra/storage

if [ $# -eq 0 ]; then
  ls -1 "$DEST/db" | sed -n 's/^agrosyntra-\(.*\)\.dump$/\1/p' | sort -r
  exit 0
fi
stamp="$1"
test -f "$DEST/db/agrosyntra-$stamp.dump" || { echo "No backup $stamp"; exit 1; }
read -r -p "Replace the current database and files with backup $stamp? Type yes: " ok
[ "$ok" = "yes" ] || { echo "Cancelled."; exit 1; }

systemctl stop agrosyntra-api agrosyntra-renewals.timer
runuser -u postgres -- pg_restore --clean --if-exists --no-owner --role=agrosyntra -d agrosyntra "$DEST/db/agrosyntra-$stamp.dump" || true
if [ -f "$DEST/storage/storage-$stamp.tar.gz" ]; then
  find "$STORAGE" -mindepth 1 -delete && tar -C "$STORAGE" -xzf "$DEST/storage/storage-$stamp.tar.gz" && chown -R agrosyntra:agrosyntra "$STORAGE"
fi
systemctl start agrosyntra-api agrosyntra-renewals.timer
echo "restored $stamp"

#!/usr/bin/env bash
# Puts an earlier version back and holds it there. As root:
#   bash /opt/agrosyntra/Platform/deploy/hostinger/rollback.sh <commit or tag>   # e.g. v1.0.0 or 6622322
#   bash /opt/agrosyntra/Platform/deploy/hostinger/rollback.sh --resume          # follow GitHub main again
# The automatic update is paused while rolled back, or it would bring main back within 2 minutes.
# The database is not rolled back: restore a backup for that (Platform/deploy/backup/restore.sh).
set -euo pipefail
cd /opt/agrosyntra
if [ "${1:-}" = "--resume" ]; then
  systemctl enable --now agrosyntra-update.timer && FORCE=1 bash Platform/deploy/cloud/update.sh
  echo "following main again"; exit 0
fi
REF="${1:?usage: rollback.sh <commit|tag> | --resume}"
systemctl disable --now agrosyntra-update.timer
git fetch -q --tags origin
git reset -q --hard "$REF"
bash Platform/deploy/cloud/deploy.sh
systemctl disable --now agrosyntra-update.timer   # deploy.sh turns it back on
echo "running $(git log -1 --format='%h %s'); automatic updates paused (rollback.sh --resume to undo)"

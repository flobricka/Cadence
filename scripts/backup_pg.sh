#!/usr/bin/env bash
# Daily Postgres logical backup with retention pruning.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_DIR}/cadence_${STAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

echo "[backup] starting pg_dump → ${OUT}"
pg_dump --no-owner --format=plain | gzip -c > "${OUT}"
echo "[backup] wrote $(du -h "${OUT}" | awk '{print $1}')"

# Prune backups older than retention window
find "${BACKUP_DIR}" -type f -name 'cadence_*.sql.gz' -mtime "+${RETENTION_DAYS}" -print -delete \
  || true

echo "[backup] done (retention=${RETENTION_DAYS}d)"

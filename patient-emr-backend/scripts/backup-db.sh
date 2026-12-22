#!/usr/bin/env bash
#
# Daily backup for MediCore EMR: one compressed PostgreSQL dump (custom format)
# plus one archive of uploaded lab-result files.
#
# Schedule it once a day from cron (see DEPLOYMENT.md → "Backup and restore"):
#   15 2 * * * /opt/medicore/patient-emr-backend/scripts/backup-db.sh >> /var/log/medicore-backup.log 2>&1
#
# Optional environment variables:
#   BACKUP_DIR=/var/backups/medicore       where archives are written
#   UPLOAD_DIR=<backend>/uploads           directory holding lab-results/
#   RETENTION_DAILY=35                     daily dumps kept (days)
#   RETENTION_MONTHLY=12                   monthly dumps kept (months)
#   BACKUP_PASSPHRASE                      if set, .dump/.tar.gz are encrypted with openssl aes-256 (kept as .enc)
#   BACKUP_REMOTE                           off-site destination: s3://bucket/prefix (aws cli) or rclone "remote:path"
#   DATABASE_URL                           read from the environment or from ../.env
#
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -z "${DATABASE_URL:-}" && -f "$BACKEND_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$BACKEND_DIR/.env"
  set +a
fi
: "${DATABASE_URL:?DATABASE_URL must be set in the environment or $BACKEND_DIR/.env}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/medicore}"
UPLOAD_DIR="${UPLOAD_DIR:-$BACKEND_DIR/uploads}"
RETENTION_DAILY="${RETENTION_DAILY:-35}"
RETENTION_MONTHLY="${RETENTION_MONTHLY:-12}"
STAMP="$(date -u +%Y-%m-%d)"
DAILY_DIR="$BACKUP_DIR/daily"
MONTHLY_DIR="$BACKUP_DIR/monthly"

mkdir -p "$DAILY_DIR" "$MONTHLY_DIR"
umask 077

log() { printf '%s [backup] %s\n' "$(date -u +%FT%TZ)" "$*"; }
fail() { log "ERROR: $*"; exit 1; }

for tool in pg_dump pg_restore sha256sum tar; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed"
done

encrypt_if_configured() {
  local file="$1"
  if [[ -n "${BACKUP_PASSPHRASE:-}" ]]; then
    openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$file" -out "$file.enc"
    shred -u "$file" 2>/dev/null || rm -f "$file"
    echo "$file.enc"
  else
    echo "$file"
  fi
}

# ── 1. Database ────────────────────────────────────────────────────────────
DB_TMP="$DAILY_DIR/.medicore-$STAMP.dump.tmp"
DB_FILE="$DAILY_DIR/medicore-$STAMP.dump"
cleanup() { rm -f "$DB_TMP" "$DB_FILE.part" 2>/dev/null || true; }
trap cleanup EXIT

log "dumping database"
pg_dump --dbname="$DATABASE_URL" --format=custom --compress=6 --no-owner --no-privileges --file="$DB_TMP"
# The archive must be readable before we trust it.
pg_restore --list "$DB_TMP" >/dev/null || fail "dump verification failed"
mv "$DB_TMP" "$DB_FILE"
DB_FILE="$(encrypt_if_configured "$DB_FILE")"
log "database dump written: $DB_FILE ($(du -h "$DB_FILE" | cut -f1))"

# ── 2. Uploaded lab-result files ───────────────────────────────────────────
FILES_FILE=""
if [[ -d "$UPLOAD_DIR/lab-results" ]]; then
  FILES_TMP="$DAILY_DIR/.uploads-$STAMP.tar.gz.tmp"
  FILES_FILE="$DAILY_DIR/uploads-$STAMP.tar.gz"
  tar -czf "$FILES_TMP" --exclude='exports' -C "$UPLOAD_DIR" lab-results
  mv "$FILES_TMP" "$FILES_FILE"
  FILES_FILE="$(encrypt_if_configured "$FILES_FILE")"
  log "uploads archive written: $FILES_FILE ($(du -h "$FILES_FILE" | cut -f1))"
else
  log "no $UPLOAD_DIR/lab-results directory — skipping uploads archive"
fi

# ── 3. Checksums ───────────────────────────────────────────────────────────
(
  cd "$DAILY_DIR"
  {
    sha256sum "$(basename "$DB_FILE")"
    if [[ -n "$FILES_FILE" ]]; then sha256sum "$(basename "$FILES_FILE")"; fi
  } > "medicore-$STAMP.sha256"
  sha256sum -c "medicore-$STAMP.sha256" >/dev/null || fail "checksum verification failed"
)
log "checksums verified"

# ── 4. Monthly copy (taken on the 1st of each month) ──────────────────────
if [[ "$(date -u +%d)" == "01" ]]; then
  cp -p "$DB_FILE" "$MONTHLY_DIR/"
  if [[ -n "$FILES_FILE" ]]; then cp -p "$FILES_FILE" "$MONTHLY_DIR/"; fi
  log "monthly copy saved to $MONTHLY_DIR"
fi

# ── 5. Retention ───────────────────────────────────────────────────────────
find "$DAILY_DIR" -type f -name 'medicore-*.dump*' -mtime +"$RETENTION_DAILY" -delete
find "$DAILY_DIR" -type f -name 'uploads-*.tar.gz*' -mtime +"$RETENTION_DAILY" -delete
find "$DAILY_DIR" -type f -name 'medicore-*.sha256' -mtime +"$RETENTION_DAILY" -delete
find "$MONTHLY_DIR" -type f -name 'medicore-*' -mtime +"$((RETENTION_MONTHLY * 31))" -delete
find "$MONTHLY_DIR" -type f -name 'uploads-*' -mtime +"$((RETENTION_MONTHLY * 31))" -delete
log "retention applied (daily ${RETENTION_DAILY}d, monthly ${RETENTION_MONTHLY}mo)"

# ── 6. Off-site copy ───────────────────────────────────────────────────────
if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  copy_remote() {
    local src="$1"
    if [[ "$BACKUP_REMOTE" == s3://* || "$BACKUP_REMOTE" == gs://* ]]; then
      command -v aws >/dev/null 2>&1 || fail "BACKUP_REMOTE set but aws cli is not installed"
      aws s3 cp "$src" "${BACKUP_REMOTE%/}/$(basename "$src")" --only-show-errors
    else
      command -v rclone >/dev/null 2>&1 || fail "BACKUP_REMOTE set but rclone is not installed"
      rclone copy "$src" "$BACKUP_REMOTE"
    fi
  }
  copy_remote "$DB_FILE"
  if [[ -n "$FILES_FILE" ]]; then copy_remote "$FILES_FILE"; fi
  copy_remote "$DAILY_DIR/medicore-$STAMP.sha256"
  log "off-site copy uploaded to $BACKUP_REMOTE"
fi

log "backup finished OK"

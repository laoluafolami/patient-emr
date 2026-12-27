#!/usr/bin/env bash
# Daily logical backup: pg_dump -> checksum -> private Azure Blob Storage -> heartbeat row.
# Requires: DATABASE_URL, AZURE_STORAGE_ACCOUNT, AZURE_STORAGE_CONTAINER, pg_dump, az CLI (logged in).
# Writes a status JSON file for the Telegram notifier and workflow diagnostics.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${AZURE_STORAGE_ACCOUNT:?AZURE_STORAGE_ACCOUNT is required}"
: "${AZURE_STORAGE_CONTAINER:?AZURE_STORAGE_CONTAINER is required}"
BACKUP_PREFIX="${BACKUP_PREFIX:-daily}"
METADATA_FILE="${BACKUP_METADATA_FILE:-/tmp/medicore-backup-metadata.json}"

STARTED_AT_ISO=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
STARTED_AT_SQL=$(date -u '+%Y-%m-%d %H:%M:%S')
STAMP=$(date -u '+%Y%m%dT%H%M%SZ')
FILE_NAME="medicore-${STAMP}.dump"
BLOB_PATH="${BACKUP_PREFIX}/${FILE_NAME}"
RUN_ID="backup-${STAMP}-${GITHUB_RUN_ID:-manual}"
SIZE_BYTES=""
CHECKSUM=""
STORAGE_URL=""
FINISHED_AT_ISO=""
ERROR_MESSAGE=""

write_metadata() {
  local status="$1"
  python3 - "$METADATA_FILE" "$status" "$STARTED_AT_ISO" "$FINISHED_AT_ISO" "$BLOB_PATH" \
    "$SIZE_BYTES" "$CHECKSUM" "$STORAGE_URL" "$ERROR_MESSAGE" <<'PY' || true
import json, sys
path, status, started, finished, file_name, size, checksum, url, error = sys.argv[1:10]
data = {
    "status": status,
    "startedAt": started or None,
    "finishedAt": finished or None,
    "fileName": file_name or None,
    "sizeBytes": int(size) if size.isdigit() else None,
    "checksumSha256": checksum or None,
    "storageUrl": url or None,
    "errorMessage": error or None,
}
with open(path, 'w', encoding='utf-8') as fh:
    json.dump(data, fh)
PY
}

on_error() {
  local code=$?
  FINISHED_AT_ISO=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
  ERROR_MESSAGE="Backup failed (exit ${code}); see the workflow run log."
  write_metadata "FAILED"
  exit "$code"
}
trap on_error ERR

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT

LOCAL_PATH="${WORK_DIR}/${FILE_NAME}"
echo "Dumping database to ${FILE_NAME} ..."
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --file "$LOCAL_PATH"

SIZE_BYTES=$(stat -c%s "$LOCAL_PATH")
CHECKSUM=$(sha256sum "$LOCAL_PATH" | awk '{print $1}')
printf '%s  %s\n' "$CHECKSUM" "$FILE_NAME" > "${LOCAL_PATH}.sha256"

echo "Uploading backup and checksum to Azure Blob Storage ..."
az storage blob upload \
  --account-name "$AZURE_STORAGE_ACCOUNT" \
  --container-name "$AZURE_STORAGE_CONTAINER" \
  --name "$BLOB_PATH" \
  --file "$LOCAL_PATH" \
  --auth-mode login --overwrite --no-progress --only-show-errors -o none

az storage blob upload \
  --account-name "$AZURE_STORAGE_ACCOUNT" \
  --container-name "$AZURE_STORAGE_CONTAINER" \
  --name "${BLOB_PATH}.sha256" \
  --file "${LOCAL_PATH}.sha256" \
  --auth-mode login --overwrite --no-progress --only-show-errors -o none

STORAGE_URL="https://${AZURE_STORAGE_ACCOUNT}.blob.core.windows.net/${AZURE_STORAGE_CONTAINER}/${BLOB_PATH}"

# Only controlled values (timestamps, generated filename/hash/size, URL) are inserted.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v id="$RUN_ID" -v started="$STARTED_AT_SQL" -v finished="$(date -u '+%Y-%m-%d %H:%M:%S')" \
  -v file="$BLOB_PATH" -v size="$SIZE_BYTES" -v checksum="$CHECKSUM" -v url="$STORAGE_URL" <<'SQL'
INSERT INTO backup_runs (id, status, "startedAt", "finishedAt", "fileName", "sizeBytes", "checksumSha256", "storageUrl")
VALUES (:'id', 'SUCCESS', :'started'::timestamp, :'finished'::timestamp, :'file', :'size'::integer, :'checksum', :'url');
SQL

FINISHED_AT_ISO=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
write_metadata "SUCCESS"
echo "Backup complete: ${BLOB_PATH} (${SIZE_BYTES} bytes, sha256 ${CHECKSUM})"

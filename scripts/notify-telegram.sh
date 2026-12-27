#!/usr/bin/env bash
# Sends a Telegram message about the latest backup run. Never prints the bot token.
# Skipped quietly (workflow stays green) when TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set.
set -euo pipefail

METADATA_FILE="${BACKUP_METADATA_FILE:-/tmp/medicore-backup-metadata.json}"

if [ -z "${TELEGRAM_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_CHAT_ID:-}" ]; then
  echo "Telegram notification skipped: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID repository secrets."
  exit 0
fi

STATUS="FAILED"
STARTED_AT=""
FINISHED_AT=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
FILE_NAME=""
SIZE_BYTES=""
CHECKSUM=""
STORAGE_URL=""
ERROR_MESSAGE=""

if [ -f "$METADATA_FILE" ]; then
  STATUS=$(jq -r '.status // "FAILED"' "$METADATA_FILE")
  STARTED_AT=$(jq -r '.startedAt // ""' "$METADATA_FILE")
  FINISHED_AT=$(jq -r '.finishedAt // ""' "$METADATA_FILE")
  FILE_NAME=$(jq -r '.fileName // ""' "$METADATA_FILE")
  SIZE_BYTES=$(jq -r '.sizeBytes // ""' "$METADATA_FILE")
  CHECKSUM=$(jq -r '.checksumSha256 // ""' "$METADATA_FILE")
  STORAGE_URL=$(jq -r '.storageUrl // ""' "$METADATA_FILE")
  ERROR_MESSAGE=$(jq -r '.errorMessage // ""' "$METADATA_FILE")
fi

RUN_URL="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"
if [ -n "${FINISHED_AT}" ]; then
  FINISHED_AT_DISPLAY="${FINISHED_AT/T/ }"
  FINISHED_AT_DISPLAY="${FINISHED_AT_DISPLAY%Z} UTC"
else
  FINISHED_AT_DISPLAY=$(date -u '+%Y-%m-%d %H:%M UTC')
fi

if [ "$STATUS" = "SUCCESS" ]; then
  SIZE_DISPLAY="unavailable"
  if [ -n "$SIZE_BYTES" ]; then
    SIZE_DISPLAY=$(awk -v b="$SIZE_BYTES" 'BEGIN { printf "%.2f MB (%d bytes)", b/1048576, b }')
  fi
  STARTED_DISPLAY=""
  if [ -n "$STARTED_AT" ]; then
    STARTED_DISPLAY="${STARTED_AT/T/ }"
    STARTED_DISPLAY="${STARTED_DISPLAY%Z} UTC"
  fi
  TEXT="✅ MediCore database backup succeeded

🕒 Finished: ${FINISHED_AT_DISPLAY} (03:15 WAT schedule)
▶️ Started: ${STARTED_DISPLAY:-unknown}
📦 Backup size: ${SIZE_DISPLAY}
🗂 File: ${FILE_NAME:-unknown}
🔐 SHA-256: ${CHECKSUM:-unknown}
☁️ Stored: Azure Blob Storage, private container, 30-day retention
❤️ Heartbeat: recorded as SUCCESS
🔗 Run details: ${RUN_URL}"
else
  TEXT="❌ MediCore database backup FAILED

🕒 Attempted: ${FINISHED_AT_DISPLAY}
⚠️ Reason: ${ERROR_MESSAGE:-Workflow failed before the backup completed; see the run log.}
🔗 Run log: ${RUN_URL}

Azure built-in point-in-time backups still protect the last 7 days. Run the workflow again from GitHub Actions once the issue is fixed."
fi

RESPONSE=$(curl -sS --max-time 20 -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
  --data-urlencode "text=${TEXT}" \
  --data-urlencode "disable_web_page_preview=true" 2>/dev/null || true)

if printf '%s' "$RESPONSE" | jq -e '.ok == true' >/dev/null 2>&1; then
  echo "Telegram notification sent."
else
  DESCRIPTION=$(printf '%s' "$RESPONSE" | jq -r '.description // "no response from Telegram"' 2>/dev/null || echo "no response from Telegram")
  echo "Telegram notification failed: ${DESCRIPTION}"
fi

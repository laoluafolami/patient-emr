#!/usr/bin/env bash
#
# Restore drill: proves that a backup actually restores. Run it quarterly (and
# after any schema migration campaign), never against the production database
# name: it restores into a throwaway database, checks row counts, then drops it.
#
#   scripts/restore-drill.sh                       # latest daily dump in $BACKUP_DIR
#   scripts/restore-drill.sh path/to/medicore-2026-12-18.dump
#
# Encrypted dumps (.dump.enc) are supported when BACKUP_PASSPHRASE is set and
# openssl is available. Exit code 0 = drill passed; non-zero = do not trust backups.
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
DUMP="${1:-}"
if [[ -z "$DUMP" ]]; then
  DUMP="$(ls -1t "$BACKUP_DIR"/daily/medicore-*.dump* 2>/dev/null | grep -v '\.sha256$' | head -1 || true)"
fi
[[ -n "$DUMP" && -f "$DUMP" ]] || { echo "restore-drill: no dump found (looked in $BACKUP_DIR/daily). Pass a path as the first argument." >&2; exit 2; }

for tool in psql createdb dropdb pg_restore; do
  command -v "$tool" >/dev/null 2>&1 || { echo "restore-drill: $tool is not installed" >&2; exit 2; }
done

# Split DATABASE_URL into connection parts the tools can take without echoing the password.
eval "$(node -e '
  const u = new URL(process.env.DATABASE_URL);
  const q = (v) => "\x27" + String(v ?? "").replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
  console.log("PGHOST=" + q(u.hostname));
  console.log("PGPORT=" + q(u.port || "5432"));
  console.log("PGUSER=" + q(decodeURIComponent(u.username)));
  console.log("PGPASSWORD=" + q(decodeURIComponent(u.password)));
  console.log("SOURCE_DB=" + q(u.pathname.replace(/^\//, "")));
')"
export PGHOST PGPORT PGUSER PGPASSWORD

DRILL_DB="medicore_restore_drill_$(date -u +%Y%m%d%H%M%S)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/medicore-drill-XXXXXX")"
cleanup() {
  dropdb --if-exists "$DRILL_DB" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

log() { printf '%s [restore-drill] %s\n' "$(date -u +%FT%TZ)" "$*"; }

# ── 1. Verify checksum when the backup script wrote one next to the dump ──
SHA="$(dirname "$DUMP")/$(basename "$DUMP" | sed -E 's/\.dump(\.enc)?$/.sha256/')"
if [[ -f "$SHA" ]]; then
  ( cd "$(dirname "$DUMP")" && grep -F "$(basename "$DUMP")" "$(basename "$SHA")" | sha256sum -c - ) || { log "FAIL: checksum mismatch for $DUMP"; exit 1; }
  log "checksum OK"
else
  log "no checksum file next to $DUMP — skipping checksum (still verifying the dump restores)"
fi

# ── 2. Decrypt if needed ──────────────────────────────────────────────────
RESTORE_FILE="$DUMP"
if [[ "$DUMP" == *.enc ]]; then
  : "${BACKUP_PASSPHRASE:?dump is encrypted — set BACKUP_PASSPHRASE}"
  RESTORE_FILE="$WORK/dump"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$DUMP" -out "$RESTORE_FILE"
  log "decrypted dump"
fi

# ── 3. Restore into a throwaway database on the same server ───────────────
log "creating scratch database $DRILL_DB"
createdb "$DRILL_DB"
log "restoring $DUMP"
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$DRILL_DB" "$RESTORE_FILE" >/dev/null

# ── 4. Sanity checks ──────────────────────────────────────────────────────
q() { psql -X -At -d "$DRILL_DB" -c "$1"; }

ORGS="$(q 'SELECT count(*) FROM organisations')"
USERS="$(q 'SELECT count(*) FROM users')"
PATIENTS="$(q 'SELECT count(*) FROM patient_profiles')"
MIGRATIONS="$(q 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')"
SOURCE_MIGRATIONS="$(psql -X -At -d "$SOURCE_DB" -c 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL' 2>/dev/null || echo '?')"

log "organisations=$ORGS users=$USERS patients=$PATIENTS applied_migrations=$MIGRATIONS (source: $SOURCE_MIGRATIONS)"

if [[ "$ORGS" -lt 1 || "$USERS" -lt 1 ]]; then
  log "FAIL: restored database is missing the organisation or user table data"
  exit 1
fi
if [[ "$SOURCE_MIGRATIONS" != "?" && "$MIGRATIONS" != "$SOURCE_MIGRATIONS" ]]; then
  log "FAIL: dump has $MIGRATIONS applied migrations but the source has $SOURCE_MIGRATIONS — backup is older than the live schema"
  exit 1
fi

# Spot-check a clinic-scoped query path used by the app.
if [[ "$PATIENTS" -gt 0 ]]; then
  SCOPED="$(q 'SELECT count(*) FROM patient_profiles pp JOIN organisations o ON o.id = pp."organisationId"')"
  if [[ "$SCOPED" != "$PATIENTS" ]]; then
    log "FAIL: $PATIENTS patient profiles but only $SCOPED belong to an organisation"
    exit 1
  fi
fi

log "PASS: backup restored and passed integrity checks (scratch database will now be dropped)"

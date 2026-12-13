#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/bbh}"
DB_PATH="${DB_PATH:-$APP_DIR/database/store.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/bbh}"
AGE_RECIPIENTS_FILE="${AGE_RECIPIENTS_FILE:-/etc/bbh/backup.age.pub}"
OFFSITE_REMOTE="${OFFSITE_REMOTE:-}"
ALLOW_LOCAL_ONLY="${ALLOW_LOCAL_ONLY:-0}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
MIN_KEEP_BACKUPS="${MIN_KEEP_BACKUPS:-7}"
DATE_TAG="$(date -u +%Y%m%d-%H%M%S)"
WORK_DIR="$(mktemp -d)"

trap 'rm -rf "$WORK_DIR"' EXIT
umask 077
mkdir -p "$BACKUP_DIR"

command -v node >/dev/null 2>&1 || { echo "node is required" >&2; exit 2; }
command -v age >/dev/null 2>&1 || { echo "age (authenticated encryption) is required" >&2; exit 2; }
test -f "$DB_PATH" || { echo "Database not found: $DB_PATH" >&2; exit 2; }
test -s "$AGE_RECIPIENTS_FILE" || { echo "age public recipient file not found or empty: $AGE_RECIPIENTS_FILE" >&2; exit 2; }

if [ -z "$OFFSITE_REMOTE" ] && [ "$ALLOW_LOCAL_ONLY" != "1" ]; then
  echo "OFFSITE_REMOTE is not set (configure e.g. OFFSITE_REMOTE=bbh-offsite:bbh-backups/ or set ALLOW_LOCAL_ONLY=1 for staging)" >&2
  exit 2
fi

# 1. Online WAL-safe snapshot via node:sqlite directly (decoupled from web .env startup validation)
WORK_DIR="$WORK_DIR" DB_PATH="$DB_PATH" node <<'EOF'
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.DB_PATH);
db.exec('PRAGMA busy_timeout = 5000');
const snap = path.join(process.env.WORK_DIR, 'store-snapshot.db');
db.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
db.close();
EOF

# 2. Verify snapshot integrity and foreign keys
WORK_DIR="$WORK_DIR" node <<'EOF'
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const bkp = new DatabaseSync(path.join(process.env.WORK_DIR, 'store-snapshot.db'));
const integrity = Object.values(bkp.prepare('PRAGMA integrity_check').get())[0];
const fk = bkp.prepare('PRAGMA foreign_key_check').all();
bkp.close();
if (integrity !== 'ok' || fk.length > 0) process.exit(3);
EOF

# 3. Package verified DB snapshot + existing product/CMS uploads + non-secret config reference
test -s "$WORK_DIR/store-snapshot.db"
tar -C "$WORK_DIR" -cf "$WORK_DIR/bundle.tar" store-snapshot.db

TAR_ITEMS=()
for item in uploads/products uploads/cms package.json .env.production.example; do
  if [ -e "$APP_DIR/$item" ]; then
    TAR_ITEMS+=("$item")
  fi
done
if [ "${#TAR_ITEMS[@]}" -gt 0 ]; then
  tar -C "$APP_DIR" -rf "$WORK_DIR/bundle.tar" "${TAR_ITEMS[@]}"
fi
gzip -9 "$WORK_DIR/bundle.tar"

# 4. Authenticated encryption (age X25519 + ChaCha20-Poly1305 AEAD; private key stays off-host)
OUT_FILE="$BACKUP_DIR/bbh-backup-$DATE_TAG.tar.gz.age"
age -R "$AGE_RECIPIENTS_FILE" -o "$OUT_FILE" "$WORK_DIR/bundle.tar.gz"
test -s "$OUT_FILE"
chmod 600 "$OUT_FILE"

# 5. Off-site sync (executes and must succeed BEFORE pruning when configured)
if [ -n "$OFFSITE_REMOTE" ]; then
  command -v rclone >/dev/null 2>&1 || { echo "rclone is required when OFFSITE_REMOTE is set" >&2; exit 2; }
  rclone copy "$OUT_FILE" "$OFFSITE_REMOTE"
fi

# 6. Guarded local retention pruning: never drop below MIN_KEEP_BACKUPS newest snapshots
BACKUP_DIR="$BACKUP_DIR" RETENTION_DAYS="$RETENTION_DAYS" MIN_KEEP_BACKUPS="$MIN_KEEP_BACKUPS" node <<'EOF'
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.BACKUP_DIR;
const retentionMs = Math.max(1, Number(process.env.RETENTION_DAYS) || 14) * 86400000;
const minKeep = Math.max(1, Number(process.env.MIN_KEEP_BACKUPS) || 7);
const now = Date.now();
const files = fs.readdirSync(dir)
  .filter((name) => /^bbh-backup-\d{8}-\d{6}\.tar\.gz\.age$/.test(name))
  .map((name) => {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    return { full, mtimeMs: stat.mtimeMs, size: stat.size };
  })
  .filter((f) => f.size > 0)
  .sort((a, b) => b.mtimeMs - a.mtimeMs);

for (const file of files.slice(minKeep)) {
  if (now - file.mtimeMs > retentionMs) {
    fs.unlinkSync(file.full);
  }
}
EOF

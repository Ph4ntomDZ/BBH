# SQLite Backup, Encryption & Recovery Strategy — BBH Linge de Maison

**Database Engine:** SQLite (`database/store.db`) with `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, and `PRAGMA busy_timeout = 5000`.  
**Backup Mechanism Verification Status:** `IMPLEMENTED` / `VERIFIED` on an isolated temporary WAL database (`VACUUM INTO` captured uncommitted WAL inserts cleanly with `PRAGMA integrity_check = ok` and `0` foreign key errors). Production scheduling & off-site encrypted storage remain `REQUIRES_USER_ACTION`.

---

## 1. Critical Rule for WAL-Mode SQLite Backups

**NEVER copy `database/store.db` with `cp`, `rsync`, or `tar` while the Node.js server is running.**  
In WAL mode, recent committed orders, stock deductions, and customer updates live inside `database/store.db-wal` before checkpointing. Copying only `store.db` (or copying `store.db` and `-wal` mid-write) risks silent data loss or database corruption.

**Always use SQLite's online transactional snapshot:**
- `VACUUM INTO '/path/to/snapshot.db'` (via Node.js `database.js` or `sqlite3`), **or**
- `sqlite3 /opt/bbh/database/store.db ".backup '/path/to/snapshot.db'"`

---

## 2. Production Daily Backup & Encryption Script (`/opt/bbh/ops/backup-bbh.sh`)

Store encrypted backups outside the web root (e.g., `/var/backups/bbh/` owned by `root`/`bbh`, `chmod 700`) and sync off-server.

```bash
#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/bbh"
BACKUP_DIR="/var/backups/bbh"
DATE_TAG="$(date -u +%Y%m%d-%H%M%S)"
WORK_DIR="$(mktemp -d)"
PASS_FILE="/etc/bbh/backup.passphrase" # chmod 600 root:root (stored separately from DB/repo)

trap 'rm -rf "$WORK_DIR"' EXIT
umask 077
mkdir -p "$BACKUP_DIR"

# 1. Online WAL-consistent SQLite snapshot via Node.js
WORK_DIR="$WORK_DIR" APP_DIR="$APP_DIR" node <<'EOF'
const path = require('node:path');
const { openSqlite } = require(path.join(process.env.APP_DIR, 'database/database'));
const db = openSqlite(path.join(process.env.APP_DIR, 'database/store.db'));
const snap = path.join(process.env.WORK_DIR, 'store-snapshot.db');
db.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
const check = db.prepare('PRAGMA integrity_check').get();
db.close();
if (Object.values(check)[0] !== 'ok') process.exit(2);
EOF

# 2. Verify the standalone snapshot before packaging
WORK_DIR="$WORK_DIR" APP_DIR="$APP_DIR" node <<'EOF'
const path = require('node:path');
const { openSqlite } = require(path.join(process.env.APP_DIR, 'database/database'));
const bkp = openSqlite(path.join(process.env.WORK_DIR, 'store-snapshot.db'));
const integrity = Object.values(bkp.prepare('PRAGMA integrity_check').get())[0];
const fk = bkp.prepare('PRAGMA foreign_key_check').all();
bkp.close();
if (integrity !== 'ok' || fk.length > 0) process.exit(3);
EOF

# 3. Package snapshot + uploaded product/CMS images + non-secret verification metadata
tar -C "$WORK_DIR" -cf "$WORK_DIR/bundle.tar" store-snapshot.db
tar -C "$APP_DIR" -rf "$WORK_DIR/bundle.tar" uploads/products uploads/cms
gzip -9 "$WORK_DIR/bundle.tar"

# 4. Encrypt at rest (AES-256)
OUT_FILE="$BACKUP_DIR/bbh-backup-$DATE_TAG.tar.gz.enc"
openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
  -in "$WORK_DIR/bundle.tar.gz" \
  -out "$OUT_FILE" \
  -pass "file:$PASS_FILE"
chmod 600 "$OUT_FILE"

# 5. Off-site sync (configure rclone / rsync / S3 bucket credentials independently)
# rclone copy "$OUT_FILE" bbh-offsite:bbh-backups/

# 6. Local retention pruning (keep 14 days locally; retain 7 daily / 4 weekly / 6 monthly off-site)
find "$BACKUP_DIR" -type f -name 'bbh-backup-*.tar.gz.enc' -mtime +14 -delete
```

### Recommended Retention Policy

| Tier | Frequency | Retention | Storage Location |
|---|---|---|---|
| **Daily** | Every 24 hours (`02:30 UTC` via cron/systemd timer) | **14 days** locally + **30 days** off-site | `/var/backups/bbh` + encrypted remote storage |
| **Weekly** | Every Sunday snapshot | **8 weeks** | Encrypted remote storage (immutable/versioned if supported) |
| **Monthly** | 1st of each month | **6–12 months** | Encrypted remote storage |

*(Back up `.env` separately inside your team's encrypted password manager/vault, never inside automated DB tarballs uploaded alongside app code.)*

---

## 3. Restoration Procedure (`REQUIRES_USER_ACTION`)

1. **Stop the Node.js application cleanly** before replacing SQLite files:
   ```bash
   sudo systemctl stop bbh
   ```
2. **Preserve current state for forensics** (move broken DB aside rather than deleting immediately):
   ```bash
   mv /opt/bbh/database/store.db /opt/bbh/database/store.db.corrupt.$(date +%s) || true
   rm -f /opt/bbh/database/store.db-wal /opt/bbh/database/store.db-shm
   ```
3. **Decrypt and inspect into a temporary staging folder first:**
   ```bash
   RESTORE_TMP="$(mktemp -d)"
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
     -in /var/backups/bbh/bbh-backup-YYYYMMDD-HHMMSS.tar.gz.enc \
     -out "$RESTORE_TMP/bundle.tar.gz" \
     -pass file:/etc/bbh/backup.passphrase
   tar -xzf "$RESTORE_TMP/bundle.tar.gz" -C "$RESTORE_TMP"
   ```
4. **Verify snapshot integrity (`PRAGMA integrity_check` = `ok`):**
   ```bash
   sqlite3 "$RESTORE_TMP/store-snapshot.db" "PRAGMA integrity_check;"
   ```
5. **Restore files and permissions:**
   ```bash
   install -o bbh -g bbh -m 600 "$RESTORE_TMP/store-snapshot.db" /opt/bbh/database/store.db
   rsync -a "$RESTORE_TMP/uploads/" /opt/bbh/uploads/
   chown -R bbh:bbh /opt/bbh/uploads
   rm -rf "$RESTORE_TMP"
   ```
6. **Start service and run read-only smoke verification:**
   ```bash
   sudo systemctl start bbh
   curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/products
   ```

---

## 4. Periodic Non-Destructive Restore Drill (`REQUIRES_USER_ACTION`)

Run monthly (or automatically via CI/staging cron) into an **isolated temporary directory** — never against the live production `store.db`:
- Decrypt latest off-site archive into `/tmp/bbh-drill-XXXX`.
- Run `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
- Boot `DB_PATH=/tmp/bbh-drill-XXXX/store-snapshot.db PORT=3999 node src/server.js`, verify `GET /api/products` and `GET /api/content/public`, stop test process, and delete `/tmp/bbh-drill-XXXX`.
- Alert operator immediately if backup age exceeds 26 hours or drill fails.

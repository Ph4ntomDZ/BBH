# BBH – Encrypted Backup & Restore Plan

**Status:** `VERIFIED` (Isolated `VACUUM INTO` Restore Drill Passed Locally) / `NOT IMPLEMENTED` (Production Cron & Off-Site Storage Await Live Host)

## 1. Backup Scope & WAL Safety
- **Targets:** SQLite database (`database/store.db` via `node:sqlite` `VACUUM INTO`, decoupled from web `.env` validation and capturing uncommitted `-wal` data safely), existing `uploads/products/`, existing `uploads/cms/`, and non-secret structure reference (`package.json`, `.env.production.example`). Store `.env` and the **`age` private identity key** separately offline in an encrypted team vault — **never** on `/var/backups/bbh` or next to backup archives.
- **Script:** [deploy/backup-bbh.sh](file:///c:/Users/PC/Desktop/mehdi/deploy/backup-bbh.sh) executes `VACUUM INTO`, checks `PRAGMA integrity_check` & `PRAGMA foreign_key_check`, archives existing `uploads/` subdirectories, encrypts with authenticated encryption (`age -R /etc/bbh/backup.age.pub`, X25519 + ChaCha20-Poly1305 AEAD), restricts permissions (`umask 077`, `chmod 600`), requires `rclone copy` off-site upload to succeed before pruning (unless `ALLOW_LOCAL_ONLY=1` for staging), and prunes snapshots `> 14` days only beyond the newest `7` retained local backups (`MIN_KEEP_BACKUPS=7`).
- **Targets:** **RPO:** `<= 24 hours` (daily cron at `02:30 UTC`, optionally `*/6h` if high order volume). **RTO:** `<= 30 minutes`.
- **Retention:** `14` daily local (minimum `7` snapshots always preserved locally), `30` daily / `8` weekly / `6–12` monthly encrypted off-site.

## 2. Isolated Restore Verification Evidence (Executed Locally)
Using a non-destructive `VACUUM INTO` snapshot of `database/store.db` in `os.tmpdir()` (zero edits to production DB):
- `PRAGMA integrity_check`: `ok`
- `PRAGMA foreign_key_check`: `[]` (`0` errors)
- `products` readable: `10` rows; `orders` readable: `1` row
- Referenced `/uploads/*` & `/images/*` local files present: `0` missing files

## 3. Restoration Procedure (Production Host)
1. Stop service: `sudo systemctl stop bbh`
2. Preserve failed DB for forensics (`mv /opt/bbh/database/store.db /opt/bbh/database/store.db.corrupt.$(date +%s)`, remove `-wal`/`-shm`).
3. Decrypt and verify backup inside an isolated temp directory (never on live DB path):
   ```bash
   RESTORE_DIR="$(mktemp -d)"
   age -d -i /path/to/offline-backup.age.key -o "$RESTORE_DIR/bundle.tar.gz" /var/backups/bbh/bbh-backup-YYYYMMDD-HHMMSS.tar.gz.age
   mkdir -p "$RESTORE_DIR/extracted"
   tar -xzf "$RESTORE_DIR/bundle.tar.gz" -C "$RESTORE_DIR/extracted"
   RESTORE_DB="$RESTORE_DIR/extracted/store-snapshot.db" node -e "
     const { DatabaseSync } = require('node:sqlite');
     const db = new DatabaseSync(process.env.RESTORE_DB, { readOnly: true });
     const ok = Object.values(db.prepare('PRAGMA integrity_check').get())[0];
     const fk = db.prepare('PRAGMA foreign_key_check').all();
     db.close();
     if (ok !== 'ok' || fk.length) process.exit(1);
     console.log('RESTORE_DB_OK');
   "
   ```
4. Install `extracted/store-snapshot.db` -> `/opt/bbh/database/store.db` (`sudo chown bbh:bbh /opt/bbh/database/store.db && sudo chmod 600 /opt/bbh/database/store.db`), sync `uploads/` (`sudo chown -R bbh:bbh /opt/bbh/uploads`), then remove `$RESTORE_DIR`.
5. Start `sudo systemctl start bbh` and run smoke verification (`GET /api/products`, `GET /api/content/public`).
*(Schedule monthly automated isolated restore drills in `/tmp/bbh-drill-*`, never touching live `store.db`.)*

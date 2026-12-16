const fs = require('node:fs');
const path = require('node:path');
const { DB_PATH } = require('../src/config');

let dbInstance = null;

function tightenDbPermissions(dbFile) {
  if (!dbFile || dbFile === ':memory:') return;
  for (const suffix of ['', '-wal', '-shm']) {
    const f = dbFile + suffix;
    try {
      if (fs.existsSync(f)) fs.chmodSync(f, 0o600);
    } catch {
      // Ignore on filesystems without POSIX permissions
    }
  }
}

function openSqlite(dbFile) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  let db;
  try {
    const Database = require('better-sqlite3');
    db = new Database(dbFile);
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.immediateTransaction = (fn) => db.transaction(fn).immediate;
  } catch (err) {
    // Fallback to Node.js native node:sqlite (Node >= 22.5) if native build tools are missing
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(dbFile);
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    raw.pragma = (str) => raw.exec(`PRAGMA ${str};`);
    raw.transaction = (fn) => {
      return (...args) => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = fn(...args);
          raw.exec('COMMIT');
          return result;
        } catch (e) {
          try { raw.exec('ROLLBACK'); } catch {}
          throw e;
        }
      };
    };
    raw.immediateTransaction = raw.transaction;
    db = raw;
  }
  tightenDbPermissions(dbFile);
  return db;
}

function getDb() {
  if (!dbInstance) {
    dbInstance = openSqlite(DB_PATH);
  }
  return dbInstance;
}

function initSchema(db = getDb()) {
  const schemaPath = path.resolve(__dirname, '..', 'database', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(sql);
  return db;
}

function closeDb() {
  if (dbInstance) {
    try {
      dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // Ignore checkpoint errors during shutdown
    }
    dbInstance.close();
    dbInstance = null;
  }
}

module.exports = {
  getDb,
  openSqlite,
  initSchema,
  closeDb,
};

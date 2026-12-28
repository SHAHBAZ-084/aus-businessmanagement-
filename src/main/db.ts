import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { seedFirstRunDefaults } from '../seed/defaults';
import { ensurePayrollDefaults } from '../seed/payrollDefaults';
import { logDbError, mapSqliteError } from './db/log';
import {
  getDataDir,
  getDbPath,
  getFilesDir,
  getMigrationsDir,
  getSubFilesDir,
} from './db/paths';

export {
  getDataDir,
  getDbPath,
  getFilesDir,
  getMigrationsDir,
  getSubFilesDir,
} from './db/paths';
export { mapSqliteError, logDbError } from './db/log';

let dbInstance: Database.Database | null = null;
let optimizeTimer: ReturnType<typeof setInterval> | null = null;
const OPTIMIZE_MS = 3 * 60 * 60 * 1000; // every 3 hours

export function applyConnectionPragmas(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -20000');
  db.pragma('wal_autocheckpoint = 1000');
}

/** Open a read-only connection (for workers / long reports). Caller must close it. */
export function openReadonlyDatabase(dbPath = getDbPath()): Database.Database {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -20000');
  return db;
}

export function initDatabase(): Database.Database {
  if (dbInstance) return dbInstance;
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'files', 'logos'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'files', 'templates'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'files', 'attachments'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'files', 'photos'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'migration-backups'), { recursive: true });

  const dbPath = getDbPath();
  const db = new Database(dbPath);
  applyConnectionPragmas(db);

  runMigrations(db);
  seedFirstRunDefaults(db);
  ensurePayrollDefaults(db);

  dbInstance = db;
  startOptimizeTimer();
  return db;
}

export function getDb(): Database.Database {
  if (!dbInstance) return initDatabase();
  return dbInstance;
}

export function runOptimize(db: Database.Database = getDb()): void {
  try {
    db.pragma('optimize');
  } catch (err) {
    logDbError('optimize', err);
  }
}

function startOptimizeTimer(): void {
  if (optimizeTimer) return;
  optimizeTimer = setInterval(() => {
    if (dbInstance) runOptimize(dbInstance);
  }, OPTIMIZE_MS);
  // Don't keep the process alive solely for this timer
  if (typeof optimizeTimer === 'object' && 'unref' in optimizeTimer) {
    (optimizeTimer as NodeJS.Timeout).unref?.();
  }
}

export function closeDb(): void {
  if (optimizeTimer) {
    clearInterval(optimizeTimer);
    optimizeTimer = null;
  }
  if (dbInstance) {
    try {
      runOptimize(dbInstance);
      dbInstance.pragma('wal_checkpoint(TRUNCATE)');
    } catch (err) {
      logDbError('closeDb', err);
    }
    dbInstance.close();
    dbInstance = null;
  }
}

export function integrityCheck(db: Database.Database = getDb()): {
  ok: boolean;
  detail: string;
} {
  const row = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
  const detail = row.map((r) => r.integrity_check).join('; ');
  return { ok: detail === 'ok', detail };
}

export function runMigrations(db: Database.Database): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (datetime('now'))
     );`
  );
  const migDir = getMigrationsDir();
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const applied = new Set(
    (db.prepare('SELECT name FROM _migrations').all() as Array<{ name: string }>).map(
      (r) => r.name
    )
  );

  for (const file of files) {
    if (applied.has(file)) continue;

    // Safety copy of data.db before applying a pending migration.
    // A failed copy stops the migration so the database is not changed without a backup.
    const dbPath = getDbPath();
    if (fs.existsSync(dbPath)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.join(
        getDataDir(),
        'migration-backups',
        `pre-${file}-${stamp}.db`
      );
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        fs.copyFileSync(dbPath, backupPath);
        if (!fs.existsSync(backupPath) || fs.statSync(backupPath).size <= 0) {
          throw new Error('Migration backup was not written');
        }
      } catch (err) {
        logDbError(`migration-backup:${file}`, err);
        throw new Error(`Migration ${file} stopped because the database backup failed`);
      }
    }

    const sql = fs.readFileSync(path.join(migDir, file), 'utf-8');
    // PRAGMA foreign_keys cannot change inside a transaction. Rebuilds that DROP a
    // parent table must run with foreign keys off, or child rows are deleted.
    db.pragma('foreign_keys = OFF');
    const apply = db.transaction(() => {
      db.exec(sql);
      const broken = db.pragma('foreign_key_check') as unknown[];
      if (broken.length) {
        throw new Error(`Foreign key check failed after ${file}`);
      }
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
    });
    try {
      apply.immediate();
    } catch (err) {
      logDbError(`migration:${file}`, err);
      throw new Error(`Migration ${file} failed: ${mapSqliteError(err)}`);
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
}

/** Run a write that must be atomic; maps SQLITE_BUSY / CONSTRAINT to friendly errors. */
export function withImmediateTransaction<T>(
  fn: (db: Database.Database) => T,
  db: Database.Database = getDb()
): T {
  try {
    return db.transaction(() => fn(db)).immediate();
  } catch (err) {
    logDbError('transaction', err);
    throw Object.assign(new Error(mapSqliteError(err)), {
      cause: err,
      sqliteMapped: true,
    });
  }
}

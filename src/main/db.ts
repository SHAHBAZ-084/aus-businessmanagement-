import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { seedFirstRunDefaults } from '../seed/defaults';

let dbInstance: Database.Database | null = null;

export function getDataDir(): string {
  if (process.env.PBM_DATA_DIR) {
    return process.env.PBM_DATA_DIR;
  }
  const appData =
    app?.getPath('appData') ||
    process.env.APPDATA ||
    path.join(process.env.USERPROFILE || process.cwd(), 'AppData', 'Roaming');
  return path.join(appData, 'CityNestBusinessManager');
}

export function getFilesDir(): string {
  return path.join(getDataDir(), 'files');
}

export function getSubFilesDir(sub: 'logos' | 'templates' | 'attachments' | 'photos'): string {
  const dir = path.join(getFilesDir(), sub);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDbPath(): string {
  return path.join(getDataDir(), 'data.db');
}

export function getMigrationsDir(): string {
  const candidates = [
    path.join(process.cwd(), 'migrations'),
    path.join(__dirname, '..', '..', '..', 'migrations'),
    path.join(process.resourcesPath || '', 'migrations'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error('Migrations folder not found');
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

  const dbPath = getDbPath();
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  runMigrations(db);
  seedFirstRunDefaults(db);

  dbInstance = db;
  return db;
}

export function getDb(): Database.Database {
  if (!dbInstance) return initDatabase();
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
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
    (db.prepare('SELECT name FROM _migrations').all() as Array<{ name: string }>).map((r) => r.name)
  );
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migDir, file), 'utf-8');
    db.exec(sql);
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }
}

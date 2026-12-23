import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

/**
 * Standalone test DB (no Electron). Mirrors production pragmas + migrations.
 */
export function createTestDb(label = 'pbm'): {
  db: Database.Database;
  dir: string;
  dbPath: string;
  close: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`));
  const dbPath = path.join(dir, 'data.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -20000');
  db.pragma('wal_autocheckpoint = 1000');

  db.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (datetime('now'))
     );`
  );

  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), 'utf-8');
    // Match production: foreign keys stay off while a migration rebuilds a table.
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(sql);
        const broken = db.pragma('foreign_key_check') as unknown[];
        if (broken.length) {
          throw new Error(`Foreign key check failed after ${file}`);
        }
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
      }).immediate();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  // Minimal seed so FK parents exist
  db.prepare(
    `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
     VALUES (1, 'Test Biz', 'Test Biz Pty', 1, 'Blue', 0)`
  ).run();
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)`
  ).run('next_job_no', JSON.stringify(1001));
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)`
  ).run('next_bill_no', JSON.stringify(1001));
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)`
  ).run('next_task_no', JSON.stringify(201));
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)`
  ).run('next_audit_no', JSON.stringify(1700));
  db.prepare(
    `INSERT INTO tax_codes (name, rate_pct, applies_to, active) VALUES ('GST', 10, 'both', 1)`
  ).run();
  db.prepare(
    `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
     VALUES ('CLI0001', 1, 'Client', 'Harbour Realty', 'Harbour', 'Realty')`
  ).run();
  db.prepare(
    `INSERT INTO properties (business_id, owner_contact_id, address, building_name)
     VALUES (1, 1, '1 Test St', 'Test Building')`
  ).run();

  return {
    db,
    dir,
    dbPath,
    close: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function explainPlan(
  db: Database.Database,
  sql: string,
  params: unknown[] = []
): string {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{
    detail: string;
  }>;
  return rows.map((r) => r.detail).join('\n');
}

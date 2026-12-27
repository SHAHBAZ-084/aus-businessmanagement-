import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

function migrationFiles(): string[] {
  return fs
    .readdirSync(path.join(process.cwd(), 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

function applyMigration(db: Database.Database, file: string): void {
  const sql = fs.readFileSync(path.join(process.cwd(), 'migrations', file), 'utf-8');
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(sql);
      const broken = db.pragma('foreign_key_check') as unknown[];
      if (broken.length) throw new Error(`Foreign key check failed after ${file}`);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
    }).immediate();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

function openThrough(lastFile: string): { db: Database.Database; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-mig027-'));
  const db = new Database(path.join(dir, 'data.db'));
  db.pragma('foreign_keys = ON');
  db.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (datetime('now'))
     );`
  );
  for (const file of migrationFiles()) {
    applyMigration(db, file);
    if (file === lastFile) break;
  }
  return { db, dir };
}

function counts(db: Database.Database) {
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    jobs: n('SELECT COUNT(*) AS n FROM jobs'),
    photos: n('SELECT COUNT(*) AS n FROM job_photos'),
    tasks: n('SELECT COUNT(*) AS n FROM tasks'),
    linkedPhotos: n('SELECT COUNT(*) AS n FROM job_photos jp JOIN jobs j ON j.job_no = jp.job_no'),
  };
}

describe('migration 027 optional job property/client', () => {
  it('keeps jobs, photos, and links; allows null property_id', () => {
    const { db, dir } = openThrough('026_chart_account_preset_prices.sql');
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, abn, address, color_name, sort)
       VALUES (1, 'Test Biz', 'Test Biz', '', '', 'Blue', 0)`
    ).run();
    db.prepare(
      `INSERT INTO contacts (id, folio_code, business_id, type, name)
       VALUES (1, 'C0001', 1, 'Client', 'Client One'),
              (2, 'E0001', 1, 'Employee', 'Worker One')`
    ).run();
    db.prepare(
      `INSERT INTO properties (id, business_id, owner_contact_id, address)
       VALUES (1, 1, 1, '1 Test St')`
    ).run();
    db.prepare(
      `INSERT INTO jobs
       (job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
        due_date, due_time, priority, status, quote_total_cents, reported_by, access, template_name)
       VALUES
       (11, 1, 'Leaking tap', '', 1, 1, NULL, '2026-12-20', '', 'High', 0, 0, 'Client', 'Key held', '')`
    ).run();
    db.prepare(`INSERT INTO job_photos (job_no, file_path) VALUES (11, 'jobs/11/before.jpg')`).run();

    const before = counts(db);
    expect(db.pragma('foreign_key_check')).toEqual([]);

    applyMigration(db, '027_jobs_optional_property_client.sql');

    expect(counts(db)).toEqual(before);
    expect(db.pragma('foreign_key_check')).toEqual([]);

    const info = db.prepare('PRAGMA table_info(jobs)').all() as Array<{
      name: string;
      notnull: number;
    }>;
    expect(info.find((c) => c.name === 'property_id')?.notnull).toBe(0);
    expect(info.find((c) => c.name === 'client_id')?.notnull).toBe(0);

    db.prepare(
      `INSERT INTO jobs
       (job_no, business_id, summary, description, property_id, client_id, status)
       VALUES (12, 1, 'No address', '', NULL, NULL, 0)`
    ).run();
    const blank = db.prepare('SELECT property_id, client_id FROM jobs WHERE job_no = 12').get() as {
      property_id: number | null;
      client_id: number | null;
    };
    expect(blank.property_id).toBeNull();
    expect(blank.client_id).toBeNull();

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
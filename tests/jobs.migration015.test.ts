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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-mig-'));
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
    bills: n('SELECT COUNT(*) AS n FROM bills'),
    invoices: n('SELECT COUNT(*) AS n FROM invoices'),
    presets: n('SELECT COUNT(*) AS n FROM preset_templates'),
    linkedTasks: n('SELECT COUNT(*) AS n FROM tasks WHERE job_no IS NOT NULL'),
    linkedBills: n('SELECT COUNT(*) AS n FROM bills WHERE job_no IS NOT NULL'),
    linkedInvoices: n('SELECT COUNT(*) AS n FROM invoices WHERE job_no IS NOT NULL'),
  };
}

describe('migration 015 jobs workflow', () => {
  it('keeps jobs, photos, tasks, and bill links on a database that already has data', () => {
    const { db, dir } = openThrough('014_invoice_amount_paid.sql');
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, abn, address, color_name, sort)
       VALUES (1, 'Test Biz', 'Test Biz', '', '', 'Blue', 0)`
    ).run();
    db.prepare(
      `INSERT INTO contacts (id, folio_code, business_id, type, name)
       VALUES (1, 'C0001', 1, 'Client', 'Client One'),
              (2, 'E0001', 1, 'Employee', 'Worker One'),
              (3, 'S0001', 1, 'Contractor', 'Fixer One')`
    ).run();
    db.prepare(
      `INSERT INTO properties (id, business_id, owner_contact_id, address)
       VALUES (1, 1, 1, '1 Test St')`
    ).run();
    db.prepare(
      `INSERT INTO jobs
       (job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
        due_date, priority, status, quote_total_cents, reported_by, access, template_name)
       VALUES
       (11, 1, 'Leaking tap', 'Kitchen', 1, 1, NULL, '2026-12-20', 'High', 0, 0, 'Client', 'Key held', 'Tap'),
       (12, 1, 'Paint hall', '', 1, 1, 2, '2026-12-21', 'Medium', 3, 11000, 'Owner', 'Client', ''),
       (13, 1, 'Closed roof', '', 1, 1, 3, '2026-12-10', 'Low', 5, 22000, 'Staff', 'Tenant', '')`
    ).run();
    db.prepare(`INSERT INTO job_photos (job_no, file_path) VALUES (12, 'jobs/12/before.jpg')`).run();
    db.prepare(
      `INSERT INTO tasks
       (task_no, business_id, summary, property_id, contact_id, assignee_contact_id, due_date, status, priority, job_no)
       VALUES (201, 1, 'Job #12: Paint hall', 1, 1, 2, '2026-12-21', 0, 'Medium', 12)`
    ).run();
    db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, property_id, created_date, due_date, details, job_no, total_cents)
       VALUES (301, 1, 3, 1, '2026-12-21', '2026-12-28', 'Paint', 12, 5000)`
    ).run();
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, issue_date, due_date, is_draft, job_no, total_cents)
       VALUES (1, '00001001', 1, 1, '2026-12-22', '2026-12-30', 0, 13, 22000)`
    ).run();
    db.prepare(
      `INSERT INTO preset_templates (business_id, kind, name, payload_json)
       VALUES (1, 'job', 'Old tap preset', '{"summary":"Leaking tap","property_id":1}')`
    ).run();

    const before = counts(db);
    const beforeJob = db.prepare('SELECT summary, status, due_date, quote_total_cents FROM jobs WHERE job_no = 12').get();
    expect(db.pragma('foreign_key_check')).toEqual([]);

    applyMigration(db, '015_jobs_workflow.sql');

    expect(counts(db)).toEqual(before);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(
      db.prepare('SELECT summary, status, due_date, quote_total_cents FROM jobs WHERE job_no = 12').get()
    ).toEqual(beforeJob);
    expect(
      db.prepare('SELECT quote_needed, estimated_hours, start_date, cancel_reason FROM jobs WHERE job_no = 11').get()
    ).toEqual({
      quote_needed: 1,
      estimated_hours: 0,
      start_date: null,
      cancel_reason: '',
    });
    expect(db.prepare('SELECT kind, file_path FROM job_photos WHERE job_no = 12').get()).toEqual({
      kind: 'before',
      file_path: 'jobs/12/before.jpg',
    });
    expect(db.prepare('SELECT job_no FROM tasks WHERE task_no = 201').get()).toEqual({ job_no: 12 });
    expect(db.prepare('SELECT job_no FROM bills WHERE bill_no = 301').get()).toEqual({ job_no: 12 });
    expect(db.prepare('SELECT job_no FROM invoices WHERE number = ?').get('00001001')).toEqual({
      job_no: 13,
    });
    expect(
      db.prepare(`SELECT name, payload_json, archived FROM preset_templates WHERE name = 'Old tap preset'`).get()
    ).toEqual({
      name: 'Old tap preset',
      payload_json: '{"summary":"Leaking tap","property_id":1}',
      archived: 0,
    });

    db.prepare('UPDATE jobs SET status = 6 WHERE job_no = 11').run();
    db.prepare('UPDATE jobs SET status = 7 WHERE job_no = 12').run();
    expect(() => db.prepare('UPDATE jobs SET status = 8 WHERE job_no = 13').run()).toThrow();

    const fts = db
      .prepare(`SELECT rowid FROM search_fts_jobs WHERE search_fts_jobs MATCH 'Paint'`)
      .all() as Array<{ rowid: number }>;
    expect(fts.some((r) => r.rowid === 12)).toBe(true);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

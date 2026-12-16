import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { listJobs, listJobsPage } from '../src/main/services/jobs';

function openMigratedDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = OFF');
  const migDir = path.join(__dirname, '..', 'migrations');
  for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migDir, file), 'utf-8'));
  }
  db.prepare(
    `INSERT INTO businesses (id, name, legal_name, abn, address, color_name, sort)
     VALUES (1, 'Test Biz', 'Test Biz', '', '', 'Blue', 0)`
  ).run();
  db.prepare(
    `INSERT INTO contacts (id, folio_code, business_id, type, name)
     VALUES (1, 'C0001', 1, 'Client', 'Client One')`
  ).run();
  db.prepare(
    `INSERT INTO properties (id, business_id, owner_contact_id, address)
     VALUES (1, 1, 1, '1 Test St')`
  ).run();
  db.prepare(
    `INSERT INTO jobs (job_no, business_id, summary, property_id, client_id, status, priority, due_date)
     VALUES (1, 1, 'Fix tap', 1, 1, 0, 'Medium', '2026-12-20')`
  ).run();
  return db;
}

describe('jobs list', () => {
  it('lists jobs using created_at AS created_date (no crash)', () => {
    const db = openMigratedDb();
    const rows = listJobs(1, db);
    expect(rows).toHaveLength(1);
    expect(rows[0].job_no).toBe(1);
    expect(rows[0].summary).toBe('Fix tap');
    expect(rows[0].created_at).toBeTruthy();
    const page = listJobsPage(1, { limit: 50 }, db);
    expect(page.rows).toHaveLength(1);
    db.close();
  });
});

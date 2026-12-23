import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

describe('migrations', () => {
  it('applies 001–003 transactionally on a fresh DB', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-ok-'));
    const dbPath = path.join(dir, 'data.db');
    const db = new Database(dbPath);
    db.pragma('foreign_keys = ON');
    db.exec(
      `CREATE TABLE IF NOT EXISTS _migrations (
         name TEXT PRIMARY KEY,
         applied_at TEXT NOT NULL DEFAULT (datetime('now'))
       );`
    );
    const migDir = path.join(process.cwd(), 'migrations');
    for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = fs.readFileSync(path.join(migDir, file), 'utf-8');
      db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
      }).immediate();
    }
    const applied = db.prepare('SELECT name FROM _migrations ORDER BY name').all() as Array<{
      name: string;
    }>;
    const names = applied.map((a) => a.name);
    expect(names[0]).toBe('001_init.sql');
    expect(names).toContain('005_invoice_category.sql');
    expect(names).toContain('006_fk_indexes.sql');
    expect(names).toContain('015_jobs_workflow.sql');
    expect(names[names.length - 1].localeCompare('006_fk_indexes.sql')).toBeGreaterThanOrEqual(0);

    const idx = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'`)
      .all() as Array<{ name: string }>;
    expect(idx.some((i) => i.name === 'idx_invoice_lines_invoice')).toBe(true);
    expect(idx.some((i) => i.name === 'idx_invoices_unpaid_issued')).toBe(true);

    const legacyFts = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='search_fts'`)
      .get();
    expect(legacyFts).toBeFalsy();
    const ftsContacts = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='search_fts_contacts'`
      )
      .get();
    expect(ftsContacts).toBeTruthy();

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('rolls back a broken migration (no partial apply)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-bad-'));
    const dbPath = path.join(dir, 'data.db');
    const db = new Database(dbPath);
    db.exec(
      `CREATE TABLE IF NOT EXISTS _migrations (
         name TEXT PRIMARY KEY,
         applied_at TEXT NOT NULL DEFAULT (datetime('now'))
       );`
    );
    // Apply 001 only
    const init = fs.readFileSync(path.join(process.cwd(), 'migrations', '001_init.sql'), 'utf-8');
    db.transaction(() => {
      db.exec(init);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run('001_init.sql');
    }).immediate();

    expect(() => {
      db.transaction(() => {
        db.exec(`CREATE INDEX IF NOT EXISTS idx_ok ON contacts(business_id);`);
        db.exec(`THIS IS NOT VALID SQL`);
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run('999_broken.sql');
      }).immediate();
    }).toThrow();

    const applied = db.prepare('SELECT name FROM _migrations').all() as Array<{ name: string }>;
    expect(applied.map((a) => a.name)).toEqual(['001_init.sql']);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

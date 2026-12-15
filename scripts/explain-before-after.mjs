import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-'));
const db = new Database(path.join(dir, 't.db'));
db.pragma('foreign_keys=ON');
const mig = path.join(process.cwd(), 'migrations');

db.exec(
  `CREATE TABLE IF NOT EXISTS _migrations (
     name TEXT PRIMARY KEY,
     applied_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`
);

function run(name) {
  const sql = fs.readFileSync(path.join(mig, name), 'utf8');
  db.transaction(() => {
    db.exec(sql);
    db.prepare('INSERT INTO _migrations(name) VALUES(?)').run(name);
  }).immediate();
}

function plan(label, sql, params) {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params);
  console.log(`\n=== ${label} ===`);
  rows.forEach((r) => console.log(r.detail));
}

run('001_init.sql');

const qContact =
  'SELECT c.id FROM contacts c WHERE c.business_id = ? AND c.archived = 0 ORDER BY c.id ASC LIMIT 51';
const qInv =
  'SELECT i.id FROM invoices i WHERE i.business_id = ? ORDER BY i.issue_date DESC, i.id DESC LIMIT 51';
const qTxn =
  'SELECT t.audit_no FROM transactions t WHERE t.business_id = ? ORDER BY t.date DESC, t.audit_no DESC LIMIT 51';
const qLines = 'SELECT id FROM invoice_lines WHERE invoice_id = ?';
const qUnpaid =
  'SELECT i.id FROM invoices i WHERE i.business_id = ? AND i.paid_date IS NULL AND i.is_draft = 0 ORDER BY i.due_date, i.id LIMIT 51';

plan('BEFORE indexes: contacts', qContact, [1]);
plan('BEFORE indexes: invoices', qInv, [1]);
plan('BEFORE indexes: transactions', qTxn, [1]);
plan('BEFORE indexes: invoice_lines', qLines, [1]);
plan('BEFORE indexes: unpaid invoices', qUnpaid, [1]);

run('002_performance.sql');

plan('AFTER indexes: contacts', qContact, [1]);
plan('AFTER indexes: invoices', qInv, [1]);
plan('AFTER indexes: transactions', qTxn, [1]);
plan('AFTER indexes: invoice_lines', qLines, [1]);
plan('AFTER indexes: unpaid invoices', qUnpaid, [1]);

db.close();
fs.rmSync(dir, { recursive: true, force: true });

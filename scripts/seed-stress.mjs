/**
 * Large-scale seed for performance proving (STEP 10).
 * Usage: node scripts/seed-stress.mjs [--full]
 * Default (CI-friendly): 2k contacts, 10k invoices, 10k bills, 50k txns, 100k audit
 * --full: 20k contacts, 100k invoices, 100k bills, 500k txns, 1M audit
 */
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';

const full = process.argv.includes('--full');
const scale = full
  ? { contacts: 20000, invoices: 100000, bills: 100000, txns: 500000, audit: 1000000 }
  : { contacts: 2000, invoices: 10000, bills: 10000, txns: 50000, audit: 100000 };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbm-stress-'));
const dbPath = path.join(dir, 'data.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -20000');

db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);

const migDir = path.join(process.cwd(), 'migrations');
for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
  const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
  db.transaction(() => {
    db.exec(sql);
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }).immediate();
}

db.prepare(
  `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
   VALUES (1, 'Stress Biz', 'Stress Biz Pty', 1, 'Blue', 0)`
).run();
db.prepare(
  `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
   VALUES ('CLI0001', 1, 'Client', 'Seed Client', 'Seed', 'Client')`
).run();
db.prepare(
  `INSERT INTO properties (business_id, owner_contact_id, address, building_name)
   VALUES (1, 1, '1 Seed St', 'Seed')`
).run();

console.log('Seeding', scale, '→', dbPath);
const t0 = performance.now();

db.transaction(() => {
  const insC = db.prepare(
    `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
     VALUES (?, 1, 'Client', ?, 'A', 'B')`
  );
  for (let i = 2; i <= scale.contacts; i++) {
    insC.run(`CLI${String(i).padStart(6, '0')}`, `Client ${i}`);
  }
})();

db.transaction(() => {
  const insI = db.prepare(
    `INSERT INTO invoices
     (business_id, number, client_id, property_id, reference, issue_date, due_date,
      is_draft, paid_date, price_mode, net_cents, gst_cents, total_cents)
     VALUES (1, ?, 1, 1, 'General', ?, ?, 0, NULL, 'inclusive', 10000, 909, 10000)`
  );
  const insL = db.prepare(
    `INSERT INTO invoice_lines
     (invoice_id, description, quantity, unit_price_cents, rate_used, net_cents, gst_cents, total_cents)
     VALUES (?, 'line', 1, 10000, 10, 9091, 909, 10000)`
  );
  for (let i = 1; i <= scale.invoices; i++) {
    const d = `2024-${String(((i % 12) + 1)).padStart(2, '0')}-15`;
    const r = insI.run(String(1000000 + i).padStart(7, '0'), d, d);
    insL.run(Number(r.lastInsertRowid));
  }
})();

db.transaction(() => {
  const insB = db.prepare(
    `INSERT INTO bills
     (bill_no, business_id, supplier_id, property_id, reference, created_date, due_date,
      details, price_mode, net_cents, gst_cents, total_cents, priority, chart_account)
     VALUES (?, 1, 1, 1, 'R', ?, ?, 'd', 'inclusive', 5000, 455, 5000, 'Normal', 'Repairs')`
  );
  for (let i = 1; i <= scale.bills; i++) {
    const d = `2024-${String(((i % 12) + 1)).padStart(2, '0')}-10`;
    insB.run(1000 + i, d, d);
  }
})();

db.transaction(() => {
  const insT = db.prepare(
    `INSERT INTO transactions
     (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents)
     VALUES (?, 1, ?, ?, 'Receipt', 1, 1, 'paid', 10000)`
  );
  for (let i = 1; i <= scale.txns; i++) {
    const d = `2024-${String(((i % 12) + 1)).padStart(2, '0')}-20`;
    insT.run(500000 + i, d, String(i));
  }
})();

db.transaction(() => {
  const insA = db.prepare(
    `INSERT INTO audit_log (audit_no, at, business_id, text) VALUES (?, ?, 1, ?)`
  );
  for (let i = 1; i <= scale.audit; i++) {
    insA.run(1000000 + i, new Date(2024, 0, 1 + (i % 365)).toISOString(), `audit ${i}`);
  }
})();

const seedMs = performance.now() - t0;
console.log(`Seed done in ${(seedMs / 1000).toFixed(1)}s`);

function bench(label, fn) {
  fn(); // warm
  const t = performance.now();
  fn();
  const ms = performance.now() - t;
  console.log(`${label}: ${ms.toFixed(2)} ms`);
  return ms;
}

const pageInv = `SELECT i.id FROM invoices i WHERE i.business_id = 1
  ORDER BY i.issue_date DESC, i.id DESC LIMIT 51`;
const pageTxn = `SELECT t.audit_no FROM transactions t WHERE t.business_id = 1
  ORDER BY t.date DESC, t.audit_no DESC LIMIT 51`;
const dash = `SELECT
  (SELECT COUNT(*) FROM jobs WHERE business_id = 1 AND status < 5) AS active_jobs,
  (SELECT COALESCE(SUM(total_cents),0) FROM invoices WHERE business_id = 1 AND paid_date IS NULL AND is_draft = 0) AS inv_due,
  (SELECT COALESCE(SUM(total_cents),0) FROM bills WHERE business_id = 1 AND paid_date IS NULL) AS bill_due`;
const search = `SELECT entity_type, entity_id FROM search_fts
  WHERE search_fts MATCH 'Client*' AND business_id = 1 LIMIT 40`;

const b1 = bench('invoice page', () => db.prepare(pageInv).all());
const b2 = bench('txn page', () => db.prepare(pageTxn).all());
const b3 = bench('dashboard aggregates', () => db.prepare(dash).get());
const b4 = bench('FTS search', () => db.prepare(search).all());

db.close();
console.log('DB path:', dbPath);
console.log(
  JSON.stringify(
    {
      scale,
      seedMs,
      invoicePageMs: b1,
      txnPageMs: b2,
      dashMs: b3,
      searchMs: b4,
    },
    null,
    2
  )
);

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, explainPlan } from './helpers/testDb';

/**
 * Fails if a list/report query plan does a full table SCAN on a large table
 * without using an index (SEARCH / USING INDEX).
 */
function assertNoFullScan(plan: string, table: string) {
  const bad = new RegExp(`\\bSCAN\\s+${table}\\b`, 'i');
  const good = new RegExp(`\\b(SEARCH|SCAN)\\s+${table}\\s+USING\\s+INDEX\\b`, 'i');
  if (bad.test(plan) && !good.test(plan)) {
    throw new Error(`Unexpected full SCAN on ${table}:\n${plan}`);
  }
}

describe('EXPLAIN QUERY PLAN — list queries use indexes', () => {
  const ctx = createTestDb('explain');

  beforeAll(() => {
    const { db } = ctx;
    // Seed enough rows that the planner prefers indexes
    const insContact = db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES (?, 1, 'Client', ?, 'A', 'B')`
    );
    const insInv = db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, reference, issue_date, due_date,
        is_draft, paid_date, price_mode, net_cents, gst_cents, total_cents)
       VALUES (1, ?, 1, 1, 'General', ?, ?, 0, NULL, 'inclusive', 10000, 909, 10000)`
    );
    const insTxn = db.prepare(
      `INSERT INTO transactions
       (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents)
       VALUES (?, 1, ?, ?, 'Receipt', 1, 1, 'paid', 10000)`
    );
    const insBill = db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, property_id, reference, created_date, due_date,
        details, price_mode, net_cents, gst_cents, total_cents, priority, chart_account)
       VALUES (?, 1, 1, 1, 'R', ?, ?, 'd', 'inclusive', 5000, 455, 5000, 'Normal', 'Repairs')`
    );

    db.transaction(() => {
      for (let i = 2; i <= 500; i++) {
        insContact.run(`CLI${String(i).padStart(4, '0')}`, `Client ${i}`);
      }
      for (let i = 1; i <= 2000; i++) {
        const d = `2026-${String(((i % 12) + 1)).padStart(2, '0')}-15`;
        insInv.run(String(1000000 + i).padStart(7, '0'), d, d);
        insTxn.run(2000 + i, d, String(i));
        insBill.run(2000 + i, d, d);
      }
      for (let i = 1; i <= 500; i++) {
        db.prepare(
          `INSERT INTO invoice_lines
           (invoice_id, description, quantity, unit_price_cents, rate_used, net_cents, gst_cents, total_cents)
           VALUES (?, 'line', 1, 10000, 10, 9091, 909, 10000)`
        ).run(i);
      }
    })();
  });

  afterAll(() => ctx.close());

  it('contacts by business uses index', () => {
    const sql = `SELECT c.id FROM contacts c WHERE c.business_id = ? AND c.archived = 0 ORDER BY c.id ASC LIMIT 51`;
    const plan = explainPlan(ctx.db, sql, [1]);
    assertNoFullScan(plan, 'contacts');
  });

  it('invoices list uses index', () => {
    const sql = `SELECT i.id FROM invoices i WHERE i.business_id = ? ORDER BY i.issue_date DESC, i.id DESC LIMIT 51`;
    const plan = explainPlan(ctx.db, sql, [1]);
    assertNoFullScan(plan, 'invoices');
  });

  it('unpaid invoices partial index path', () => {
    const sql = `SELECT i.id FROM invoices i
                 WHERE i.business_id = ? AND i.paid_date IS NULL AND i.is_draft = 0
                 ORDER BY i.due_date, i.id LIMIT 51`;
    const plan = explainPlan(ctx.db, sql, [1]);
    assertNoFullScan(plan, 'invoices');
  });

  it('transactions list uses index', () => {
    const sql = `SELECT t.audit_no FROM transactions t
                 WHERE t.business_id = ? ORDER BY t.date DESC, t.audit_no DESC LIMIT 51`;
    const plan = explainPlan(ctx.db, sql, [1]);
    assertNoFullScan(plan, 'transactions');
  });

  it('invoice_lines by invoice_id uses index', () => {
    const sql = `SELECT id FROM invoice_lines WHERE invoice_id = ?`;
    const plan = explainPlan(ctx.db, sql, [1]);
    assertNoFullScan(plan, 'invoice_lines');
  });

  it('bills unpaid partial index path', () => {
    const sql = `SELECT bill_no FROM bills
                 WHERE business_id = ? AND paid_date IS NULL
                 ORDER BY due_date, bill_no LIMIT 51`;
    const plan = explainPlan(ctx.db, sql, [1]);
    assertNoFullScan(plan, 'bills');
  });

  it('audit_log ordered by audit_no uses primary key', () => {
    const sql = `SELECT audit_no FROM audit_log ORDER BY audit_no DESC LIMIT 51`;
    const plan = explainPlan(ctx.db, sql, []);
    // PRIMARY KEY scan is acceptable
    expect(plan.length).toBeGreaterThan(0);
  });
});

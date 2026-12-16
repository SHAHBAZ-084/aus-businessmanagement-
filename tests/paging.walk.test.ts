import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { listContactsPage } from '../src/main/services/contacts';
import { listJobsPage, listTasksPage } from '../src/main/services/jobs';
import {
  listInvoicesPage,
  listBillsPage,
  listTransactionsPage,
} from '../src/main/services/accounts';
import { listPayslipsPage } from '../src/main/services/payroll';
import { listAuditPage, addAudit } from '../src/main/services/audit';
import { PageResult } from '../src/shared/paging';

function walkPages<T>(
  fetch: (cursor: string | null) => PageResult<T>,
  keyOf: (row: T) => string | number
): { keys: Array<string | number>; pages: number } {
  const keys: Array<string | number> = [];
  const seen = new Set<string | number>();
  let cursor: string | null = null;
  let pages = 0;
  for (;;) {
    const page = fetch(cursor);
    pages++;
    for (const row of page.rows) {
      const k = keyOf(row);
      expect(seen.has(k)).toBe(false);
      seen.add(k);
      keys.push(k);
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
    // Safety against infinite loops
    expect(pages).toBeLessThan(10_000);
  }
  return { keys, pages };
}

describe('paged endpoints walk all rows (no gaps/dupes)', () => {
  const ctx = createTestDb('walk');
  afterAll(() => ctx.close());

  it('seeds and walks contacts, jobs, tasks, invoices, bills, txns, payslips, audit', () => {
    const { db } = ctx;

    // Extra contacts beyond seed CLI0001
    const insC = db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES (?, 1, ?, ?, ?, ?)`
    );
    db.transaction(() => {
      for (let i = 2; i <= 120; i++) {
        const type = i % 3 === 0 ? 'Employee' : i % 2 === 0 ? 'Contractor' : 'Client';
        insC.run(
          `${type.slice(0, 3).toUpperCase()}${String(i).padStart(4, '0')}`,
          type,
          `Person ${i}`,
          'P',
          String(i)
        );
      }
    })();

    const contactIds = (
      db.prepare(`SELECT id FROM contacts WHERE business_id = 1 ORDER BY id`).all() as Array<{
        id: number;
      }>
    ).map((r) => r.id);

    const insJob = db.prepare(
      `INSERT INTO jobs (job_no, business_id, property_id, client_id, summary, status, priority, due_date)
       VALUES (?, 1, 1, ?, ?, 0, 'Medium', '2026-12-20')`
    );
    const insTask = db.prepare(
      `INSERT INTO tasks (task_no, business_id, summary, status, priority, contact_id, due_date)
       VALUES (?, 1, ?, 0, 'Medium', ?, ?)`
    );
    const insInv = db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, reference, issue_date, due_date,
        is_draft, paid_date, price_mode, net_cents, gst_cents, total_cents)
       VALUES (1, ?, ?, 1, 'G', ?, ?, 0, NULL, 'inclusive', 10000, 909, 10000)`
    );
    const insBill = db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, property_id, reference, created_date, due_date,
        details, price_mode, net_cents, gst_cents, total_cents, priority, chart_account)
       VALUES (?, 1, ?, 1, 'R', ?, ?, 'd', 'inclusive', 5000, 455, 5000, 'Normal', 'Repairs')`
    );
    const insTxn = db.prepare(
      `INSERT INTO transactions
       (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents)
       VALUES (?, 1, ?, '', 'Receipt', ?, 1, 'seed', 10000)`
    );

    db.transaction(() => {
      for (let i = 1; i <= 130; i++) {
        const d = `2026-${String(((i % 12) + 1)).padStart(2, '0')}-15`;
        const cid = contactIds[i % contactIds.length];
        insJob.run(2000 + i, cid, `Job ${i}`);
        insTask.run(3000 + i, `Task ${i}`, cid, d);
        insInv.run(String(4000000 + i).padStart(7, '0'), cid, d, d);
        insBill.run(5000 + i, cid, d, d);
        insTxn.run(6000 + i, d, cid);
        addAudit(`walk seed ${i}`, 1, db, cid);
      }
    })();

    const count = (sql: string) =>
      (db.prepare(sql).get() as { c: number }).c;

    const contacts = walkPages(
      (cursor) => listContactsPage(1, { limit: 50, cursor }, db),
      (r) => r.id
    );
    expect(contacts.keys.length).toBe(count('SELECT COUNT(*) AS c FROM contacts WHERE business_id=1 AND archived=0'));

    const jobs = walkPages(
      (cursor) => listJobsPage(1, { limit: 50, cursor }, db),
      (r) => r.job_no
    );
    expect(jobs.keys.length).toBe(count('SELECT COUNT(*) AS c FROM jobs WHERE business_id=1'));

    const tasks = walkPages(
      (cursor) => listTasksPage(1, { limit: 50, cursor }, db),
      (r) => r.task_no
    );
    expect(tasks.keys.length).toBe(count('SELECT COUNT(*) AS c FROM tasks WHERE business_id=1'));

    const invs = walkPages(
      (cursor) => listInvoicesPage(1, { limit: 50, cursor }, db),
      (r) => r.id
    );
    expect(invs.keys.length).toBe(count('SELECT COUNT(*) AS c FROM invoices WHERE business_id=1'));

    const bills = walkPages(
      (cursor) => listBillsPage(1, { limit: 50, cursor, status: 'All' }, db),
      (r) => r.bill_no
    );
    expect(bills.keys.length).toBe(count('SELECT COUNT(*) AS c FROM bills WHERE business_id=1'));

    const txns = walkPages(
      (cursor) => listTransactionsPage(1, { limit: 50, cursor }, db),
      (r) => r.audit_no
    );
    expect(txns.keys.length).toBe(
      count('SELECT COUNT(*) AS c FROM transactions WHERE business_id=1')
    );

    const payslips = walkPages(
      (cursor) => listPayslipsPage(1, { limit: 50, cursor }, db),
      (r) => r.id
    );
    expect(payslips.keys.length).toBe(
      count('SELECT COUNT(*) AS c FROM payslips WHERE business_id=1')
    );

    const audit = walkPages(
      (cursor) => listAuditPage({ limit: 50, cursor }, db),
      (r) => r.audit_no
    );
    expect(audit.keys.length).toBe(count('SELECT COUNT(*) AS c FROM audit_log'));
  });
});

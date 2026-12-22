import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { listBillsPage, listInvoicesPage, listTransactionsPage } from '../src/main/services/accounts';

describe('list search and bill date filter', () => {
  const ctx = createTestDb('listfilters');
  afterAll(() => ctx.close());

  it('filters bills by due date and searches supplier text', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, created_date, due_date, details, total_cents)
       VALUES (4101, 1, 1, '2026-11-02', '2026-12-10', 'December management', 2500)`
    ).run();
    db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, created_date, due_date, details, total_cents)
       VALUES (4102, 1, 1, '2026-12-02', '2027-01-10', 'January management', 1800)`
    ).run();

    const december = listBillsPage(
      1,
      { status: 'All', dateField: 'due', dateFrom: '2026-12-01', dateTo: '2026-12-31', limit: 20 },
      db
    );
    expect(december.rows.map((b) => b.bill_no)).toEqual([4101]);

    const created = listBillsPage(
      1,
      { status: 'All', dateField: 'created', dateFrom: '2026-12-01', dateTo: '2026-12-31', limit: 20 },
      db
    );
    expect(created.rows.map((b) => b.bill_no)).toEqual([4102]);

    const searched = listBillsPage(1, { status: 'All', q: 'january', limit: 20 }, db);
    expect(searched.rows.map((b) => b.bill_no)).toEqual([4102]);
  });

  it('searches invoices and transactions', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, reference, issue_date, due_date, is_draft, total_cents)
       VALUES (1, 'INV-SEARCH', 1, 'Roof repair', '2026-12-04', '2026-12-18', 0, 5000)`
    ).run();
    db.prepare(
      `INSERT INTO transactions
       (audit_no, business_id, date, ref, type, summary, amount_cents)
       VALUES (1801, 1, '2026-12-04', 'R-88', 'Receipt', 'Roof repair receipt', 5000)`
    ).run();

    const invoices = listInvoicesPage(1, { status: 'All', q: 'roof', limit: 20 }, db);
    expect(invoices.rows.map((i) => i.number)).toEqual(['INV-SEARCH']);

    const txs = listTransactionsPage(1, { q: 'R-88', limit: 20 }, db);
    expect(txs.rows.map((t) => t.audit_no)).toEqual([1801]);
  });
});

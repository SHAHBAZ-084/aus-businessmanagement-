import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.CN_TODAY = '2026-12-22';
import { createTestDb } from './helpers/testDb';
import {
  listInvoicesPage,
  listInvoicesReport,
  listUnpaidInvoices,
  receiveInvoicePayment,
} from '../src/main/services/accounts';
import { buildInvoiceReportCsv, buildInvoiceReportHtml } from '../src/shared/invoiceReport';

describe('invoice payments and report', () => {
  const ctx = createTestDb('inv-pay');

  beforeAll(() => {
    const insert = ctx.db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, reference, issue_date, due_date, is_draft, total_cents)
       VALUES (1, ?, 1, 1, ?, ?, ?, 0, ?)`
    );
    insert.run('INV-PAY-1', 'First receipt', '2026-12-01', '2026-12-15', 2500);
    for (let i = 1; i <= 55; i++) {
      const n = String(i).padStart(2, '0');
      insert.run(
        `INV-UNPAID-${n}`,
        i === 55 ? 'Harbour search target' : `Unpaid ${n}`,
        '2026-12-02',
        i <= 10 ? '2026-11-01' : '2027-01-15',
        1000 + i
      );
    }
    insert.run('INV-DRAFT-1', 'Draft only', '2026-12-03', '2026-12-17', 900);
    ctx.db.prepare(`UPDATE invoices SET is_draft = 1 WHERE number = 'INV-DRAFT-1'`).run();
    insert.run('INV-PAID-1', 'Already paid', '2026-11-04', '2026-11-18', 1500);
    ctx.db
      .prepare(
        `UPDATE invoices SET paid_date = '2026-11-20', amount_paid_cents = total_cents WHERE number = 'INV-PAID-1'`
      )
      .run();
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  it('records exactly one Receipt and rejects a second payment', () => {
    const first = receiveInvoicePayment('INV-PAY-1', 1, '2026-12-22', ctx.db);
    expect(first.ok).toBe(true);

    const receipts = ctx.db
      .prepare(
        `SELECT audit_no, type, amount_cents, ref FROM transactions
         WHERE ref = 'INV-PAY-1' AND voided_at IS NULL`
      )
      .all() as Array<{ audit_no: number; type: string; amount_cents: number; ref: string }>;
    expect(receipts).toHaveLength(1);
    expect(receipts[0].type).toBe('Receipt');
    expect(receipts[0].amount_cents).toBe(2500);

    const second = receiveInvoicePayment('INV-PAY-1', 1, '2026-12-23', ctx.db);
    expect(second.ok).toBe(false);
    expect(second.error).toBe('Invoice already paid');
    const after = ctx.db
      .prepare(
        `SELECT COUNT(*) AS n FROM transactions WHERE ref = 'INV-PAY-1' AND voided_at IS NULL`
      )
      .get() as { n: number };
    expect(after.n).toBe(1);
  });

  it('lists every unpaid non-draft invoice, including more than 50', () => {
    const unpaid = listUnpaidInvoices(1, ctx.db);
    expect(unpaid.length).toBe(55);
    expect(unpaid.every((inv) => !inv.paid_date && !inv.is_draft)).toBe(true);
    expect(unpaid.some((inv) => inv.number === 'INV-UNPAID-55')).toBe(true);
    expect(unpaid.some((inv) => inv.number === 'INV-DRAFT-1')).toBe(false);
    expect(unpaid.some((inv) => inv.due_date < '2026-12-22')).toBe(true);
    expect(unpaid.some((inv) => inv.due_date > '2026-12-22')).toBe(true);

    const page = listInvoicesPage(1, { status: 'Due', page: 1, limit: 25 }, ctx.db);
    expect(page.rows).toHaveLength(25);
    expect(page.total).toBe(55);
  });

  it('includes every matching invoice page in the report and applies tab and date filters', () => {
    const duePage = listInvoicesPage(1, { status: 'Due', page: 1, limit: 25 }, ctx.db);
    const dueReport = listInvoicesReport(1, { status: 'Due' }, ctx.db);
    expect(dueReport.rows.length).toBeGreaterThan(duePage.rows.length);
    expect(dueReport.count).toBe(55);
    expect(dueReport.total_cents).toBe(
      dueReport.rows.reduce((sum, row) => sum + row.total_cents, 0)
    );

    const overdue = listInvoicesReport(1, { status: 'Overdue' }, ctx.db);
    expect(overdue.rows.every((row) => row.due_date < '2026-12-22')).toBe(true);
    expect(overdue.count).toBe(10);

    const drafts = listInvoicesReport(1, { status: 'Draft' }, ctx.db);
    expect(drafts.rows.map((row) => row.number)).toEqual(['INV-DRAFT-1']);

    const november = listInvoicesReport(
      1,
      { status: 'Paid', dateFrom: '2026-11-01', dateTo: '2026-11-30' },
      ctx.db
    );
    expect(november.rows.map((row) => row.number)).toEqual(['INV-PAID-1']);

    const csv = buildInvoiceReportCsv(dueReport.rows, dueReport);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"INV-UNPAID-55"');
    expect(csv).toContain('"Invoices"');
    expect(csv).toContain('"Total"');

    const html = buildInvoiceReportHtml({
      businessName: 'RHS <services>',
      periodLabel: 'Due',
      generatedDate: '2026-12-22',
      rows: dueReport.rows,
      totals: dueReport,
    });
    expect(html).toContain('RHS &lt;services&gt;');
    expect(html).toContain('INV-UNPAID-01');
    expect(html).toContain('thead');
    expect(html).toContain('22/12/2026');
  });
});

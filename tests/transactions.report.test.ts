import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  listTransactionsPage,
  listTransactionsReport,
  reverseTransaction,
} from '../src/main/services/accounts';
import {
  buildTransactionReportCsv,
  buildTransactionReportHtml,
} from '../src/shared/transactionReport';

describe('transactions report', () => {
  const ctx = createTestDb('tx-report');

  beforeAll(() => {
    const insert = ctx.db.prepare(
      `INSERT INTO transactions
       (audit_no, business_id, date, ref, type, property_id, summary, amount_cents)
       VALUES (?, 1, ?, ?, ?, 1, ?, ?)`
    );
    for (let i = 0; i < 30; i++) {
      const receipt = i % 2 === 0;
      insert.run(
        2000 + i,
        i < 20 ? '2026-12-10' : '2026-11-10',
        receipt ? `=REF${i}` : `P-${i}`,
        receipt ? 'Receipt' : 'Payment',
        receipt ? `Receipt ${i} <script>` : `Payment ${i} with a long summary that should wrap`,
        receipt ? 1000 + i : 400 + i
      );
    }
    const reversed = reverseTransaction(2001, ctx.db);
    expect(reversed.ok).toBe(true);
  });

  afterAll(() => {
    ctx.close();
  });

  it('includes every matching transaction beyond one page and excludes reversed rows', () => {
    const page = listTransactionsPage(1, { page: 1, limit: 25 }, ctx.db);
    expect(page.rows).toHaveLength(25);
    expect(page.total).toBe(29);

    const report = listTransactionsReport(1, {}, ctx.db);
    expect(report.rows).toHaveLength(29);
    expect(report.rows.some((r) => r.audit_no === 2001)).toBe(false);
    expect(report.rows.map((r) => r.audit_no)).toContain(2000);
    expect(report.rows.map((r) => r.audit_no)).toContain(2029);
  });

  it('applies the month and date filters and totals money in, out and net', () => {
    const december = listTransactionsReport(1, { datePrefix: '2026-12' }, ctx.db);
    expect(december.rows).toHaveLength(19);
    expect(december.rows.every((r) => r.date.startsWith('2026-12'))).toBe(true);

    const november = listTransactionsReport(
      1,
      { dateFrom: '2026-11-01', dateTo: '2026-11-30' },
      ctx.db
    );
    expect(november.rows).toHaveLength(10);

    const oneDay = listTransactionsReport(
      1,
      { dateFrom: '2026-12-10', dateTo: '2026-12-10' },
      ctx.db
    );
    expect(oneDay.rows).toHaveLength(19);

    const expectedIn = december.rows
      .filter((r) => r.type === 'Receipt')
      .reduce((sum, r) => sum + r.amount_cents, 0);
    const expectedOut = december.rows
      .filter((r) => r.type === 'Payment')
      .reduce((sum, r) => sum + r.amount_cents, 0);
    expect(december.in_cents).toBe(expectedIn);
    expect(december.out_cents).toBe(expectedOut);
    expect(december.net_cents).toBe(expectedIn - expectedOut);
    expect(december.in_cents).toBeGreaterThan(0);
    expect(december.out_cents).toBeGreaterThan(0);
  });

  it('builds CSV with a BOM, formula protection and totals, and escapes PDF text', () => {
    const report = listTransactionsReport(1, { datePrefix: '2026-12' }, ctx.db);
    const csv = buildTransactionReportCsv(report.rows, report);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Audit #"');
    expect(csv).toContain(`"'=REF0"`);
    expect(csv).toContain('"Totals"');
    expect(csv).toContain('"Net"');
    expect(csv).toContain('10/12/2026');

    const html = buildTransactionReportHtml({
      businessName: 'RHS <services>',
      periodLabel: 'This Month',
      generatedDate: '2026-12-22',
      rows: report.rows,
      totals: report,
    });
    expect(html).toContain('RHS &lt;services&gt;');
    expect(html).toContain('Receipt 0 &lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('1 Test St');
    expect(html).toContain('22/12/2026');
    expect(html).toContain('thead');
  });
});

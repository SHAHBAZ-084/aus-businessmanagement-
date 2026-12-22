import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { listBillsPage, payBills } from '../src/main/services/accounts';

describe('bills due-date range filter', () => {
  const ctx = createTestDb('bill-dates');

  beforeAll(() => {
    const insert = ctx.db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, created_date, due_date, details, total_cents, paid_date)
       VALUES (?, 1, 1, '2026-12-01', ?, ?, 1200, ?)`
    );
    insert.run(5101, '2026-12-09', 'Day before from', null);
    insert.run(5102, '2026-12-10', 'Edge from', null);
    insert.run(5103, '2026-12-20', 'Inside range', null);
    insert.run(5104, '2026-12-31', 'Edge to', null);
    insert.run(5105, '2027-01-01', 'Day after to', null);
    insert.run(5201, '2026-12-10', 'Paid edge from', null);
    insert.run(5202, '2026-12-20', 'Paid inside', null);
    insert.run(5203, '2027-01-01', 'Paid after to', null);
    expect(payBills([5201, 5202, 5203], '2026-12-22', ctx.db).ok).toBe(true);
  });

  afterAll(() => ctx.close());

  function nos(status: 'Due' | 'Paid', query: { dateFrom?: string; dateTo?: string; q?: string }) {
    return listBillsPage(
      1,
      { status, dateField: 'due', limit: 20, ...query },
      ctx.db
    ).rows.map((row) => row.bill_no);
  }

  it('filters from only, inclusive of the from date', () => {
    expect(nos('Due', { dateFrom: '2026-12-10' })).toEqual([5105, 5104, 5103, 5102]);
  });

  it('filters to only, inclusive of the to date', () => {
    expect(nos('Due', { dateTo: '2026-12-31' })).toEqual([5104, 5103, 5102, 5101]);
  });

  it('filters both dates, inclusive of the edge dates', () => {
    expect(nos('Due', { dateFrom: '2026-12-10', dateTo: '2026-12-31' })).toEqual([
      5104, 5103, 5102,
    ]);
  });

  it('applies the same due-date range on Paid and with search', () => {
    expect(nos('Paid', { dateFrom: '2026-12-10' })).toEqual([5203, 5202, 5201]);
    expect(nos('Paid', { dateTo: '2026-12-31' })).toEqual([5202, 5201]);
    expect(nos('Paid', { dateFrom: '2026-12-10', dateTo: '2026-12-31' })).toEqual([5202, 5201]);
    expect(nos('Due', { dateFrom: '2026-12-10', dateTo: '2026-12-31', q: 'inside' })).toEqual([
      5103,
    ]);
  });
});

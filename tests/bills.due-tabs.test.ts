import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  deleteBill,
  getBillStats,
  listBillsPage,
  locateBill,
  payBills,
  saveBill,
} from '../src/main/services/accounts';
import { addDaysISO } from '../src/shared/calc';

const TODAY = '2026-12-22';

describe('bills Due and Paid tabs', () => {
  const ctx = createTestDb('bill-tabs');

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CON9100', 1, 'Contractor', 'Tab Contractor', 'Tab', 'Contractor')`
      )
      .run();
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  function addBill(details: string, dueDate: string) {
    const supplier = ctx.db
      .prepare(`SELECT id FROM contacts WHERE folio_code = 'CON9100'`)
      .get() as { id: number };
    const res = saveBill(
      {
        business_id: 1,
        supplier_id: supplier.id,
        created_date: TODAY,
        due_date: dueDate,
        details,
        lines: [{ description: details, quantity: 1, unit_price_cents: 1800 }],
      },
      ctx.db
    );
    expect(res.ok).toBe(true);
    expect(res.bill).toBeTruthy();
    ctx.db.prepare('UPDATE bills SET due_date = ? WHERE bill_no = ?').run(dueDate, res.bill!.bill_no);
    return { ...res.bill!, due_date: dueDate };
  }

  it('shows a bill due 60 days ahead on Due and locates it there', () => {
    const dueDate = addDaysISO(TODAY, 60);
    const bill = addBill('Due in sixty days', dueDate);
    expect(bill.due_date).toBe(dueDate);

    const due = listBillsPage(1, { status: 'Due', page: 1, limit: 25, dateField: 'due' }, ctx.db);
    expect(due.rows.some((row) => row.bill_no === bill.bill_no)).toBe(true);

    const paid = listBillsPage(1, { status: 'Paid', page: 1, limit: 25 }, ctx.db);
    expect(paid.rows.some((row) => row.bill_no === bill.bill_no)).toBe(false);

    const located = locateBill(bill.bill_no, ctx.db);
    expect(located.ok).toBe(true);
    expect(located.tab).toBe('Due');
    expect(located.page).toBe(1);

    const stats = getBillStats(1, ctx.db);
    expect(stats.due).toBeGreaterThan(0);
    expect(stats.overdue + stats.due).toBe(due.total);
  });

  it('shows paid bills only on Paid and hides deleted bills from both tabs', () => {
    const paidBill = addBill('Paid bill', addDaysISO(TODAY, 5));
    const deletedBill = addBill('Deleted bill', addDaysISO(TODAY, 8));
    expect(payBills([paidBill.bill_no], TODAY, ctx.db).count).toBe(1);
    expect(deleteBill(deletedBill.bill_no, ctx.db).ok).toBe(true);

    const due = listBillsPage(1, { status: 'Due', page: 1, limit: 50 }, ctx.db);
    const paid = listBillsPage(1, { status: 'Paid', page: 1, limit: 50 }, ctx.db);
    expect(due.rows.some((row) => row.bill_no === paidBill.bill_no)).toBe(false);
    expect(paid.rows.some((row) => row.bill_no === paidBill.bill_no)).toBe(true);
    expect(due.rows.some((row) => row.bill_no === deletedBill.bill_no)).toBe(false);
    expect(paid.rows.some((row) => row.bill_no === deletedBill.bill_no)).toBe(false);

    const locatedPaid = locateBill(paidBill.bill_no, ctx.db);
    expect(locatedPaid.tab).toBe('Paid');
    expect(locateBill(deletedBill.bill_no, ctx.db).ok).toBe(false);
  });
});

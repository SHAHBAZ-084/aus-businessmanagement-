import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  deleteBill,
  listBillsPage,
  locateBill,
  payBills,
  reverseTransaction,
  saveBill,
} from '../src/main/services/accounts';
import { getContactFolio } from '../src/main/services/contacts';
import { folioRowsForTab } from '../src/shared/folio';

const TODAY = '2026-12-22';

function billRows(folio: NonNullable<ReturnType<typeof getContactFolio>>) {
  return folio.rows.filter((r) => r.type === 'Bill');
}

describe('contractor folio bill status', () => {
  const ctx = createTestDb('folio');
  let supplierId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    const inserted = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CON9001', 1, 'Contractor', 'Folio Contractor', 'Folio', 'Contractor')`
      )
      .run();
    supplierId = Number(inserted.lastInsertRowid);
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  function addBill(amountCents: number, details: string) {
    const res = saveBill(
      {
        business_id: 1,
        supplier_id: supplierId,
        created_date: TODAY,
        due_date: '2027-01-05',
        details,
        lines: [{ description: details, quantity: 1, unit_price_cents: amountCents }],
      },
      ctx.db
    );
    expect(res.ok).toBe(true);
    expect(res.bill).toBeTruthy();
    return res.bill!;
  }

  it('shows only the unpaid bill and a $2 pending total when paid and deleted bills exist', () => {
    const paid = addBill(100, 'Paid one dollar');
    const unpaid = addBill(200, 'Unpaid two dollars');
    const deleted = addBill(400, 'Deleted four dollars');

    expect(payBills([paid.bill_no], TODAY, ctx.db).ok).toBe(true);
    expect(deleteBill(deleted.bill_no, ctx.db).ok).toBe(true);

    const folio = getContactFolio(supplierId, ctx.db);
    expect(folio).toBeTruthy();
    const bills = billRows(folio!);
    expect(bills.map((r) => r.ref).sort()).toEqual(
      [String(paid.bill_no), String(unpaid.bill_no)].sort()
    );
    expect(bills.find((r) => r.ref === String(deleted.bill_no))).toBeUndefined();

    const pending = folioRowsForTab(folio!.rows, 'Pending Bills');
    expect(pending).toHaveLength(1);
    expect(pending[0].ref).toBe(String(unpaid.bill_no));
    expect(pending[0].status).toBe('Pending');
    expect(pending[0].debit_cents).toBe(200);

    const paidTab = folioRowsForTab(folio!.rows, 'Paid Bills');
    expect(paidTab).toHaveLength(1);
    expect(paidTab[0].ref).toBe(String(paid.bill_no));
    expect(paidTab[0].status).toBe('Paid');
    expect(paidTab[0].date).toBe(TODAY);
    expect(paidTab[0].paid_date).toBe(TODAY);
    expect(paidTab[0].debit_cents).toBe(100);

    expect(folio!.summary.payments_pending_cents).toBe(200);
    expect(folio!.summary.balance_cents).toBe(200);

    const current = folioRowsForTab(folio!.rows, 'Current Transactions');
    expect(current.map((r) => r.ref)).toEqual([String(unpaid.bill_no)]);
    expect(folioRowsForTab(folio!.rows, 'All Transactions').some((r) => r.ref === String(paid.bill_no))).toBe(
      true
    );
  });

  it('returns a reversed bill to pending and removes it from paid', () => {
    const bill = addBill(350, 'Reverse me');
    expect(payBills([bill.bill_no], '2026-12-20', ctx.db).ok).toBe(true);
    const payment = ctx.db
      .prepare(
        `SELECT audit_no FROM transactions WHERE bill_no = ? AND voided_at IS NULL`
      )
      .get(bill.bill_no) as { audit_no: number };
    expect(reverseTransaction(payment.audit_no, ctx.db).ok).toBe(true);

    const folio = getContactFolio(supplierId, ctx.db)!;
    const row = billRows(folio).find((r) => r.ref === String(bill.bill_no));
    expect(row?.status).toBe('Pending');
    expect(row?.paid_date).toBeNull();
    expect(folioRowsForTab(folio.rows, 'Paid Bills').some((r) => r.ref === String(bill.bill_no))).toBe(
      false
    );
    expect(
      folioRowsForTab(folio.rows, 'Pending Bills').some((r) => r.ref === String(bill.bill_no))
    ).toBe(true);
    expect(folio.rows.some((r) => r.type === 'Payment' && r.ref === String(bill.bill_no))).toBe(false);
  });

  it('drops a replaced bill and keeps the replacement', () => {
    const original = addBill(500, 'Original bill');
    const replaced = saveBill(
      {
        replace_bill_no: original.bill_no,
        business_id: 1,
        supplier_id: supplierId,
        created_date: TODAY,
        due_date: '2027-01-05',
        details: 'Replacement bill',
        lines: [{ description: 'Replacement bill', quantity: 1, unit_price_cents: 700 }],
      },
      ctx.db
    );
    expect(replaced.ok).toBe(true);
    const folio = getContactFolio(supplierId, ctx.db)!;
    const refs = billRows(folio).map((r) => r.ref);
    expect(refs).not.toContain(String(original.bill_no));
    expect(refs).toContain(String(replaced.bill!.bill_no));
    const replacement = billRows(folio).find((r) => r.ref === String(replaced.bill!.bill_no));
    expect(replacement?.status).toBe('Pending');
    expect(replacement?.debit_cents).toBe(700);
  });

  it('blocks deleting a paid bill until the payment is reversed', () => {
    const bill = addBill(900, 'Paid delete guard');
    expect(payBills([bill.bill_no], TODAY, ctx.db).ok).toBe(true);
    const blocked = deleteBill(bill.bill_no, ctx.db);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/reverse/i);
    const stillThere = ctx.db
      .prepare('SELECT paid_date, voided_at FROM bills WHERE bill_no = ?')
      .get(bill.bill_no) as { paid_date: string | null; voided_at: string | null };
    expect(stillThere.paid_date).toBe(TODAY);
    expect(stillThere.voided_at).toBeNull();

    const payment = ctx.db
      .prepare(`SELECT audit_no FROM transactions WHERE bill_no = ? AND voided_at IS NULL`)
      .get(bill.bill_no) as { audit_no: number };
    expect(reverseTransaction(payment.audit_no, ctx.db).ok).toBe(true);
    expect(deleteBill(bill.bill_no, ctx.db).ok).toBe(true);
    const folio = getContactFolio(supplierId, ctx.db)!;
    expect(billRows(folio).some((r) => r.ref === String(bill.bill_no))).toBe(false);
  });

  it('keeps a newly saved due bill on the Due tab and reports its page', () => {
    const bill = addBill(150, 'Visible new bill');
    const due = listBillsPage(
      1,
      { status: 'Due', page: 1, limit: 25, dateField: 'due' },
      ctx.db
    );
    expect(due.rows.some((r) => r.bill_no === bill.bill_no)).toBe(true);

    const hiddenByMonth = listBillsPage(
      1,
      {
        status: 'Due',
        page: 1,
        limit: 25,
        dateField: 'due',
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
      },
      ctx.db
    );
    // Default due date is 14 days out, which is January, so a December due-date filter hides it.
    expect(bill.due_date).toBe('2027-01-05');
    expect(hiddenByMonth.rows.some((r) => r.bill_no === bill.bill_no)).toBe(false);

    const located = locateBill(bill.bill_no, ctx.db);
    expect(located.ok).toBe(true);
    expect(located.tab).toBe('Due');
    expect(located.page).toBe(1);
  });
});

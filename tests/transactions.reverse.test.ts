import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  createInvoice,
  getInvoiceByNumber,
  getTransactionForReverse,
  listTransactionsPage,
  markInvoiceIssued,
  payBills,
  receiveInvoicePayment,
  reverseTransaction,
  saveBill,
} from '../src/main/services/accounts';

const TODAY = '2026-12-22';

describe('transaction reverse confirmation data', () => {
  const ctx = createTestDb('tx-reverse');
  let supplierId = 0;
  let incomeAccountId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    const inserted = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CON9101', 1, 'Contractor', 'Reverse Supplier', 'Reverse', 'Supplier')`
      )
      .run();
    supplierId = Number(inserted.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO chart_accounts (business_id, number, name, type)
         VALUES (1, 100, 'Fees', 'Income')`
      )
      .run();
    incomeAccountId = (
      ctx.db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number }
    ).id;
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  function paidInvoice() {
    const created = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        chart_account_id: incomeAccountId,
        is_draft: true,
        price_mode: 'inclusive',
        due_date: '2099-01-15',
        lines: [
          {
            description: 'Work',
            quantity: 1,
            unit_price_cents: 11000,
            tax_code_id: 1,
          },
        ],
      },
      ctx.db
    );
    expect(created.ok).toBe(true);
    const number = created.invoice!.number;
    expect(markInvoiceIssued(number, 1, ctx.db).ok).toBe(true);
    expect(receiveInvoicePayment(number, 1, TODAY, ctx.db).ok).toBe(true);
    const payment = ctx.db
      .prepare(
        `SELECT audit_no FROM transactions WHERE invoice_id = ? AND voided_at IS NULL`
      )
      .get(created.invoice!.id) as { audit_no: number };
    return { number, auditNo: payment.audit_no };
  }

  function paidBill(details: string) {
    const saved = saveBill(
      {
        business_id: 1,
        supplier_id: supplierId,
        created_date: TODAY,
        due_date: '2027-01-15',
        details,
        lines: [{ description: details, quantity: 1, unit_price_cents: 2500 }],
      },
      ctx.db
    );
    expect(saved.ok).toBe(true);
    const billNo = saved.bill!.bill_no;
    expect(payBills([billNo], TODAY, ctx.db).ok).toBe(true);
    const payment = ctx.db
      .prepare(`SELECT audit_no FROM transactions WHERE bill_no = ? AND voided_at IS NULL`)
      .get(billNo) as { audit_no: number };
    return { billNo, auditNo: payment.audit_no };
  }

  it('finds a transaction that is not on the current page', () => {
    const first = paidBill('Page one bill');
    for (let i = 0; i < 30; i++) paidBill(`Filler bill ${i}`);
    const page = listTransactionsPage(1, { page: 1, limit: 25 }, ctx.db);
    expect(page.rows.some((row) => row.audit_no === first.auditNo)).toBe(false);

    const found = getTransactionForReverse(1, first.auditNo, ctx.db);
    expect(found.ok).toBe(true);
    expect(found.transaction?.audit_no).toBe(first.auditNo);
    expect(found.transaction?.bill_no).toBe(first.billNo);
    expect(found.transaction?.summary).toContain(`Bill #${first.billNo}`);
  });

  it('returns an error and no preview when the audit number is missing or already reversed', () => {
    expect(getTransactionForReverse(1, 999999, ctx.db)).toEqual({
      ok: false,
      error: 'That audit number does not exist',
    });

    const bill = paidBill('Already reversed');
    expect(reverseTransaction(bill.auditNo, ctx.db).ok).toBe(true);
    expect(getTransactionForReverse(1, bill.auditNo, ctx.db)).toEqual({
      ok: false,
      error: 'That transaction is already reversed',
    });
    expect(reverseTransaction(bill.auditNo, ctx.db)).toEqual({
      ok: false,
      error: 'That transaction is already reversed',
    });
  });

  it('cancel leaves the paid invoice and bill unchanged', () => {
    const invoice = paidInvoice();
    const bill = paidBill('Keep paid');

    expect(getTransactionForReverse(1, invoice.auditNo, ctx.db).ok).toBe(true);
    expect(getTransactionForReverse(1, bill.auditNo, ctx.db).ok).toBe(true);

    expect(getInvoiceByNumber(invoice.number, 1, ctx.db)?.paid_date).toBe(TODAY);
    const billRow = ctx.db
      .prepare('SELECT paid_date FROM bills WHERE bill_no = ?')
      .get(bill.billNo) as { paid_date: string | null };
    expect(billRow.paid_date).toBe(TODAY);
    expect(
      (
        ctx.db
          .prepare('SELECT voided_at FROM transactions WHERE audit_no = ?')
          .get(invoice.auditNo) as { voided_at: string | null }
      ).voided_at
    ).toBeNull();
  });

  it('confirm reverses once and makes the invoice unpaid', () => {
    const invoice = paidInvoice();
    const preview = getTransactionForReverse(1, invoice.auditNo, ctx.db);
    expect(preview.transaction?.invoice_number).toBe(invoice.number);

    expect(reverseTransaction(invoice.auditNo, ctx.db).ok).toBe(true);
    expect(getInvoiceByNumber(invoice.number, 1, ctx.db)?.paid_date).toBeNull();
    expect(reverseTransaction(invoice.auditNo, ctx.db).ok).toBe(false);
    expect(getInvoiceByNumber(invoice.number, 1, ctx.db)?.paid_date).toBeNull();
  });

  it('confirm reverses once and makes the bill unpaid', () => {
    const bill = paidBill('Unpay me');
    const preview = getTransactionForReverse(1, bill.auditNo, ctx.db);
    expect(preview.transaction?.bill_no).toBe(bill.billNo);
    expect(preview.transaction?.contact_name).toBe('Reverse Supplier');

    expect(reverseTransaction(bill.auditNo, ctx.db).ok).toBe(true);
    const row = ctx.db
      .prepare('SELECT paid_date FROM bills WHERE bill_no = ?')
      .get(bill.billNo) as { paid_date: string | null };
    expect(row.paid_date).toBeNull();
    expect(reverseTransaction(bill.auditNo, ctx.db).ok).toBe(false);
  });
});

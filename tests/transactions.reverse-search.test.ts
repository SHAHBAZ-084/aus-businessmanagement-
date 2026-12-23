import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  createInvoice,
  listTransactionsPage,
  markInvoiceIssued,
  payBills,
  receiveInvoicePayment,
  reverseTransaction,
  saveBill,
} from '../src/main/services/accounts';

const TODAY = '2026-12-22';

describe('reverse transaction search', () => {
  const ctx = createTestDb('tx-rev-search');
  let supplierId = 0;
  let incomeAccountId = 0;
  let invoiceAudit = 0;
  let invoiceNumber = '';
  let billAudit = 0;
  let billNo = 0;
  let buriedAudit = 0;
  let invoiceAmount = 0;
  let billAmount = 0;

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    const inserted = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CON9201', 1, 'Contractor', 'Searchable Plumber', 'Searchable', 'Plumber')`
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
            description: 'Harbour search invoice',
            quantity: 1,
            unit_price_cents: 12345,
            tax_code_id: 1,
          },
        ],
      },
      ctx.db
    );
    invoiceNumber = created.invoice!.number;
    markInvoiceIssued(invoiceNumber, 1, ctx.db);
    receiveInvoicePayment(invoiceNumber, 1, TODAY, ctx.db);
    const invoiceTx = ctx.db
      .prepare(
        `SELECT audit_no, amount_cents FROM transactions WHERE invoice_id = ? AND voided_at IS NULL`
      )
      .get(created.invoice!.id) as { audit_no: number; amount_cents: number };
    invoiceAudit = invoiceTx.audit_no;
    invoiceAmount = invoiceTx.amount_cents;

    const saved = saveBill(
      {
        business_id: 1,
        supplier_id: supplierId,
        created_date: TODAY,
        due_date: '2027-01-15',
        details: 'Unique boiler repair',
        lines: [{ description: 'Boiler', quantity: 1, unit_price_cents: 8765 }],
      },
      ctx.db
    );
    billNo = saved.bill!.bill_no;
    payBills([billNo], TODAY, ctx.db);
    const billTx = ctx.db
      .prepare(
        `SELECT audit_no, amount_cents FROM transactions WHERE bill_no = ? AND voided_at IS NULL`
      )
      .get(billNo) as { audit_no: number; amount_cents: number };
    billAudit = billTx.audit_no;
    billAmount = billTx.amount_cents;

    for (let i = 0; i < 30; i++) {
      const filler = saveBill(
        {
          business_id: 1,
          supplier_id: supplierId,
          created_date: TODAY,
          due_date: '2027-01-15',
          details: `Filler search bill ${i}`,
          lines: [{ description: `Filler ${i}`, quantity: 1, unit_price_cents: 1000 + i }],
        },
        ctx.db
      );
      payBills([filler.bill!.bill_no], TODAY, ctx.db);
    }

    buriedAudit = billAudit;
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  function audits(q: string) {
    return listTransactionsPage(1, { q, limit: 50 }, ctx.db).rows.map((row) => row.audit_no);
  }

  it('searches by audit number with or without #', () => {
    expect(audits(String(invoiceAudit))).toContain(invoiceAudit);
    expect(audits(`#${invoiceAudit}`)).toContain(invoiceAudit);
  });

  it('searches by ref or invoice number', () => {
    expect(audits(invoiceNumber)).toContain(invoiceAudit);
  });

  it('searches by bill number', () => {
    expect(audits(String(billNo))).toContain(billAudit);
  });

  it('searches by contact name', () => {
    expect(audits('Harbour')).toContain(invoiceAudit);
    expect(audits('Searchable Plumber')).toContain(billAudit);
  });

  it('searches by summary', () => {
    expect(audits(`Bill #${billNo}`)).toContain(billAudit);
    expect(audits(`Invoice ${invoiceNumber}`)).toContain(invoiceAudit);
  });

  it('searches by amount', () => {
    expect(audits((invoiceAmount / 100).toFixed(2))).toContain(invoiceAudit);
    expect(audits((billAmount / 100).toFixed(2))).toContain(billAudit);
  });

  it('finds a reversible transaction that is beyond page 1', () => {
    const page1 = listTransactionsPage(1, { page: 1, limit: 25 }, ctx.db);
    expect(page1.rows.some((row) => row.audit_no === buriedAudit)).toBe(false);
    expect(audits(String(billNo))).toContain(buriedAudit);
    expect(audits(`Bill #${billNo}`)).toContain(buriedAudit);
  });

  it('does not return an already reversed transaction', () => {
    expect(reverseTransaction(invoiceAudit, ctx.db).ok).toBe(true);
    expect(audits(String(invoiceAudit))).not.toContain(invoiceAudit);
  });
});

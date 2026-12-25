import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createInvoice, saveBill } from '../src/main/services/accounts';
import { listFees, removeFee, saveFee } from '../src/main/services/portfolio';
import { ADMIN_ELEVATED_CHANNELS } from '../src/main/sessionGate';

describe('portfolio fees', () => {
  const ctx = createTestDb('fees-remove');
  afterAll(() => ctx.close());

  it('keeps type and status when an edited fee is saved, and new fees stay Manual and On', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO fees (business_id, name, charging, type, value_cents, price_mode, account_name, active)
       VALUES (1, 'Call out', 'Per job', 'Automatic', 5000, 'exclusive', '', 0)`
    ).run();
    const fee = listFees(1, db).find((row) => row.name === 'Call out')!;

    const saved = saveFee(
      {
        id: fee.id,
        business_id: 1,
        name: 'Call out fee',
        charging: 'Per job',
        type: 'Manual',
        value_cents: 5500,
        active: 1,
      },
      db
    );
    expect(saved.ok).toBe(true);
    expect(saved.fee?.type).toBe('Automatic');
    expect(saved.fee?.active).toBe(0);
    expect(saved.fee?.value_cents).toBe(5500);

    const created = saveFee(
      {
        business_id: 1,
        name: 'New fee',
        charging: 'Per hour',
        type: 'Automatic',
        value_cents: 1000,
        active: 0,
      },
      db
    );
    expect(created.ok).toBe(true);
    expect(created.fee?.type).toBe('Manual');
    expect(created.fee?.active).toBe(1);
  });

  it('removes only the fee for the current business and leaves invoices and bills unchanged', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type)
       VALUES (1, 100, 'Fees', 'Income')`
    ).run();
    db.prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type)
       VALUES (1, 400, 'Materials', 'Expense')`
    ).run();
    const income = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number };
    const expense = db.prepare(`SELECT id FROM chart_accounts WHERE number = 400`).get() as { id: number };
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('SUP0001', 1, 'Contractor', 'Supply Co', 'Supply', 'Co')`
    ).run();
    const supplier = db.prepare(`SELECT id FROM contacts WHERE folio_code = 'SUP0001'`).get() as {
      id: number;
    };

    const fee = saveFee(
      {
        business_id: 1,
        name: 'Inspection',
        charging: 'Per job',
        value_cents: 12000,
        account_id: income.id,
      },
      db
    ).fee!;

    const invoice = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        chart_account_id: income.id,
        is_draft: true,
        due_date: '2099-01-15',
        lines: [{ description: 'Inspection', quantity: 1, unit_price_cents: 12000, tax_code_id: 1 }],
      },
      db
    );
    expect(invoice.ok).toBe(true);

    const bill = saveBill(
      {
        business_id: 1,
        supplier_id: supplier.id,
        chart_account_id: expense.id,
        created_date: '2026-12-25',
        due_date: '2099-01-15',
        lines: [{ description: 'Inspection', quantity: 1, unit_price_cents: 12000, tax_code_id: 1 }],
      },
      db
    );
    expect(bill.ok).toBe(true);

    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (2, 'Other', 'Other Pty', 1, 'Green', 1)`
    ).run();
    const other = saveFee(
      { business_id: 2, name: 'Inspection', charging: 'Per job', value_cents: 12000 },
      db
    ).fee!;

    const invoiceCount = (db.prepare('SELECT COUNT(*) AS n FROM invoices').get() as { n: number }).n;
    const billCount = (db.prepare('SELECT COUNT(*) AS n FROM bills').get() as { n: number }).n;
    const accountCount = (db.prepare('SELECT COUNT(*) AS n FROM chart_accounts').get() as { n: number }).n;

    expect(removeFee(fee.id, 2, db).ok).toBe(false);
    expect(removeFee(fee.id, 1, db).ok).toBe(true);
    expect(listFees(1, db).some((row) => row.id === fee.id)).toBe(false);
    expect(listFees(2, db).some((row) => row.id === other.id)).toBe(true);
    expect((db.prepare('SELECT COUNT(*) AS n FROM invoices').get() as { n: number }).n).toBe(invoiceCount);
    expect((db.prepare('SELECT COUNT(*) AS n FROM bills').get() as { n: number }).n).toBe(billCount);
    expect((db.prepare('SELECT COUNT(*) AS n FROM chart_accounts').get() as { n: number }).n).toBe(
      accountCount
    );
    const audit = db
      .prepare(`SELECT text FROM audit_log WHERE text = ?`)
      .get('Admin removed fee Inspection') as { text: string } | undefined;
    expect(audit?.text).toBe('Admin removed fee Inspection');
    expect(ADMIN_ELEVATED_CHANNELS.has('portfolio:removeFee')).toBe(true);
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  createInvoice,
  previewCategoryInvoiceNumber,
} from '../src/main/services/accounts';
import { saveSettings, getAllSettings } from '../src/main/services/settings';
import { formatCategoryInvoiceNumber } from '../src/shared/invoiceNumber';

function addAccount(
  db: ReturnType<typeof createTestDb>['db'],
  businessId: number,
  number: number,
  name: string
): number {
  db.prepare(
    `INSERT INTO chart_accounts (business_id, number, name, type)
     VALUES (?, ?, ?, 'Income')`
  ).run(businessId, number, name);
  return (
    db
      .prepare(`SELECT id FROM chart_accounts WHERE business_id = ? AND number = ?`)
      .get(businessId, number) as { id: number }
  ).id;
}

function invoiceInput(chartAccountId: number, clientId = 1) {
  return {
    business_id: 1,
    client_id: clientId,
    property_id: 1,
    chart_account_id: chartAccountId,
    is_draft: true,
    price_mode: 'inclusive' as const,
    due_date: '2099-01-15',
    lines: [
      {
        description: 'Work',
        quantity: 1,
        unit_price_cents: 11000,
        tax_code_id: 1,
      },
    ],
  };
}

function insertDraft(
  db: ReturnType<typeof createTestDb>['db'],
  number: string,
  businessId = 1,
  clientId = 1
) {
  db.prepare(
    `INSERT INTO invoices
     (business_id, number, client_id, property_id, issue_date, due_date, is_draft)
     VALUES (?, ?, ?, ?, '2026-12-25', '2099-01-15', 1)`
  ).run(businessId, number, clientId, businessId === 1 ? 1 : null);
}

describe('invoice start number', () => {
  const ctx = createTestDb('inv-start');
  afterAll(() => ctx.close());

  it('starts every category at 50 and counts each category separately', () => {
    const { db } = ctx;
    const acc100 = addAccount(db, 1, 100, 'Fees');
    const acc110 = addAccount(db, 1, 110, 'Other income');

    const first = createInvoice(invoiceInput(acc100), db);
    expect(first.ok).toBe(true);
    expect(first.invoice!.number).toBe('00001001');

    saveSettings({ invoice_start_number: 50 }, db);
    expect(getAllSettings(db).invoice_start_number).toBe(50);

    expect(previewCategoryInvoiceNumber(1, acc100, db).number).toBe('00010050');
    expect(previewCategoryInvoiceNumber(1, acc110, db).number).toBe('00011050');

    const inv100 = createInvoice(invoiceInput(acc100), db);
    const inv110 = createInvoice(invoiceInput(acc110), db);
    expect(inv100.ok).toBe(true);
    expect(inv110.ok).toBe(true);
    expect(inv100.invoice!.number).toBe(formatCategoryInvoiceNumber(100, 50));
    expect(inv110.invoice!.number).toBe(formatCategoryInvoiceNumber(110, 50));

    const inv100b = createInvoice(invoiceInput(acc100), db);
    const inv110b = createInvoice(invoiceInput(acc110), db);
    expect(inv100b.invoice!.number).toBe('00010051');
    expect(inv110b.invoice!.number).toBe('00011051');

    const kept = db
      .prepare(`SELECT number FROM invoices WHERE number = ?`)
      .get('00001001') as { number: string } | undefined;
    expect(kept?.number).toBe('00001001');

    const audit = db
      .prepare(`SELECT text FROM audit_log WHERE text LIKE 'Admin set invoice start number%'`)
      .get() as { text: string } | undefined;
    expect(audit?.text).toBe('Admin set invoice start number to 50');
  });

  it('rejects start 70 when a draft already uses that sequence and saves nothing', () => {
    const { db } = ctx;
    insertDraft(db, '00010070');
    const before = db
      .prepare(
        `SELECT next_seq FROM invoice_category_counters WHERE business_id = 1 AND account_number = 100`
      )
      .get() as { next_seq: number };

    expect(() => saveSettings({ invoice_start_number: 70, next_job_no: 9999 }, db)).toThrow(
      'Invoice number already exists'
    );

    expect(getAllSettings(db).invoice_start_number).toBe(50);
    expect(getAllSettings(db).next_job_no).not.toBe(9999);
    const after = db
      .prepare(
        `SELECT next_seq FROM invoice_category_counters WHERE business_id = 1 AND account_number = 100`
      )
      .get() as { next_seq: number };
    expect(after.next_seq).toBe(before.next_seq);
  });

  it('skips an existing next number and leaves counters alone when other settings save', () => {
    const { db } = ctx;
    const acc100 = (
      db.prepare(`SELECT id FROM chart_accounts WHERE business_id = 1 AND number = 100`).get() as {
        id: number;
      }
    ).id;
    insertDraft(db, '00010052');
    expect(previewCategoryInvoiceNumber(1, acc100, db).number).toBe('00010053');

    const created = createInvoice(invoiceInput(acc100), db);
    expect(created.ok).toBe(true);
    expect(created.invoice!.number).toBe('00010053');

    const seqBefore = (
      db
        .prepare(
          `SELECT next_seq FROM invoice_category_counters WHERE business_id = 1 AND account_number = 100`
        )
        .get() as { next_seq: number }
    ).next_seq;

    saveSettings({ next_job_no: 2002, next_bill_no: 2002 }, db);
    expect(getAllSettings(db).invoice_start_number).toBe(50);
    const seqAfter = (
      db
        .prepare(
          `SELECT next_seq FROM invoice_category_counters WHERE business_id = 1 AND account_number = 100`
        )
        .get() as { next_seq: number }
    ).next_seq;
    expect(seqAfter).toBe(seqBefore);
    expect(previewCategoryInvoiceNumber(1, acc100, db).number).toBe('00010054');
  });

  it('uses the saved start number for a business and account created later', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (2, 'Later Biz', 'Later Biz Pty', 1, 'Green', 1)`
    ).run();
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('CLI0002', 2, 'Client', 'Later Client', 'Later', 'Client')`
    ).run();
    const laterClient = db
      .prepare(`SELECT id FROM contacts WHERE folio_code = 'CLI0002'`)
      .get() as { id: number };
    const acc100 = addAccount(db, 2, 100, 'Fees');
    const acc120 = addAccount(db, 1, 120, 'Later account');

    expect(previewCategoryInvoiceNumber(2, acc100, db).number).toBe('00010050');
    expect(previewCategoryInvoiceNumber(1, acc120, db).number).toBe('00012050');

    const later = createInvoice(
      {
        ...invoiceInput(acc100, laterClient.id),
        business_id: 2,
        property_id: null,
      },
      db
    );
    expect(later.ok).toBe(true);
    expect(later.invoice!.number).toBe('00010050');

    const laterAcc = createInvoice(invoiceInput(acc120), db);
    expect(laterAcc.ok).toBe(true);
    expect(laterAcc.invoice!.number).toBe('00012050');
  });

  it('accepts whole numbers from 1 only', () => {
    const { db } = ctx;
    expect(() => saveSettings({ invoice_start_number: 0 }, db)).toThrow(
      'Invoice start number must be a whole number from 1.'
    );
    expect(() => saveSettings({ invoice_start_number: 1.5 }, db)).toThrow(
      'Invoice start number must be a whole number from 1.'
    );
    expect(getAllSettings(db).invoice_start_number).toBe(50);
  });
});

describe('invoice start number after existing invoices', () => {
  const ctx = createTestDb('inv-start-seven');
  afterAll(() => ctx.close());

  it('uses sequence 50 after 7 invoices already exist', () => {
    const { db } = ctx;
    const acc100 = addAccount(db, 1, 100, 'Fees');
    const acc110 = addAccount(db, 1, 110, 'Other income');

    for (let i = 0; i < 7; i++) {
      const created = createInvoice(invoiceInput(acc100), db);
      expect(created.ok).toBe(true);
    }
    const seventh = db
      .prepare(`SELECT number FROM invoices WHERE business_id = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { number: string };
    expect(seventh.number).toBe('00001007');

    const counterBefore = db
      .prepare(
        `SELECT next_seq FROM invoice_category_counters WHERE business_id = 1 AND account_number = 100`
      )
      .get() as { next_seq: number };
    expect(counterBefore.next_seq).toBe(8);

    saveSettings({ invoice_start_number: 50 }, db);

    const counters = db
      .prepare(
        `SELECT account_number, next_seq FROM invoice_category_counters WHERE business_id = 1 ORDER BY account_number`
      )
      .all() as Array<{ account_number: number; next_seq: number }>;
    expect(counters.find((row) => row.account_number === 100)?.next_seq).toBe(50);

    expect(previewCategoryInvoiceNumber(1, acc100, db).number).toBe('00010050');
    expect(previewCategoryInvoiceNumber(1, acc110, db).number).toBe('00011050');

    const next100 = createInvoice(invoiceInput(acc100), db);
    const next110 = createInvoice(invoiceInput(acc110), db);
    expect(next100.invoice!.number).toBe('00010050');
    expect(next110.invoice!.number).toBe('00011050');

    const kept = db
      .prepare(`SELECT COUNT(*) AS n FROM invoices WHERE business_id = 1 AND number = '00001007'`)
      .get() as { n: number };
    expect(kept.n).toBe(1);
  });
});

describe('invoice start number repairs counters left behind', () => {
  const ctx = createTestDb('inv-start-behind');
  afterAll(() => ctx.close());

  it('uses sequence 50 when the setting is 50 and the category counter is still 8', () => {
    const { db } = ctx;
    const acc100 = addAccount(db, 1, 100, 'Fees');
    for (let i = 0; i < 7; i++) {
      expect(createInvoice(invoiceInput(acc100), db).ok).toBe(true);
    }
    db.prepare(
      `INSERT INTO settings (key, value) VALUES ('invoice_start_number', '50')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run();

    expect(previewCategoryInvoiceNumber(1, acc100, db).number).toBe('00010050');

    saveSettings({ invoice_start_number: 50 }, db);
    const counter = db
      .prepare(
        `SELECT next_seq FROM invoice_category_counters WHERE business_id = 1 AND account_number = 100`
      )
      .get() as { next_seq: number };
    expect(counter.next_seq).toBe(50);
    expect(createInvoice(invoiceInput(acc100), db).invoice!.number).toBe('00010050');
  });
});


import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

process.env.CN_TODAY = '2026-12-22';

import { createTestDb } from './helpers/testDb';
import {
  createInvoice,
  getInvoiceByNumber,
  getInvoiceStats,
  listInvoicesPage,
  listTransactionsPage,
  markInvoiceIssued,
  receiveInvoicePayment,
  reverseTransaction,
} from '../src/main/services/accounts';
import { getContactFolio } from '../src/main/services/contacts';
import { renderInvoiceHtml } from '../src/main/services/documents';
import { runReport } from '../src/main/services/reports';
import { allocateReceiptGstCents } from '../src/shared/invoicePay';
import { formatMoney } from '../src/shared/calc';

function issueInvoice(db: Database.Database, cents: number) {
  db.prepare(
    `INSERT OR IGNORE INTO chart_accounts (business_id, number, name, type)
     VALUES (1, 100, 'Fees', 'Income')`
  ).run();
  const acc = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as {
    id: number;
  };
  const created = createInvoice(
    {
      business_id: 1,
      client_id: 1,
      property_id: 1,
      chart_account_id: acc.id,
      is_draft: true,
      price_mode: 'inclusive',
      issue_date: '2026-12-01',
      due_date: '2026-12-20',
      lines: [
        {
          description: 'Partial pay work',
          quantity: 1,
          unit_price_cents: cents,
          tax_code_id: 1,
        },
      ],
    },
    db
  );
  expect(created.ok).toBe(true);
  const number = created.invoice!.number;
  markInvoiceIssued(number, 1, db);
  return getInvoiceByNumber(number, 1, db)!;
}

describe('partial invoice payments', () => {
  const ctx = createTestDb('partial-pay');

  beforeAll(() => {
    process.env.CN_TODAY = '2026-12-22';
  });

  afterAll(() => ctx.close());

  it('receives 30 then 20 then 50, reverses the middle receipt, and rejects overpay and a second full receive', () => {
    const { db } = ctx;
    const inv = issueInvoice(db, 10000);
    expect(inv.total_cents).toBe(10000);
    expect(inv.amount_paid_cents || 0).toBe(0);
    expect(inv.paid_date).toBeNull();
    const htmlUnpaid = renderInvoiceHtml(inv.number, 1, undefined, db);
    expect(htmlUnpaid).not.toContain('Paid to date');
    expect(htmlUnpaid).not.toContain('Balance due');

    const gst1 = allocateReceiptGstCents(inv.total_cents, inv.gst_cents, 0, 3000);
    const gst2 = allocateReceiptGstCents(inv.total_cents, inv.gst_cents, 3000, 2000);
    const gst3 = allocateReceiptGstCents(inv.total_cents, inv.gst_cents, 5000, 5000);

    const first = receiveInvoicePayment(inv.number, 1, '2026-12-01', 3000, db);
    expect(first.ok).toBe(true);
    let row = getInvoiceByNumber(inv.number, 1, db)!;
    expect(row.amount_paid_cents).toBe(3000);
    expect(row.paid_date).toBeNull();
    expect(row.total_cents - row.amount_paid_cents).toBe(7000);
    expect(listInvoicesPage(1, { status: 'Partially paid', limit: 50 }, db).rows.map((r) => r.number)).toContain(
      inv.number
    );
    expect(listInvoicesPage(1, { status: 'Due', limit: 50 }, db).rows.map((r) => r.number)).toContain(inv.number);
    expect(getInvoiceStats(1, db).total_due_cents).toBe(7000);
    let folio = getContactFolio(1, db)!;
    expect(folio.rows.filter((r) => r.type === 'Receipt' && r.ref === inv.number)).toHaveLength(1);
    expect(folio.summary.balance_cents).toBe(7000);
    expect(
      listTransactionsPage(1, { limit: 50, q: inv.number }, db).rows.filter((t) => t.type === 'Receipt')
    ).toHaveLength(1);
    expect(runReport('gst_summary', 1, {}, db).rows[0].cells[1]).toBe(formatMoney(gst1));
    const html1 = renderInvoiceHtml(inv.number, 1, undefined, db);
    expect(html1).toContain('Paid to date');
    expect(html1).toContain(formatMoney(3000));
    expect(html1).toContain('Balance due');
    expect(html1).toContain(formatMoney(7000));

    const second = receiveInvoicePayment(inv.number, 1, '2026-12-10', 2000, db);
    expect(second.ok).toBe(true);
    row = getInvoiceByNumber(inv.number, 1, db)!;
    expect(row.amount_paid_cents).toBe(5000);
    expect(row.paid_date).toBeNull();
    expect(getInvoiceStats(1, db).total_due_cents).toBe(5000);
    folio = getContactFolio(1, db)!;
    expect(folio.rows.filter((r) => r.type === 'Receipt' && r.ref === inv.number)).toHaveLength(2);
    expect(folio.summary.balance_cents).toBe(5000);
    expect(
      listTransactionsPage(1, { limit: 50, q: inv.number }, db).rows.filter((t) => t.type === 'Receipt')
    ).toHaveLength(2);
    expect(runReport('gst_summary', 1, {}, db).rows[0].cells[1]).toBe(formatMoney(gst1 + gst2));

    const third = receiveInvoicePayment(inv.number, 1, '2026-12-20', 5000, db);
    expect(third.ok).toBe(true);
    row = getInvoiceByNumber(inv.number, 1, db)!;
    expect(row.amount_paid_cents).toBe(10000);
    expect(row.paid_date).toBe('2026-12-20');
    expect(getInvoiceStats(1, db).total_due_cents).toBe(0);
    expect(listInvoicesPage(1, { status: 'Paid', limit: 50 }, db).rows.map((r) => r.number)).toContain(inv.number);
    folio = getContactFolio(1, db)!;
    expect(folio.rows.filter((r) => r.type === 'Receipt' && r.ref === inv.number)).toHaveLength(3);
    expect(folio.summary.balance_cents).toBe(0);
    expect(
      listTransactionsPage(1, { limit: 50, q: inv.number }, db).rows.filter((t) => t.type === 'Receipt')
    ).toHaveLength(3);
    expect(runReport('gst_summary', 1, {}, db).rows[0].cells[1]).toBe(formatMoney(gst1 + gst2 + gst3));
    expect(gst1 + gst2 + gst3).toBe(inv.gst_cents);
    const htmlPaid = renderInvoiceHtml(inv.number, 1, undefined, db);
    expect(htmlPaid).not.toContain('Paid to date');
    expect(htmlPaid).not.toContain('Balance due');

    const receipts = db
      .prepare(
        `SELECT audit_no, date, amount_cents FROM transactions
         WHERE invoice_id = ? AND type = 'Receipt' AND voided_at IS NULL
         ORDER BY date ASC, audit_no ASC`
      )
      .all(row.id) as Array<{ audit_no: number; date: string; amount_cents: number }>;
    expect(receipts.map((r) => r.amount_cents)).toEqual([3000, 2000, 5000]);

    const reversed = reverseTransaction(receipts[1].audit_no, db);
    expect(reversed.ok).toBe(true);
    row = getInvoiceByNumber(inv.number, 1, db)!;
    expect(row.amount_paid_cents).toBe(8000);
    expect(row.paid_date).toBeNull();
    expect(row.total_cents - row.amount_paid_cents).toBe(2000);
    expect(getInvoiceStats(1, db).total_due_cents).toBe(2000);
    folio = getContactFolio(1, db)!;
    expect(folio.rows.filter((r) => r.type === 'Receipt' && r.ref === inv.number)).toHaveLength(2);
    expect(folio.summary.balance_cents).toBe(2000);
    expect(
      listTransactionsPage(1, { limit: 50, q: inv.number }, db).rows.filter((t) => t.type === 'Receipt')
    ).toHaveLength(2);
    const gstAfterReverse =
      allocateReceiptGstCents(inv.total_cents, inv.gst_cents, 0, 3000) +
      allocateReceiptGstCents(inv.total_cents, inv.gst_cents, 3000, 5000);
    expect(runReport('gst_summary', 1, {}, db).rows[0].cells[1]).toBe(formatMoney(gstAfterReverse));
    const htmlReversed = renderInvoiceHtml(inv.number, 1, undefined, db);
    expect(htmlReversed).toContain('Paid to date');
    expect(htmlReversed).toContain(formatMoney(8000));
    expect(htmlReversed).toContain('Balance due');
    expect(htmlReversed).toContain(formatMoney(2000));

    const over = receiveInvoicePayment(inv.number, 1, '2026-12-21', 2001, db);
    expect(over.ok).toBe(false);
    expect(over.error).toMatch(/more than the balance/i);
    expect(getInvoiceByNumber(inv.number, 1, db)!.amount_paid_cents).toBe(8000);

    const full = receiveInvoicePayment(inv.number, 1, '2026-12-21', db);
    expect(full.ok).toBe(true);
    const again = receiveInvoicePayment(inv.number, 1, '2026-12-21', db);
    expect(again.ok).toBe(false);
    expect(again.error).toMatch(/already paid/i);
    expect(getInvoiceByNumber(inv.number, 1, db)!.amount_paid_cents).toBe(10000);
    expect(getInvoiceByNumber(inv.number, 1, db)!.paid_date).toBe('2026-12-21');
  });
});

describe('invoice amount_paid migration', () => {
  it('keeps existing paid invoices paid and unpaid invoices unpaid', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-mig-'));
    const dbPath = path.join(dir, 'data.db');
    const db = new Database(dbPath);
    db.pragma('foreign_keys = ON');
    db.exec(
      `CREATE TABLE IF NOT EXISTS _migrations (
         name TEXT PRIMARY KEY,
         applied_at TEXT NOT NULL DEFAULT (datetime('now'))
       );`
    );
    const migDir = path.join(process.cwd(), 'migrations');
    const files = fs
      .readdirSync(migDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      if (file === '014_invoice_amount_paid.sql') continue;
      const sql = fs.readFileSync(path.join(migDir, file), 'utf-8');
      db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
      }).immediate();
    }
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (1, 'Test Biz', 'Test Biz Pty', 1, 'Blue', 0)`
    ).run();
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('CLI0001', 1, 'Client', 'Harbour Realty', 'Harbour', 'Realty')`
    ).run();
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, reference, issue_date, due_date, is_draft, paid_date, total_cents)
       VALUES (1, 'PAID-OLD', 1, 'General', '2026-11-01', '2026-11-15', 0, '2026-11-20', 4400)`
    ).run();
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, reference, issue_date, due_date, is_draft, paid_date, total_cents)
       VALUES (1, 'UNPAID-OLD', 1, 'General', '2026-11-02', '2026-11-16', 0, NULL, 3300)`
    ).run();

    const sql014 = fs.readFileSync(path.join(migDir, '014_invoice_amount_paid.sql'), 'utf-8');
    db.transaction(() => {
      db.exec(sql014);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run('014_invoice_amount_paid.sql');
    }).immediate();

    const paid = db
      .prepare(`SELECT paid_date, amount_paid_cents, total_cents FROM invoices WHERE number = 'PAID-OLD'`)
      .get() as { paid_date: string | null; amount_paid_cents: number; total_cents: number };
    const unpaid = db
      .prepare(`SELECT paid_date, amount_paid_cents, total_cents FROM invoices WHERE number = 'UNPAID-OLD'`)
      .get() as { paid_date: string | null; amount_paid_cents: number; total_cents: number };
    expect(paid.paid_date).toBe('2026-11-20');
    expect(paid.amount_paid_cents).toBe(4400);
    expect(unpaid.paid_date).toBeNull();
    expect(unpaid.amount_paid_cents).toBe(0);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

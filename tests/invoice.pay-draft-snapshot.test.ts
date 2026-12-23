import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  createInvoice,
  getInvoiceByNumber,
  markInvoiceIssued,
  receiveInvoicePayment,
} from '../src/main/services/accounts';
import { renderInvoiceHtml } from '../src/main/services/documents';

describe('receiveInvoicePayment draft snapshot', () => {
  const ctx = createTestDb('paydraft');
  afterAll(() => ctx.close());

  it('issues a draft through the same snapshot path before recording payment', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type)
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
      db
    );
    expect(created.ok).toBe(true);
    const number = created.invoice!.number;

    const draftPay = receiveInvoicePayment(number, 1, '2026-12-22', db);
    expect(draftPay.ok).toBe(false);

    markInvoiceIssued(number, 1, db);
    const paid = receiveInvoicePayment(number, 1, '2026-12-22', db);
    expect(paid.ok).toBe(true);

    const inv = getInvoiceByNumber(number, 1, db)!;
    expect(inv.is_draft).toBe(0);
    expect(inv.paid_date).toBe('2026-12-22');

    const snap = db
      .prepare('SELECT doc_snapshot_json FROM invoices WHERE number = ? AND business_id = 1')
      .get(number) as { doc_snapshot_json: string | null };
    expect(snap.doc_snapshot_json).toBeTruthy();

    const html1 = renderInvoiceHtml(number, 1, undefined, db);
    db.prepare(`UPDATE businesses SET bank_name = 'Changed After Pay' WHERE id = 1`).run();
    const html2 = renderInvoiceHtml(number, 1, undefined, db);
    expect(html2).toBe(html1);
    expect(html1).not.toContain('Changed After Pay');
  });

  it('still records payment for an invoice already issued with a snapshot', () => {
    const { db } = ctx;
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
        due_date: '2099-01-15',
        lines: [
          {
            description: 'Issued work',
            quantity: 1,
            unit_price_cents: 22000,
            tax_code_id: 1,
          },
        ],
      },
      db
    );
    const number = created.invoice!.number;
    markInvoiceIssued(number, 1, db);
    const before = db
      .prepare('SELECT doc_snapshot_json FROM invoices WHERE number = ? AND business_id = 1')
      .get(number) as { doc_snapshot_json: string | null };

    const paid = receiveInvoicePayment(number, 1, '2026-12-22', db);
    expect(paid.ok).toBe(true);
    const after = db
      .prepare('SELECT paid_date, doc_snapshot_json FROM invoices WHERE number = ? AND business_id = 1')
      .get(number) as { paid_date: string | null; doc_snapshot_json: string | null };
    expect(after.paid_date).toBe('2026-12-22');
    expect(after.doc_snapshot_json).toBe(before.doc_snapshot_json);
  });
});

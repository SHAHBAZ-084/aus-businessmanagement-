import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createInvoice, markInvoiceIssued, getInvoiceByNumber } from '../src/main/services/accounts';
import { renderInvoiceHtml } from '../src/main/services/documents';

describe('document snapshots', () => {
  const ctx = createTestDb('doc-snap');

  afterAll(() => ctx.close());

  it('issued invoice print is unchanged after business bank/ABN change', () => {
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

    markInvoiceIssued(number, 1, db);
    const html1 = renderInvoiceHtml(number, 1, undefined, db);

    db.prepare(
      `UPDATE businesses SET abn = '99 999 999 999', bank_name = 'Changed Bank',
       address = '9 New St', bsb = '000-000', account_no = '999999' WHERE id = 1`
    ).run();

    const html2 = renderInvoiceHtml(number, 1, undefined, db);
    expect(html2).toBe(html1);
    expect(html1).not.toContain('Changed Bank');
    expect(html1).not.toContain('99 999 999 999');
  });

  it('draft invoice still shows live business data', () => {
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
            description: 'Draft work',
            quantity: 1,
            unit_price_cents: 5500,
            tax_code_id: 1,
          },
        ],
      },
      db
    );
    expect(created.ok).toBe(true);
    const number = created.invoice!.number;
    const inv = getInvoiceByNumber(number, 1, db)!;
    expect(inv.is_draft).toBe(1);

    db.prepare(`UPDATE businesses SET bank_name = 'Live Bank Draft' WHERE id = 1`).run();
    const html = renderInvoiceHtml(number, 1, undefined, db);
    expect(html).toContain('Live Bank Draft');
  });
});

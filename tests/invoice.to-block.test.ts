import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createInvoice, getInvoiceByNumber, updateDraftInvoice } from '../src/main/services/accounts';
import { renderInvoiceHtml } from '../src/main/services/documents';
import {
  invoiceAddressLines,
  invoiceRecipientName,
} from '../src/shared/invoiceTo';

describe('invoice To block', () => {
  const ctx = createTestDb('inv-to');
  afterAll(() => ctx.close());

  it('splits a one-line billing address and keeps owner or company names separate', () => {
    expect(invoiceAddressLines('PO Box 1219, Kingscliff, NSW 2487')).toEqual([
      'PO Box 1219,',
      'Kingscliff, NSW 2487',
    ]);
    expect(invoiceAddressLines('PO Box 1219\nKingscliff, NSW 2487')).toEqual([
      'PO Box 1219',
      'Kingscliff, NSW 2487',
    ]);
    expect(
      invoiceRecipientName({
        contactMode: 'Owner',
        firstName: 'Ada',
        lastName: 'Nguyen',
        company: 'Suite Studios',
      })
    ).toBe('Ada Nguyen');
    expect(
      invoiceRecipientName({
        contactMode: 'Company',
        firstName: 'Ada',
        lastName: 'Nguyen',
        company: 'Suite Studios',
      })
    ).toBe('Suite Studios');
    expect(
      invoiceRecipientName({
        contactMode: 'Company',
        firstName: 'Ada',
        lastName: 'Nguyen',
        company: '',
      })
    ).toBe('');
  });

  it('saves the Owner or Company choice and renders the To block', () => {
    const { db } = ctx;
    db.prepare(
      `UPDATE contacts SET first_name = 'Ada', last_name = 'Nguyen', company = 'Suite Studios',
       billing_address = 'PO Box 1219, Kingscliff, NSW 2487' WHERE id = 1`
    ).run();
    db.prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type)
       VALUES (1, 100, 'Fees', 'Income')`
    ).run();
    const acc = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number };

    const created = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        chart_account_id: acc.id,
        contact_mode: 'Company',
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
    expect(created.invoice!.contact_mode).toBe('Company');

    const html = renderInvoiceHtml(created.invoice!.number, 1, undefined, db);
    expect(html).toContain('To<br><b>Suite Studios</b><br>PO Box 1219,<br>Kingscliff, NSW 2487');
    expect(html).toContain('<span class="inv-prop">Property:</span><br>Test Building<br>1 Test St');
    expect(html).not.toContain('Suite Studios –');
    expect(html).not.toContain('class="sb"');
    expect(html).toContain('<b>Invoice No:</b>');
    expect(html).toContain('<b>ABN:</b>');

    const updated = updateDraftInvoice(
      created.invoice!.number,
      1,
      {
        client_id: 1,
        property_id: 1,
        chart_account_id: acc.id,
        contact_mode: 'Owner',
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
    expect(updated.ok).toBe(true);
    expect(getInvoiceByNumber(created.invoice!.number, 1, db)?.contact_mode).toBe('Owner');
    const ownerHtml = renderInvoiceHtml(created.invoice!.number, 1, undefined, db);
    expect(ownerHtml).toContain('<b>Ada Nguyen</b>');
    expect(ownerHtml).not.toContain('<b>Suite Studios</b>');
  });

  it('defaults new invoices to Owner and still saves when the chosen name is empty', () => {
    const { db } = ctx;
    db.prepare(`UPDATE contacts SET first_name = '', last_name = '', company = 'Suite Studios' WHERE id = 1`).run();
    const acc = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number };
    const created = createInvoice(
      {
        business_id: 1,
        client_id: 1,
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
    expect(created.invoice!.contact_mode).toBe('Owner');
    const html = renderInvoiceHtml(created.invoice!.number, 1, undefined, db);
    expect(html).toContain('<p class="inv-to">To<br>PO Box 1219,');
    expect(html).not.toContain('<b>Suite Studios</b>');
    expect(html).not.toContain('Property:');
  });
});

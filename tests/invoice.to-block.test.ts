import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createTestDb } from './helpers/testDb';
import {
  createInvoice,
  getInvoiceByNumber,
  markInvoiceIssued,
  updateDraftInvoice,
} from '../src/main/services/accounts';
import { renderInvoiceHtml } from '../src/main/services/documents';
import {
  invoiceAddressLines,
  invoicePropertyLines,
  invoiceRecipientName,
} from '../src/shared/invoiceTo';

describe('invoice To block', () => {
  const ctx = createTestDb('inv-to');
  afterAll(() => ctx.close());

  it('keeps each address on one line and keeps owner or company names separate', () => {
    expect(invoiceAddressLines('PO Box 1219, Kingscliff, NSW 2487')).toEqual([
      'PO Box 1219, Kingscliff, NSW 2487',
    ]);
    expect(invoiceAddressLines('PO Box 1219\nKingscliff, NSW 2487')).toEqual([
      'PO Box 1219, Kingscliff, NSW 2487',
    ]);
    expect(invoiceAddressLines('WEST wing 2 ,\n32 north dha lahore')).toEqual([
      'WEST wing 2, 32 north dha lahore',
    ]);
    expect(
      invoicePropertyLines({
        propertyId: 1,
        buildingName: 'Test Building',
        address: 'WEST wing 2 ,\n32 north dha lahore',
      })
    ).toEqual(['Test Building', 'WEST wing 2, 32 north dha lahore']);
    expect(
      invoicePropertyLines({
        propertyId: 1,
        buildingName: '  ',
        address: '',
      })
    ).toEqual([]);
    expect(invoicePropertyLines({ propertyId: null, buildingName: 'Test Building', address: '1 Test St' })).toEqual(
      []
    );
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
    expect(html).toContain(
      'To<br><b>Suite Studios</b><br>PO Box 1219, Kingscliff, NSW 2487'
    );
    expect(html).not.toContain('PO Box 1219,<br>Kingscliff');
    expect(html).toContain('PO Box 1219, Kingscliff, NSW 2487<br>Test Building<br>1 Test St');
    expect(html).not.toContain('Property:');
    expect(html).not.toContain('inv-prop');
    expect(html).toContain('class="inv-head"');
    expect(html.indexOf('class="inv-to"')).toBeLessThan(html.indexOf('<b>Test Biz</b>'));
    expect(html.indexOf('<b>Test Biz</b>')).toBeLessThan(html.indexOf('<b>Invoice No:</b>'));
    expect(created.invoice!.show_client_address).toBe(1);
    expect(created.invoice!.show_mobile).toBe(1);
    expect(created.invoice!.show_building_name).toBe(1);
    expect(created.invoice!.show_property_address).toBe(1);
    expect(
      (
        db.prepare(`SELECT billing_address FROM contacts WHERE id = 1`).get() as {
          billing_address: string;
        }
      ).billing_address
    ).toBe('PO Box 1219, Kingscliff, NSW 2487');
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
    expect(html).toContain('<p class="inv-to">To<br>PO Box 1219, Kingscliff, NSW 2487');
    expect(html).not.toContain('<b>Suite Studios</b>');
    expect(html).not.toContain('Property:');
  });

  it('prints mobile after the client address and leaves out unticked or empty lines', () => {
    const { db } = ctx;
    db.prepare(
      `UPDATE contacts SET first_name = 'Ada', last_name = 'Nguyen', company = 'Suite Studios',
       billing_address = 'PO Box 1219, Kingscliff, NSW 2487', mobile = '0400 111 222' WHERE id = 1`
    ).run();
    const acc = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number };
    const created = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        chart_account_id: acc.id,
        contact_mode: 'Owner',
        is_draft: true,
        price_mode: 'inclusive',
        due_date: '2099-01-15',
        lines: [{ description: 'Work', quantity: 1, unit_price_cents: 11000, tax_code_id: 1 }],
      },
      db
    );
    expect(created.ok).toBe(true);
    const html = renderInvoiceHtml(created.invoice!.number, 1, undefined, db);
    expect(html).toContain(
      'To<br><b>Ada Nguyen</b><br>PO Box 1219, Kingscliff, NSW 2487<br>0400 111 222<br>Test Building<br>1 Test St'
    );
    expect(html).not.toContain('Mobile');

    const updated = updateDraftInvoice(
      created.invoice!.number,
      1,
      {
        client_id: 1,
        property_id: 1,
        chart_account_id: acc.id,
        contact_mode: 'Owner',
        show_client_address: 0,
        show_mobile: 0,
        show_building_name: 0,
        show_property_address: 1,
        due_date: '2099-01-15',
        lines: [{ description: 'Work', quantity: 1, unit_price_cents: 11000, tax_code_id: 1 }],
      },
      db
    );
    expect(updated.ok).toBe(true);
    expect(updated.invoice!.show_client_address).toBe(0);
    expect(updated.invoice!.show_mobile).toBe(0);
    expect(updated.invoice!.show_building_name).toBe(0);
    expect(updated.invoice!.show_property_address).toBe(1);
    const hidden = renderInvoiceHtml(created.invoice!.number, 1, undefined, db);
    expect(hidden).toContain('To<br><b>Ada Nguyen</b><br>1 Test St');
    expect(hidden).not.toContain('PO Box 1219');
    expect(hidden).not.toContain('0400 111 222');
    expect(hidden).not.toContain('Test Building');
    expect(hidden).not.toContain('<br><br>');
  });

  it('keeps saved To choices on an issued invoice and leaves mobile off for invoices issued before the choice existed', () => {
    const { db } = ctx;
    const acc = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number };
    const created = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        chart_account_id: acc.id,
        show_mobile: 1,
        is_draft: true,
        price_mode: 'inclusive',
        due_date: '2099-01-15',
        lines: [{ description: 'Work', quantity: 1, unit_price_cents: 11000, tax_code_id: 1 }],
      },
      db
    );
    expect(created.ok).toBe(true);
    const issued = markInvoiceIssued(created.invoice!.number, 1, '2099-01-15', db);
    expect(issued.ok).toBe(true);
    db.prepare(`UPDATE contacts SET mobile = '0499 000 000' WHERE id = 1`).run();
    const html = renderInvoiceHtml(created.invoice!.number, 1, undefined, db);
    expect(html).toContain('0400 111 222');
    expect(html).not.toContain('0499 000 000');
  });
});

describe('invoice To show migration', () => {
  it('turns mobile off only on invoices that were already issued', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-to-mig-'));
    const db = new Database(path.join(dir, 'data.db'));
    const migDir = path.join(process.cwd(), 'migrations');
    const files = fs.readdirSync(migDir).filter((file) => file.endsWith('.sql')).sort();
    for (const file of files) {
      if (file === '023_invoice_to_show.sql') break;
      db.exec(fs.readFileSync(path.join(migDir, file), 'utf-8'));
    }
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (1, 'Test Biz', 'Test Biz Pty', 3, 'Blue', 0)`
    ).run();
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('CLI0001', 1, 'Client', 'Ada Nguyen', 'Ada', 'Nguyen')`
    ).run();
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, issue_date, due_date, is_draft, price_mode, net_cents, gst_cents, total_cents)
       VALUES (1, '0000001', 1, '2026-01-01', '2026-01-08', 1, 'inclusive', 100, 10, 110)`
    ).run();
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, issue_date, due_date, is_draft, price_mode, net_cents, gst_cents, total_cents)
       VALUES (1, '0000002', 1, '2026-01-01', '2026-01-08', 0, 'inclusive', 100, 10, 110)`
    ).run();
    db.exec(fs.readFileSync(path.join(migDir, '023_invoice_to_show.sql'), 'utf-8'));
    const draft = db.prepare(`SELECT show_client_address, show_mobile, show_building_name, show_property_address FROM invoices WHERE number = '0000001'`).get() as {
      show_client_address: number;
      show_mobile: number;
      show_building_name: number;
      show_property_address: number;
    };
    const issued = db.prepare(`SELECT show_client_address, show_mobile, show_building_name, show_property_address FROM invoices WHERE number = '0000002'`).get() as {
      show_client_address: number;
      show_mobile: number;
      show_building_name: number;
      show_property_address: number;
    };
    expect(draft).toEqual({
      show_client_address: 1,
      show_mobile: 1,
      show_building_name: 1,
      show_property_address: 1,
    });
    expect(issued).toEqual({
      show_client_address: 1,
      show_mobile: 0,
      show_building_name: 1,
      show_property_address: 1,
    });
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});


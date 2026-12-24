import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { deleteClientPermanently } from '../src/main/services/contacts';
import { createInvoice, getInvoiceByNumber } from '../src/main/services/accounts';
import { ADMIN_ELEVATED_CHANNELS } from '../src/main/sessionGate';

describe('delete client permanently', () => {
  const ctx = createTestDb('del-client');

  afterAll(() => ctx.close());

  it('refuses a client with linked records and leaves those records unchanged', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type)
       VALUES (1, 100, 'Fees', 'Income')`
    ).run();
    const account = db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as {
      id: number;
    };
    const created = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        chart_account_id: account.id,
        is_draft: true,
        price_mode: 'inclusive',
        due_date: '2099-01-15',
        lines: [
          {
            description: 'Keep me',
            quantity: 1,
            unit_price_cents: 11000,
            tax_code_id: 1,
          },
        ],
      },
      db
    );
    expect(created.ok).toBe(true);

    const blocked = deleteClientPermanently(1, 'Harbour Realty', db);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/cannot be deleted because they have records:/);
    expect(blocked.error).toMatch(/1 property/);
    expect(blocked.error).toMatch(/1 invoice/);
    expect(db.prepare('SELECT id FROM contacts WHERE id = 1').get()).toBeTruthy();
    expect(db.prepare('SELECT id FROM properties WHERE id = 1').get()).toBeTruthy();
    const invoice = getInvoiceByNumber(created.invoice!.number, 1, db)!;
    expect(invoice.client_name).toBe('Harbour Realty');
    expect(invoice.lines?.[0].description).toBe('Keep me');
  });

  it('deletes a client with no linked records after the name is typed', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('CLI0099', 1, 'Client', 'Empty Customer', 'Empty', 'Customer')`
    ).run();
    const id = (
      db.prepare(`SELECT id FROM contacts WHERE folio_code = 'CLI0099'`).get() as { id: number }
    ).id;

    const unconfirmed = deleteClientPermanently(id, '', db);
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.needsConfirm).toBe(true);
    expect(db.prepare('SELECT id FROM contacts WHERE id = ?').get(id)).toBeTruthy();

    const wrong = deleteClientPermanently(id, 'Someone Else', db);
    expect(wrong.ok).toBe(false);
    expect(db.prepare('SELECT id FROM contacts WHERE id = ?').get(id)).toBeTruthy();

    const deleted = deleteClientPermanently(id, 'Empty Customer', db);
    expect(deleted.ok).toBe(true);
    expect(db.prepare('SELECT id FROM contacts WHERE id = ?').get(id)).toBeUndefined();
    const audit = db
      .prepare(`SELECT text FROM audit_log WHERE text = ?`)
      .get('Admin deleted customer Empty Customer');
    expect(audit).toBeTruthy();
    expect(ADMIN_ELEVATED_CHANNELS.has('contacts:deletePermanent')).toBe(true);
  });
});

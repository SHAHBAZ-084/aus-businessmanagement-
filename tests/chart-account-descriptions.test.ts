import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  listChartAccounts,
  saveChartAccount,
} from '../src/main/services/portfolio';
import { createInvoice, getInvoiceByNumber } from '../src/main/services/accounts';
import {
  formatPresetUnitPriceField,
  lineUnitPriceMatchesPresetAnyMode,
  nextInvoiceLineDescription,
  nextInvoiceLineUnitPrice,
  normalizeAccountDescriptionPresets,
  normalizeAccountDescriptions,
} from '../src/shared/invoicePresets';
import { ADMIN_ELEVATED_CHANNELS } from '../src/main/sessionGate';

describe('chart account invoice descriptions', () => {
  const ctx = createTestDb('coa-desc');

  afterAll(() => ctx.close());

  it('saves ordered presets on one business account and rejects empty or duplicate text', () => {
    const { db } = ctx;
    const empty = saveChartAccount(
      {
        business_id: 1,
        number: 410,
        name: 'Cleaning',
        type: 'Income',
        descriptions: ['Weekly clean', '  '],
      },
      db
    );
    expect(empty.ok).toBe(false);
    expect(empty.error).toMatch(/empty/i);

    const duplicate = saveChartAccount(
      {
        business_id: 1,
        number: 410,
        name: 'Cleaning',
        type: 'Income',
        descriptions: ['Weekly clean', 'weekly clean'],
      },
      db
    );
    expect(duplicate.ok).toBe(false);
    expect(duplicate.error).toMatch(/already/i);

    const saved = saveChartAccount(
      {
        business_id: 1,
        number: 410,
        name: 'Cleaning',
        type: 'Income',
        descriptions: ['Weekly clean', 'End of lease clean', 'Window clean'],
      },
      db
    );
    expect(saved.ok).toBe(true);
    expect(saved.account?.descriptions).toEqual([
      'Weekly clean',
      'End of lease clean',
      'Window clean',
    ]);

    const reordered = saveChartAccount(
      {
        id: saved.account!.id,
        business_id: 1,
        number: 410,
        name: 'Cleaning',
        type: 'Income',
        descriptions: ['Window clean', 'Weekly clean'],
      },
      db
    );
    expect(reordered.ok).toBe(true);
    expect(
      listChartAccounts(1, db).find((account) => account.id === saved.account!.id)?.descriptions
    ).toEqual(['Window clean', 'Weekly clean']);

    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (2, 'Other Biz', 'Other Biz Pty', 1, 'Green', 1)`
    ).run();
    const other = saveChartAccount(
      {
        business_id: 2,
        number: 410,
        name: 'Cleaning',
        type: 'Income',
        descriptions: ['Other business clean'],
      },
      db
    );
    expect(other.ok).toBe(true);
    expect(listChartAccounts(2, db)[0].descriptions).toEqual(['Other business clean']);
    expect(
      listChartAccounts(1, db).find((account) => account.id === saved.account!.id)?.descriptions
    ).toEqual(['Window clean', 'Weekly clean']);
  });

  it('keeps saved invoice line text after presets change', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type)
       VALUES (1, 100, 'Fees', 'Income')`
    ).run();
    const account = listChartAccounts(1, db).find((row) => row.number === 100)!;
    expect(
      saveChartAccount(
        {
          id: account.id,
          business_id: 1,
          number: 100,
          name: 'Fees',
          type: 'Income',
          descriptions: ['Management fee'],
        },
        db
      ).ok
    ).toBe(true);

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
            description: 'Management fee for March',
            quantity: 1,
            unit_price_cents: 11000,
            tax_code_id: 1,
          },
        ],
      },
      db
    );
    expect(created.ok).toBe(true);

    expect(
      saveChartAccount(
        {
          id: account.id,
          business_id: 1,
          number: 100,
          name: 'Fees',
          type: 'Income',
          descriptions: ['Changed preset'],
        },
        db
      ).ok
    ).toBe(true);

    const invoice = getInvoiceByNumber(created.invoice!.number, 1, db)!;
    expect(invoice.lines?.[0].description).toBe('Management fee for March');
  });

  it('replaces only empty or unedited preset text when the account changes', () => {
    expect(nextInvoiceLineDescription('', ['Old default'], ['New default'])).toBe('New default');
    expect(nextInvoiceLineDescription('Old default', ['Old default'], ['New default'])).toBe(
      'New default'
    );
    expect(nextInvoiceLineDescription('Typed by user', ['Old default'], ['New default'])).toBe(
      'Typed by user'
    );
    expect(nextInvoiceLineDescription('Old default', ['Old default'], [])).toBe('');
    expect(normalizeAccountDescriptions(['One', 'Two']).ok).toBe(true);
    expect(ADMIN_ELEVATED_CHANNELS.has('portfolio:saveAccount')).toBe(true);
  });

  it('stores optional GST-exclusive preset unit prices with descriptions', () => {
    const { db } = ctx;
    const saved = saveChartAccount(
      {
        business_id: 1,
        number: 420,
        name: 'Strata',
        type: 'Income',
        description_presets: [
          { description: 'Admin fee', unit_price_cents: 10000 },
          { description: 'Extra visit', unit_price: null },
        ],
      },
      db
    );
    expect(saved.ok).toBe(true);
    expect(saved.account?.description_presets).toEqual([
      { description: 'Admin fee', unit_price_cents: 10000 },
      { description: 'Extra visit', unit_price_cents: null },
    ]);
    const negative = saveChartAccount(
      {
        business_id: 1,
        number: 421,
        name: 'Bad',
        type: 'Income',
        description_presets: [{ description: 'X', unit_price_cents: -100 }],
      },
      db
    );
    expect(negative.ok).toBe(false);
  });

  it('applies preset unit prices on new invoices without changing stored presets when the user types', () => {
    const presets = [
      { description: 'Weekly clean', unit_price_cents: 10000 },
      { description: 'Deep clean', unit_price_cents: 20000 },
    ];
    const excl = formatPresetUnitPriceField(10000, false, 10);
    expect(excl).toBe('100.00');
    const inc = formatPresetUnitPriceField(10000, true, 10);
    expect(inc).toBe('110.00');
    expect(
      nextInvoiceLineUnitPrice('', '', 'Weekly clean', [], presets, false, 10)
    ).toBe('100.00');
    expect(
      nextInvoiceLineUnitPrice('99.00', 'Weekly clean', 'Deep clean', presets, presets, false, 10)
    ).toBe('99.00');
    expect(
      nextInvoiceLineUnitPrice('100.00', 'Weekly clean', 'Deep clean', presets, presets, false, 10)
    ).toBe('200.00');
    expect(normalizeAccountDescriptionPresets(['Legacy text']).ok).toBe(true);
    expect(lineUnitPriceMatchesPresetAnyMode('100.00', 'Weekly clean', presets, 10)).toBe(true);
    expect(lineUnitPriceMatchesPresetAnyMode('110.00', 'Weekly clean', presets, 10)).toBe(true);
    expect(lineUnitPriceMatchesPresetAnyMode('99.00', 'Weekly clean', presets, 10)).toBe(false);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createInvoice } from '../src/main/services/accounts';
import { saveContact } from '../src/main/services/contacts';
import { createJob, saveJobTemplate } from '../src/main/services/jobs';
import { generatePayslip } from '../src/main/services/payroll';
import { saveFee } from '../src/main/services/portfolio';
import { saveSettings } from '../src/main/services/settings';
import { isNegativeTypedValue, pastedTextIsNegative } from '../src/shared/nonNegative';

describe('non-negative typed values', () => {
  const ctx = createTestDb('nonnegative');
  let employeeId = 0;
  let payItemId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = '2026-12-24';
    ctx.db
      .prepare(
        `INSERT INTO chart_accounts (business_id, number, name, type)
         VALUES (1, 400, 'Fees', 'Income')`
      )
      .run();
    const employee = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9600', 1, 'Employee', 'Pay Staff', 'Pay', 'Staff')`
      )
      .run();
    employeeId = Number(employee.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, rate_cents, default_hours, tax_free_threshold)
         VALUES (?, '9600', 4000, 10, 1)`
      )
      .run(employeeId);
    const item = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_items', 'Ordinary hours', 1, 1, '{"multiplier":1,"ote":true}')`
      )
      .run();
    payItemId = Number(item.lastInsertRowid);
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  it('treats typed and pasted negatives as invalid and leaves zero valid', () => {
    expect(isNegativeTypedValue('-1')).toBe(true);
    expect(isNegativeTypedValue('-0.5')).toBe(true);
    expect(isNegativeTypedValue('0')).toBe(false);
    expect(isNegativeTypedValue('12.5')).toBe(false);
    expect(pastedTextIsNegative('-$4.00')).toBe(true);
    expect(pastedTextIsNegative('4.00')).toBe(false);
  });

  it('rejects a negative invoice quantity and still requires more than zero', () => {
    const negative = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        is_draft: true,
        lines: [{ description: 'Work', quantity: -1, unit_price_cents: 1000 }],
      },
      ctx.db
    );
    expect(negative.ok).toBe(false);
    expect(negative.error).toMatch(/0 or more/);

    const zero = createInvoice(
      {
        business_id: 1,
        client_id: 1,
        property_id: 1,
        is_draft: true,
        lines: [{ description: 'Work', quantity: 0, unit_price_cents: 1000 }],
      },
      ctx.db
    );
    expect(zero.ok).toBe(false);
  });

  it('rejects negative job hours, fees, payroll hours, settings and openings', () => {
    const job = createJob(
      { property_id: 1, summary: 'Hours', estimated_hours: -2 },
      ctx.db
    );
    expect(job.ok).toBe(false);

    const template = saveJobTemplate(
      { business_id: 1, name: 'Template', estimated_hours: -1 },
      ctx.db
    );
    expect(template.ok).toBe(false);

    const fee = saveFee(
      { business_id: 1, name: 'Call out', value_cents: -100 },
      ctx.db
    );
    expect(fee.ok).toBe(false);

    const contact = saveContact(
      {
        business_id: 1,
        type: 'Employee',
        first_name: 'Neg',
        last_name: 'Hours',
        employee: { default_hours: -3 },
      },
      ctx.db
    );
    expect(contact.ok).toBe(false);

    expect(() => saveSettings({ gst_pct: -1 }, ctx.db)).toThrow(/0 or more/);
    expect(saveSettings({ gst_pct: 10 }, ctx.db).gst_pct).toBe(10);

    const slip = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-01',
        period_end: '2026-12-14',
        date_paid: '2026-12-15',
        hours_by_pay_item_id: { [payItemId]: -4 },
        payg_override_dollars: 0,
      },
      ctx.db
    );
    expect(slip.ok).toBe(false);
  });
});

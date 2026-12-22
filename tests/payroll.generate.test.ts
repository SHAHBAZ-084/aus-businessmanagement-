import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { generatePayslip } from '../src/main/services/payroll';

describe('generate payslip', () => {
  const ctx = createTestDb('payroll-gen');
  let employeeId = 0;
  let payItemId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = '2026-12-22';
    const emp = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9201', 1, 'Employee', 'Closed Period Staff', 'Closed', 'Staff')`
      )
      .run();
    employeeId = Number(emp.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, rate_cents, default_hours)
         VALUES (?, '14849901', 3500, 76)`
      )
      .run(employeeId);
    const item = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_items', 'Ordinary hours', 1, 1, '{"multiplier":1}')`
      )
      .run();
    payItemId = Number(item.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO pay_periods (business_id, period_start, period_end, closed)
         VALUES (1, '2026-11-24', '2026-12-07', 1)`
      )
      .run();
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  it('generates a payslip for a previously closed period and still rejects a duplicate', () => {
    const options = {
      period_start: '2026-11-24',
      period_end: '2026-12-07',
      date_paid: '2026-12-11',
      hours_by_pay_item_id: { [payItemId]: 76 },
    };

    const first = generatePayslip(employeeId, options, ctx.db);
    expect(first.ok).toBe(true);
    expect(first.payslip?.period_start).toBe('2026-11-24');
    expect(first.payslip?.period_end).toBe('2026-12-07');

    const closed = ctx.db
      .prepare(
        `SELECT closed FROM pay_periods
         WHERE business_id = 1 AND period_start = '2026-11-24' AND period_end = '2026-12-07'`
      )
      .get() as { closed: number };
    expect(closed.closed).toBe(1);

    const dup = generatePayslip(employeeId, options, ctx.db);
    expect(dup.ok).toBe(false);
    expect(dup.error).toBe('A payslip already exists for this employee and period.');
  });
});

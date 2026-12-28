import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import { prefillPayslipHoursForEmployee, generatePayslip } from '../src/main/services/payroll';
import {
  fullTimeCapForPeriod,
  payslipHoursTooHighForPeriod,
} from '../src/shared/payrollPeriodHoursCap';

describe('no-pattern PH and hours cap', () => {
  const ctx = createTestDb('payroll-ph-nopat');
  let employeeId = 0;
  let payItemId = 0;
  let phNotWorkedId = 0;
  let payTypeId = 0;

  beforeAll(() => {
    const seeded = seedPayrollConfig(ctx.db);
    payTypeId = seeded.payTypeId;
    payItemId = seeded.payItemId;
    const phNw = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_items', 'PH not worked', 1, 3, ?)`
      )
      .run(
        JSON.stringify({ multiplier: 1, ote: true, leave_accrual: false, show_when_zero: false })
      );
    phNotWorkedId = Number(phNw.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('pay_item_public_holiday_not_worked_id', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(phNotWorkedId));
    const c = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMPNP', 1, 'Employee', 'No Pat', 'No', 'Pat')`
      )
      .run();
    employeeId = Number(c.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours, start_date)
         VALUES (?, 'NP1', ?, 3000, 76, '2026-01-01')`
      )
      .run(employeeId, payTypeId);
    ctx.db.prepare('DELETE FROM employee_work_patterns WHERE contact_id = ?').run(employeeId);
    ctx.db
      .prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES ('2026-12-25', 'Christmas')`)
      .run();
  });

  afterAll(() => ctx.close());

  it('no pattern: rostered weekday PH goes to PH not worked, not ordinary', () => {
    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-12-22', '2026-12-26', ctx.db);
    expect(pre.hours_by_pay_item_id[payItemId]).toBe(22.8);
    expect(pre.hours_by_pay_item_id[phNotWorkedId]).toBe(7.6);
  });

  it('blocks generate when hours exceed period cap without confirm', () => {
    const cap = fullTimeCapForPeriod('2026-12-07', '2026-12-11', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], 7.6, 'Hourly');
    expect(cap).toBe(38);
    expect(payslipHoursTooHighForPeriod(40, cap)).toMatch(/exceed/);
    const blocked = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-07',
        period_end: '2026-12-11',
        date_paid: '2026-12-14',
        hours_by_pay_item_id: { [payItemId]: 40 },
      },
      ctx.db
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/Confirm you want to generate with these hours/);
    const ok = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-07',
        period_end: '2026-12-11',
        date_paid: '2026-12-14',
        hours_by_pay_item_id: { [payItemId]: 40 },
        confirm_high_hours: true,
      },
      ctx.db
    );
    expect(ok.ok).toBe(true);
  });
});
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import {
  generatePayslip,
  suggestPayslipPeriod,
  prefillPayslipHoursForEmployee,
} from '../src/main/services/payroll';
import { detectSalaryPeriodKind } from '../src/shared/salaryPeriod';
import { emptyStoredPayrollSettings } from '../src/shared/payrollSettings';
import { validateStoredPayrollSettings, resolvePayrollSettings } from '../src/shared/payrollValidation';

describe('Payroll phases A–D', () => {
  const ctx = createTestDb('payroll-ad');
  let employeeId = 0;
  let payItemId = 0;
  let payTypeHourly = 0;
  let payTypeSalary = 0;

  beforeAll(() => {
    const seeded = seedPayrollConfig(ctx.db);
    payTypeHourly = seeded.payTypeId;
    payItemId = seeded.payItemId;
    const sal = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_types', 'Salary', 1, 2, ?)`
      )
      .run(JSON.stringify({ basis: 'Salary', loading_pct: 0, leave_entitled: true }));
    payTypeSalary = Number(sal.lastInsertRowid);

    const c = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMPAD01', 1, 'Employee', 'AD Worker', 'AD', 'Worker')`
      )
      .run();
    employeeId = Number(c.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours, start_date)
         VALUES (?, 'AD1', ?, 3000, 76, '2026-11-01')`
      )
      .run(employeeId, payTypeHourly);
  });

  afterAll(() => ctx.close());

  it('admin validation no longer requires hidden cycle settings', () => {
    const stored = emptyStoredPayrollSettings();
    Object.assign(stored, {
      hours_per_day: 7.6,
      working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      financial_year_start: '07-01',
      super_pct: 12,
      payg_method: 'fallback',
      payg_fallback_pct: 20,
    });
    expect(validateStoredPayrollSettings(stored)).toEqual([]);
    const resolved = resolvePayrollSettings(stored)!;
    expect(resolved.weeks_per_year).toBe(52);
    expect(resolved.standard_hours_per_week).toBe(38);
    expect(resolved.leave_excludes_holidays).toBe(true);
  });

  it('detects salary period shapes from dates', () => {
    expect(detectSalaryPeriodKind('2026-11-01', '2026-11-30')).toBe('month');
    expect(detectSalaryPeriodKind('2026-11-24', '2026-11-30')).toBe('week');
    expect(detectSalaryPeriodKind('2026-11-24', '2026-12-07')).toBe('fortnight');
    expect(detectSalaryPeriodKind('2026-11-01', '2026-11-15')).toBe('other');
  });

  it('suggests period from employee start when no payslip', () => {
    const s = suggestPayslipPeriod(employeeId, ctx.db);
    expect(s.period_start).toBe('2026-11-01');
    expect(s.date_paid.length).toBe(10);
  });

  it('suggests day after latest payslip end', () => {
    const gen = generatePayslip(
      employeeId,
      {
        period_start: '2026-11-01',
        period_end: '2026-11-14',
        date_paid: '2026-11-18',
        hours_by_pay_item_id: { [payItemId]: 76 },
      },
      ctx.db
    );
    expect(gen.ok).toBe(true);
    const s = suggestPayslipPeriod(employeeId, ctx.db);
    expect(s.period_start).toBe('2026-11-15');
    expect(s.period_end).toBe('2026-11-28');
    expect(s.suggested_length_days).toBe(14);
  });
});
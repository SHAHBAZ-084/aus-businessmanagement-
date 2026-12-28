import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import {
  generatePayslip,
  previewPayslip,
  replacePayslip,
} from '../src/main/services/payroll';
import { emptyStoredPayrollSettings } from '../src/shared/payrollSettings';
import { validateStoredPayrollSettings } from '../src/shared/payrollValidation';

describe('payslip overlap and YTD ordering', () => {
  const ctx = createTestDb('payroll-ytd');
  let payItemId = 0;
  let payTypeId = 0;

  beforeAll(() => {
    const seeded = seedPayrollConfig(ctx.db);
    payItemId = seeded.payItemId;
    payTypeId = seeded.payTypeId;
  });

  afterAll(() => ctx.close());

  function addEmployee(folio: string): number {
    const emp = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES (?, 1, 'Employee', ?, 'T', 'E')`
      )
      .run(folio, folio);
    const id = Number(emp.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours)
         VALUES (?, ?, ?, 3500, 76)`
      )
      .run(id, folio, payTypeId);
    return id;
  }

  it('blocks replace when edited dates overlap another payslip', () => {
    const employeeId = addEmployee('YTD-OVL');
    let laterPayslipId = 0;
    const first = generatePayslip(
      employeeId,
      {
        period_start: '2026-11-01',
        period_end: '2026-11-14',
        date_paid: '2026-11-18',
        hours_by_pay_item_id: { [payItemId]: 76 },
      },
      ctx.db
    );
    expect(first.ok).toBe(true);
    const second = generatePayslip(
      employeeId,
      {
        period_start: '2026-11-15',
        period_end: '2026-11-28',
        date_paid: '2026-12-02',
        hours_by_pay_item_id: { [payItemId]: 76 },
      },
      ctx.db
    );
    expect(second.ok).toBe(true);
    laterPayslipId = second.payslip!.id;

    const bad = replacePayslip(
      laterPayslipId,
      {
        period_start: '2026-11-10',
        period_end: '2026-11-24',
        date_paid: '2026-12-02',
        hours_by_pay_item_id: { [payItemId]: 76 },
      },
      ctx.db
    );
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/overlap/i);

    const preview = previewPayslip(
      employeeId,
      {
        period_start: '2026-11-10',
        period_end: '2026-11-24',
        date_paid: '2026-12-02',
        hours_by_pay_item_id: { [payItemId]: 76 },
        exclude_payslip_id: laterPayslipId,
      },
      ctx.db
    );
    expect(preview.ok).toBe(false);
    if (!preview.ok) {
      expect(preview.errors.join(' ')).toMatch(/overlap/i);
    }
  });

  it('YTD on a backdated payslip excludes later pay periods', () => {
    const employeeId = addEmployee('YTD-ORD');
    const newer = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-01',
        period_end: '2026-12-14',
        date_paid: '2026-12-20',
        hours_by_pay_item_id: { [payItemId]: 76 },
      },
      ctx.db
    );
    expect(newer.ok).toBe(true);
    const newerGross = newer.payslip!.gross_cents;

    const older = generatePayslip(
      employeeId,
      {
        period_start: '2026-11-15',
        period_end: '2026-11-28',
        date_paid: '2026-12-22',
        hours_by_pay_item_id: { [payItemId]: 76 },
      },
      ctx.db
    );
    expect(older.ok).toBe(true);
    expect(older.payslip!.gross_cents).toBe(newerGross);
    expect(older.payslip!.ytd_gross_cents).toBe(older.payslip!.gross_cents);
    expect(older.payslip!.ytd_gross_cents).toBeLessThan(newerGross * 2);
  });

  it('allows payslip when fallback % is 0 and tax is entered manually', () => {
    const stored = emptyStoredPayrollSettings();
    Object.assign(stored, {
      hours_per_day: 7.6,
      working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      financial_year_start: '07-01',
      super_pct: 12,
      payg_method: 'fallback',
      payg_fallback_pct: 0,
    });
    expect(validateStoredPayrollSettings(stored)).toEqual([]);

    ctx.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run('payg_fallback_pct', JSON.stringify(0));

    const eid = addEmployee('YTD-ZERO');

    const res = generatePayslip(
      eid,
      {
        period_start: '2026-01-08',
        period_end: '2026-01-21',
        date_paid: '2026-01-25',
        hours_by_pay_item_id: { [payItemId]: 76 },
        payg_override_dollars: 100,
      },
      ctx.db
    );
    expect(res.ok).toBe(true);
    expect(res.payslip?.tax_cents).toBe(10_000);
  });
});
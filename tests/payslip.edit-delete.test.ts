import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import {
  deletePayslip,
  generatePayslip,
  payslipMutationEligibility,
  replacePayslip,
} from '../src/main/services/payroll';
import {
  ADMIN_ELEVATED_CHANNELS,
  assertChannelAllowed,
  markAdminElevated,
  markSessionUnlocked,
  resetSessionGateForTests,
} from '../src/main/sessionGate';

describe('payslip edit and delete', () => {
  const ctx = createTestDb('payslip-mut');
  let employeeId = 0;
  let payItemId = 0;
  let firstId = 0;
  let secondId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = '2026-12-22';
    const { payTypeId, payItemId: seededPayItemId } = seedPayrollConfig(ctx.db);
    payItemId = seededPayItemId;
    const emp = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9301', 1, 'Employee', 'Pay Edit Staff', 'Pay', 'Edit')`
      )
      .run();
    employeeId = Number(emp.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours)
         VALUES (?, '14849902', ?, 3500, 76)`
      )
      .run(employeeId, payTypeId);
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  const openOptions = {
    period_start: '2026-12-08',
    period_end: '2026-12-21',
    date_paid: '2026-12-22',
    hours_by_pay_item_id: {} as Record<number, number>,
  };

  it('allows replace and delete only on the latest open-period payslip', () => {
    openOptions.hours_by_pay_item_id[payItemId] = 76;
    const first = generatePayslip(
      employeeId,
      {
        ...openOptions,
        period_start: '2026-11-24',
        period_end: '2026-12-07',
        date_paid: '2026-12-11',
      },
      ctx.db
    );
    expect(first.ok).toBe(true);
    firstId = first.payslip!.id;

    const second = generatePayslip(employeeId, openOptions, ctx.db);
    expect(second.ok).toBe(true);
    secondId = second.payslip!.id;

    expect(payslipMutationEligibility(firstId, ctx.db).allowed).toBe(false);
    expect(payslipMutationEligibility(secondId, ctx.db).allowed).toBe(true);

    const replaced = replacePayslip(
      secondId,
      { ...openOptions, hours_by_pay_item_id: { [payItemId]: 80 } },
      ctx.db
    );
    expect(replaced.ok).toBe(true);
    expect(replaced.payslip?.hours).toBe(80);

    const removed = deletePayslip(secondId, ctx.db);
    expect(removed.ok).toBe(true);
    expect(ctx.db.prepare('SELECT id FROM payslips WHERE id = ?').get(secondId)).toBeUndefined();
    expect(payslipMutationEligibility(firstId, ctx.db).allowed).toBe(true);
  });

  it('blocks mutation when the pay period is closed', () => {
    ctx.db
      .prepare(
        `INSERT INTO pay_periods (business_id, period_start, period_end, closed)
         VALUES (1, '2026-12-08', '2026-12-21', 1)
         ON CONFLICT(business_id, period_start, period_end) DO UPDATE SET closed = 1`
      )
      .run();
    const regen = generatePayslip(employeeId, openOptions, ctx.db);
    expect(regen.ok).toBe(true);
    const elig = payslipMutationEligibility(regen.payslip!.id, ctx.db);
    expect(elig.allowed).toBe(false);
    expect(elig.reason).toMatch(/closed/i);
  });

  it('requires admin elevation for payslip delete IPC', () => {
    resetSessionGateForTests();
    markSessionUnlocked();
    expect(() => assertChannelAllowed('payroll:deletePayslip')).toThrow(/Admin sign in/);
    expect(ADMIN_ELEVATED_CHANNELS.has('payroll:replacePayslip')).toBe(true);
    markAdminElevated();
    expect(() => assertChannelAllowed('payroll:deletePayslip')).not.toThrow();
  });
});
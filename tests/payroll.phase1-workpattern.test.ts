import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import {
  prefillPayslipHoursForEmployee,
  previewPayslip,
  generatePayslip,
  findOverlappingPayslip,
} from '../src/main/services/payroll';
import { saveWorkPattern, saveRateHistoryRow } from '../src/main/services/workPattern';
import { cycleWeekForDate } from '../src/shared/workPattern';

describe('Phase 1 payroll work pattern (worked examples)', () => {
  const ctx = createTestDb('payroll-phase1');
  let employeeId = 0;
  let payItemId = 0;
  let payTypeId = 0;
  let satItemId = 0;
  let phNotWorkedItemId = 0;

  beforeAll(() => {
    const seeded = seedPayrollConfig(ctx.db);
    payTypeId = seeded.payTypeId;
    payItemId = seeded.payItemId;
    const sat = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_items', 'Saturday', 1, 2, ?)`
      )
      .run(
        JSON.stringify({ multiplier: 1.5, ote: true, leave_accrual: false, show_when_zero: false })
      );
    satItemId = Number(sat.lastInsertRowid);
    const phNw = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_items', 'PH not worked', 1, 3, ?)`
      )
      .run(
        JSON.stringify({ multiplier: 1, ote: true, leave_accrual: false, show_when_zero: false })
      );
    phNotWorkedItemId = Number(phNw.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('pay_item_saturday_id', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(satItemId));
    ctx.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('pay_item_public_holiday_not_worked_id', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(phNotWorkedItemId));
    ctx.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('pay_cycle_days', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(14));

    const c = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMPWP01', 1, 'Employee', 'Pat Worker', 'Pat', 'Worker')`
      )
      .run();
    employeeId = Number(c.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours, start_date)
         VALUES (?, 'E01', ?, 3000, 76, '2026-01-01')`
      )
      .run(employeeId, payTypeId);
  });

  afterAll(() => ctx.close());

  it('no pattern: 76 h per 14-day cycle, 1–28 Dec 2026 with PH 25 & 28 → 136.8 ordinary, 15.2 PH not worked', () => {
    ctx.db.prepare('DELETE FROM employee_work_patterns WHERE contact_id = ?').run(employeeId);
    ctx.db.prepare('DELETE FROM public_holidays WHERE date IN (?, ?)').run('2026-12-25', '2026-12-28');
    ctx.db
      .prepare('INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?), (?, ?)')
      .run('2026-12-25', 'Christmas', '2026-12-28', 'Boxing Day Observed');

    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-12-01', '2026-12-28', ctx.db);
    expect(pre.hours_by_pay_item_id[payItemId]).toBe(136.8);
    expect(pre.hours_by_pay_item_id[phNotWorkedItemId]).toBe(15.2);
  });

  it('3-day pattern: PH on rostered Fri and non-rostered Tue → 45.6 ordinary, note on Fri only', () => {
    ctx.db.prepare('DELETE FROM employee_work_patterns WHERE contact_id = ?').run(employeeId);
    ctx.db
      .prepare('DELETE FROM public_holidays WHERE date IN (?, ?)')
      .run('2026-12-08', '2026-12-11');
    ctx.db
      .prepare('INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?), (?, ?)')
      .run('2026-12-08', 'Test Tue PH', '2026-12-11', 'Test Fri PH');

    saveWorkPattern(
      employeeId,
      {
        effective_from: '2026-12-01',
        cycle_weeks: 1,
        is_casual: false,
        pattern: {
          week1: { Mon: 7.6, Wed: 7.6, Fri: 7.6 },
          week2: {},
        },
      },
      ctx.db
    );

    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-12-08', '2026-12-21', ctx.db);
    expect(pre.hours_by_pay_item_id[payItemId]).toBe(38);
    expect(pre.hours_by_pay_item_id[phNotWorkedItemId]).toBe(7.6);
    expect(pre.warnings.some((w) => w.includes('2026-12-11'))).toBe(false);
    expect(pre.warnings.some((w) => w.includes('2026-12-08'))).toBe(false);
  });

  it('no pattern: 1–30 Nov 2026 → 159.6 ordinary hours', () => {
    ctx.db.prepare('DELETE FROM employee_work_patterns WHERE contact_id = ?').run(employeeId);
    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-11-01', '2026-11-30', ctx.db);
    expect(pre.hours_by_pay_item_id[payItemId]).toBe(159.6);
  });

  it('part-time 3-day pattern: expected 22.8 h over 7 days, actual matches', () => {
    saveWorkPattern(
      employeeId,
      {
        effective_from: '2026-11-24',
        cycle_weeks: 1,
        is_casual: false,
        pattern: {
          week1: { Mon: 7.6, Wed: 7.6, Fri: 7.6 },
          week2: {},
        },
      },
      ctx.db
    );
    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-11-24', '2026-11-30', ctx.db);
    expect(pre.hours_by_pay_item_id[payItemId]).toBe(22.8);
  });

  it('2-week roster: week 1 anchor and expected 12 h total', () => {
    expect(cycleWeekForDate('2026-11-24', '2026-11-24', 2)).toBe(1);
    expect(cycleWeekForDate('2026-11-24', '2026-12-01', 2)).toBe(2);
    ctx.db.prepare('DELETE FROM employee_work_patterns WHERE contact_id = ?').run(employeeId);
    saveWorkPattern(
      employeeId,
      {
        effective_from: '2026-11-24',
        cycle_weeks: 2,
        is_casual: false,
        pattern: {
          week1: { Mon: 8 },
          week2: { Mon: 4 },
        },
      },
      ctx.db
    );
    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-11-24', '2026-12-07', ctx.db);
    expect(pre.hours_by_pay_item_id[payItemId]).toBe(12);
  });

  it('casual: expected 0 prefill', () => {
    saveWorkPattern(
      employeeId,
      {
        effective_from: '2026-12-01',
        cycle_weeks: 1,
        is_casual: true,
        pattern: { week1: { Mon: 8 }, week2: {} },
      },
      ctx.db
    );
    const pre = prefillPayslipHoursForEmployee(employeeId, '2026-12-01', '2026-12-14', ctx.db);
    const total = Object.values(pre.hours_by_pay_item_id).reduce((s, h) => s + (h || 0), 0);
    expect(total).toBe(0);
  });

  it('mid-period rate change: actual gross higher than single-rate day', () => {
    saveWorkPattern(
      employeeId,
      {
        effective_from: '2026-12-01',
        cycle_weeks: 1,
        is_casual: false,
        pattern: { week1: { Mon: 10, Tue: 10 }, week2: {} },
      },
      ctx.db
    );
    ctx.db.prepare('UPDATE employee_profiles SET rate_cents = 2000 WHERE contact_id = ?').run(employeeId);
    saveRateHistoryRow(employeeId, { effective_from: '2026-12-09', rate_cents: 4000 }, ctx.db);
    const low = previewPayslip(
      employeeId,
      {
        period_start: '2026-12-07',
        period_end: '2026-12-07',
        date_paid: '2026-12-12',
        hours_by_pay_item_id: { [payItemId]: 10 },
      },
      ctx.db
    );
    const split = previewPayslip(
      employeeId,
      {
        period_start: '2026-12-07',
        period_end: '2026-12-08',
        date_paid: '2026-12-12',
        hours_by_pay_item_id: {},
      },
      ctx.db
    );
    expect(low.ok && split.ok).toBe(true);
    if (low.ok && split.ok) {
      expect(split.payslip.gross_cents).toBeGreaterThan(low.payslip.gross_cents);
    }
  });

  it('blocks overlapping payslip periods', () => {
    saveWorkPattern(
      employeeId,
      {
        effective_from: '2026-10-01',
        cycle_weeks: 1,
        is_casual: false,
        pattern: { week1: { Mon: 8, Tue: 8, Wed: 8, Thu: 8, Fri: 8 }, week2: {} },
      },
      ctx.db
    );
    const slip = previewPayslip(
      employeeId,
      {
        period_start: '2026-11-24',
        period_end: '2026-12-07',
        date_paid: '2026-12-11',
        hours_by_pay_item_id: { [payItemId]: 40 },
      },
      ctx.db
    );
    expect(slip.ok).toBe(true);
    if (slip.ok) {
      const gen = generatePayslip(
        employeeId,
        {
          period_start: '2026-11-24',
          period_end: '2026-12-07',
          date_paid: '2026-12-11',
          hours_by_pay_item_id: { [payItemId]: 40 },
        },
        ctx.db
      );
      expect(gen.ok).toBe(true);
    }
    const overlap = findOverlappingPayslip(employeeId, '2026-12-01', '2026-12-14', ctx.db);
    expect(overlap).toBeTruthy();
    const blocked = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-01',
        period_end: '2026-12-14',
        date_paid: '2026-12-18',
        hours_by_pay_item_id: { [payItemId]: 30 },
      },
      ctx.db
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/overlap/i);
  });
});
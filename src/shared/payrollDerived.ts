import { StoredPayrollSettings } from './payrollSettings';

/** Internal defaults for legacy pay-cycle helpers (reports); not shown in Admin. */
export function legacyPayCycleDefaults(stored: StoredPayrollSettings): {
  pay_cycle_days: number;
  pay_cycle_anchor: string;
  date_paid_offset_days: number;
} {
  return {
    pay_cycle_days: stored.pay_cycle_days ?? 14,
    pay_cycle_anchor: stored.pay_cycle_anchor ?? '2026-01-01',
    date_paid_offset_days: stored.date_paid_offset_days ?? 0,
  };
}

export function derivedStandardHoursPerWeek(
  hoursPerDay: number,
  workingDays: string[]
): number {
  return hoursPerDay * Math.max(1, workingDays.length);
}
import { payrollWeekdaysInRange } from './payrollFortnight';
import { PayTypeBasis } from './payrollSettings';

export function fullTimeCapForPeriod(
  periodStart: string,
  periodEnd: string,
  workingDays: string[],
  hoursPerDay: number,
  basis: PayTypeBasis
): number {
  const wd = payrollWeekdaysInRange(periodStart, periodEnd, workingDays);
  if (basis === 'Daily') return wd;
  return Number((wd * hoursPerDay).toFixed(2));
}

export function sumEnteredPayUnits(hoursByPayItemId: Record<number, number> | undefined): number {
  if (!hoursByPayItemId) return 0;
  return Number(
    Object.values(hoursByPayItemId)
      .reduce((s, h) => s + (Number(h) || 0), 0)
      .toFixed(2)
  );
}

export function payslipHoursTooHighForPeriod(
  enteredTotal: number,
  cap: number
): string | null {
  if (!(cap > 0) || !(enteredTotal > cap + 0.009)) return null;
  return `Hours (${enteredTotal.toFixed(2)}) exceed the full-time maximum for this period (${cap.toFixed(2)}).`;
}
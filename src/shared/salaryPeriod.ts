import { addDaysISO, diffDaysISO } from './calc';

export type SalaryPeriodKind = 'month' | 'week' | 'fortnight' | 'other';

function toISO(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Same calendar day next month, clamped (e.g. 31 Jan → 28 Feb). */
export function sameDateNextMonthClamped(periodStart: string): string {
  const [y, m, d] = periodStart.split('-').map(Number);
  const nextMonthFirst = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(
    Date.UTC(nextMonthFirst.getUTCFullYear(), nextMonthFirst.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const day = Math.min(d, lastDay);
  return toISO(nextMonthFirst.getUTCFullYear(), nextMonthFirst.getUTCMonth() + 1, day);
}

/** Inclusive period end: day before the same date next month. */
export function periodEndOneMonthFromStart(periodStart: string): string {
  return addDaysISO(sameDateNextMonthClamped(periodStart), -1);
}

export function isOneMonthSalaryPeriod(periodStart: string, periodEnd: string): boolean {
  if (!periodStart || !periodEnd || periodEnd < periodStart) return false;
  return periodEnd === periodEndOneMonthFromStart(periodStart);
}

/** Detect salary pay shape from inclusive period dates. */
export function detectSalaryPeriodKind(periodStart: string, periodEnd: string): SalaryPeriodKind {
  if (!periodStart || !periodEnd || periodEnd < periodStart) return 'other';
  if (isOneMonthSalaryPeriod(periodStart, periodEnd)) return 'month';
  const days = diffDaysISO(periodEnd, periodStart) + 1;
  if (days === 7) return 'week';
  if (days === 14) return 'fortnight';
  return 'other';
}

export function salaryPeriodLabel(kind: SalaryPeriodKind): string {
  switch (kind) {
    case 'month':
      return 'One month';
    case 'week':
      return 'Week';
    case 'fortnight':
      return 'Fortnight';
    default:
      return 'Other';
  }
}
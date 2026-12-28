import { diffDaysISO } from './calc';

export type SalaryPeriodKind = 'month' | 'week' | 'fortnight' | 'other';

/** Detect salary pay shape from inclusive period dates. */
export function detectSalaryPeriodKind(periodStart: string, periodEnd: string): SalaryPeriodKind {
  if (!periodStart || !periodEnd || periodEnd < periodStart) return 'other';
  const days = diffDaysISO(periodEnd, periodStart) + 1;
  if (days === 7) return 'week';
  if (days === 14) return 'fortnight';
  const [y1, m1, d1] = periodStart.split('-').map(Number);
  const [y2, m2, d2] = periodEnd.split('-').map(Number);
  if (y1 === y2 && m1 === m2 && d1 === 1) {
    const lastDay = new Date(Date.UTC(y1, m1, 0)).getUTCDate();
    if (d2 === lastDay && days === lastDay) return 'month';
  }
  return 'other';
}

export function salaryPeriodLabel(kind: SalaryPeriodKind): string {
  switch (kind) {
    case 'month':
      return 'Calendar month';
    case 'week':
      return 'Week';
    case 'fortnight':
      return 'Fortnight';
    default:
      return 'Other';
  }
}
import { diffDaysISO } from './calc';
import {
  cycleWeekForDate,
  employmentDayCount,
  hoursOnPatternDay,
  listDatesInclusive,
  weekdayNameForDate,
  type WorkPatternRow,
} from './workPattern';

export const PREFILL_FATAL_WARNINGS = new Set([
  'Employee not found',
  'Configure payroll settings first.',
]);

export function prefillHoursTotal(hoursByItem: Record<number, number>): number {
  return Object.values(hoursByItem).reduce((sum, h) => sum + (Number(h) || 0), 0);
}

export function prefillFatalError(warnings: string[]): string | null {
  for (const w of warnings) {
    if (PREFILL_FATAL_WARNINGS.has(w)) return w;
  }
  return null;
}

function rosteredHoursOnPattern(pat: WorkPatternRow, periodStart: string, periodEnd: string): number {
  let total = 0;
  for (const date of listDatesInclusive(periodStart, periodEnd)) {
    const cycle_week = cycleWeekForDate(pat.effective_from, date, pat.cycle_weeks);
    const weekday = weekdayNameForDate(date);
    total += hoursOnPatternDay(pat.pattern, weekday, cycle_week);
  }
  return total;
}

export type ZeroPrefillContext = {
  period_start: string;
  period_end: string;
  default_hours: number;
  start_date: string;
  end_date: string;
  pay_basis: string;
  active_pattern: WorkPatternRow | null;
};

export function explainZeroPrefillHours(
  totalHours: number,
  ctx: ZeroPrefillContext
): string[] {
  if (totalHours > 0.009) return [];
  if (ctx.pay_basis === 'Salary') return [];

  const reasons: string[] = [];
  const pat = ctx.active_pattern;
  const casual = ctx.pay_basis === 'Casual' || Boolean(pat?.is_casual);
  if (casual) {
    reasons.push('Employee is casual — payslip hours are not prefilled.');
    return reasons;
  }

  const employDays = employmentDayCount(
    ctx.period_start,
    ctx.period_end,
    ctx.start_date,
    ctx.end_date
  );
  if (employDays === 0) {
    reasons.push('Pay period does not overlap employment start/end dates.');
  }

  if (pat && !pat.is_casual) {
    const rostered = rosteredHoursOnPattern(pat, ctx.period_start, ctx.period_end);
    if (rostered <= 0) {
      reasons.push('Work pattern has no rostered hours in this period.');
    }
  } else if (!pat && (Number(ctx.default_hours) || 0) <= 0) {
    reasons.push('Default hours per pay cycle is 0.');
  }

  return reasons;
}

export function periodFarInFutureWarning(
  periodStart: string,
  todayISO: string,
  thresholdDays = 60
): string | null {
  if (!periodStart || !todayISO) return null;
  if (periodStart <= todayISO) return null;
  const ahead = diffDaysISO(periodStart, todayISO);
  if (ahead > thresholdDays) {
    return `Period start is ${ahead} days in the future — check the dates before generating.`;
  }
  return null;
}

/** Pick the work pattern effective on period end (matches payroll prefill). */
export function effectiveWorkPatternOnDate(
  rows: WorkPatternRow[],
  dateISO: string
): WorkPatternRow | null {
  const eligible = rows.filter((r) => r.effective_from <= dateISO);
  if (!eligible.length) return null;
  eligible.sort((a, b) => {
    const d = b.effective_from.localeCompare(a.effective_from);
    return d !== 0 ? d : b.id - a.id;
  });
  return eligible[0]!;
}
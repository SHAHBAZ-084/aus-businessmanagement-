import { ListItem } from './types';
import { payItemMeta } from './payrollSettings';
import { addDaysISO, formatMoney, roundHalfUp } from './calc';
import type { HourAllocation } from './payrollPrefill';
import {
  detectSalaryPeriodKind,
  isOneMonthSalaryPeriod,
  periodEndOneMonthFromStart,
  SalaryPeriodKind,
} from './salaryPeriod';
import { countSalaryWorkingDays } from './salaryWorkingDays';
import type { WorkPatternRow } from './workPattern';

export function sumHoursByPayItem(allocations: HourAllocation[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const a of allocations) {
    out[a.pay_item_id] = Number(((out[a.pay_item_id] || 0) + a.hours).toFixed(4));
  }
  return out;
}

export function buildHourlyLineAmountCents(input: {
  allocations: HourAllocation[];
  payItems: ListItem[];
  rateCentsForDate: (dateISO: string) => number;
  loadingPct: number;
  extraHoursByPayItemId?: Record<number, number>;
  extraHoursRateCents?: number;
}): { hoursByPayItemId: Record<number, number>; lineAmountCentsOverride: Record<number, number> } {
  const hoursByPayItemId = sumHoursByPayItem(input.allocations);
  const loading = 1 + (input.loadingPct || 0) / 100;
  const amountByItem: Record<number, number> = {};
  const multCache = new Map<number, number>();

  const multiplierFor = (payItemId: number): number => {
    if (multCache.has(payItemId)) return multCache.get(payItemId)!;
    const item = input.payItems.find((p) => p.id === payItemId);
    const meta = payItemMeta(JSON.parse(item?.meta_json || '{}'));
    const m = Number(meta.multiplier ?? 1);
    multCache.set(payItemId, m);
    return m;
  };

  for (const a of input.allocations) {
    const base = input.rateCentsForDate(a.date) * loading;
    const lineRate = base * multiplierFor(a.pay_item_id);
    const cents = roundHalfUp(a.hours * lineRate);
    amountByItem[a.pay_item_id] = (amountByItem[a.pay_item_id] || 0) + cents;
  }

  const extraRate = (input.extraHoursRateCents || 0) * loading;
  for (const [idStr, h] of Object.entries(input.extraHoursByPayItemId || {})) {
    const id = Number(idStr);
    const hours = Number(h) || 0;
    if (!(hours > 0)) continue;
    hoursByPayItemId[id] = Number(((hoursByPayItemId[id] || 0) + hours).toFixed(4));
    const lineRate = extraRate * multiplierFor(id);
    amountByItem[id] = (amountByItem[id] || 0) + roundHalfUp(hours * lineRate);
  }

  return { hoursByPayItemId, lineAmountCentsOverride: amountByItem };
}

export function salaryProrationFactor(
  periodStart: string,
  periodEnd: string,
  startDate: string,
  endDate: string
): number {
  const periodDays = Math.max(1, diffDaysInclusive(periodStart, periodEnd));
  const employed = employmentDays(periodStart, periodEnd, startDate, endDate);
  if (employed <= 0) return 0;
  return employed / periodDays;
}

function diffDaysInclusive(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((t2 - t1) / 86400000) + 1;
}

function employmentDays(
  periodStart: string,
  periodEnd: string,
  startDate: string,
  endDate: string
): number {
  let start = periodStart;
  let end = periodEnd;
  if (startDate && startDate > start) start = startDate;
  if (endDate && endDate < end) end = endDate;
  if (end < start) return 0;
  return diffDaysInclusive(start, end);
}

export type SalaryGrossInput = {
  period_start: string;
  period_end: string;
  start_date: string;
  end_date: string;
  working_days: string[];
  holiday_dates: Set<string>;
  active_pattern: WorkPatternRow | null;
  rateCentsForDate: (dateISO: string) => number;
  periodKind?: SalaryPeriodKind;
};

export type SalaryGrossBreakdown = {
  grossCents: number;
  amountLabel: string;
  lines: string[];
};

function employmentClip(
  periodStart: string,
  periodEnd: string,
  startDate: string,
  endDate: string
): { start: string; end: string; factor: number } {
  let start = periodStart;
  let end = periodEnd;
  if (startDate && startDate > start) start = startDate;
  if (endDate && endDate < end) end = endDate;
  if (end < start) return { start: periodEnd, end: periodStart, factor: 0 };
  const periodDays = diffDaysInclusive(periodStart, periodEnd);
  const employed = employmentDays(periodStart, periodEnd, startDate, endDate);
  const factor = periodDays > 0 ? employed / periodDays : 0;
  return { start, end, factor };
}

/** Annual salary gross for the period with a read-only explanation. */
export function salaryGrossBreakdown(input: SalaryGrossInput): SalaryGrossBreakdown {
  const kind =
    input.periodKind ?? detectSalaryPeriodKind(input.period_start, input.period_end);
  const { start, end, factor } = employmentClip(
    input.period_start,
    input.period_end,
    input.start_date,
    input.end_date
  );
  if (factor <= 0 || end < start) {
    return { grossCents: 0, amountLabel: formatMoney(0), lines: ['No employed days in this period.'] };
  }

  const annual = input.rateCentsForDate(start);
  const wdPerWeek = Math.max(1, input.working_days.length);
  const paidDaysPerYear = wdPerWeek * 52;
  const dailyRate = annual / paidDaysPerYear;
  const lines: string[] = [];
  let gross = 0;

  if (kind === 'month') {
    gross = (annual / 12) * factor;
    lines.push(`One month: annual ÷ 12 = ${formatMoney(roundHalfUp(annual / 12))}`);
    if (factor < 1) {
      lines.push(`Employed ${Math.round(factor * 100)}% of period: × ${factor.toFixed(4)}`);
    }
  } else if (kind === 'week') {
    gross = (annual / 52) * factor;
    lines.push(`7 days: annual ÷ 52 = ${formatMoney(roundHalfUp(annual / 52))}`);
    if (factor < 1) {
      lines.push(`Employed share of period: × ${factor.toFixed(4)}`);
    }
  } else if (kind === 'fortnight') {
    gross = (annual / 26) * factor;
    lines.push(`14 days: annual ÷ 26 = ${formatMoney(roundHalfUp(annual / 26))}`);
    if (factor < 1) {
      lines.push(`Employed share of period: × ${factor.toFixed(4)}`);
    }
  } else {
    let cursor = start;
    let monthBlocks = 0;
    while (cursor <= end) {
      const monthEnd = periodEndOneMonthFromStart(cursor);
      if (monthEnd <= end && isOneMonthSalaryPeriod(cursor, monthEnd)) {
        gross += annual / 12;
        monthBlocks += 1;
        cursor = addDaysISO(monthEnd, 1);
      } else {
        break;
      }
    }
    if (monthBlocks > 0) {
      lines.push(
        `${monthBlocks} full month(s): ${monthBlocks} × annual ÷ 12 = ${formatMoney(
          roundHalfUp((annual / 12) * monthBlocks)
        )}`
      );
    }
    if (cursor <= end) {
      const days = countSalaryWorkingDays({
        period_start: cursor,
        period_end: end,
        start_date: input.start_date,
        end_date: input.end_date,
        working_days: input.working_days,
        holiday_dates: input.holiday_dates,
        active_pattern: input.active_pattern,
      });
      const tail = days * dailyRate;
      gross += tail;
      lines.push(
        `${days} working day(s) × ${formatMoney(roundHalfUp(dailyRate))} (annual ÷ ${paidDaysPerYear}) = ${formatMoney(roundHalfUp(tail))}`
      );
    }
    if (lines.length === 0) {
      lines.push('No salary accrual for this period.');
    }
  }

  const grossCents = roundHalfUp(gross);
  return {
    grossCents,
    amountLabel: formatMoney(grossCents),
    lines,
  };
}

/** Annual salary cents pro-rated for employed days with optional mid-period rate rows. */
export function salaryGrossCentsForPeriod(input: {
  period_start: string;
  period_end: string;
  start_date: string;
  end_date: string;
  weeks_per_year: number;
  working_days: string[];
  holiday_dates: Set<string>;
  active_pattern: WorkPatternRow | null;
  rateCentsForDate: (dateISO: string) => number;
  periodKind: SalaryPeriodKind;
}): number {
  return salaryGrossBreakdown({
    period_start: input.period_start,
    period_end: input.period_end,
    start_date: input.start_date,
    end_date: input.end_date,
    working_days: input.working_days,
    holiday_dates: input.holiday_dates,
    active_pattern: input.active_pattern,
    rateCentsForDate: input.rateCentsForDate,
    periodKind: input.periodKind,
  }).grossCents;
}
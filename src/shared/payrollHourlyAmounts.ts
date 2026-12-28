import { ListItem } from './types';
import { payItemMeta } from './payrollSettings';
import { roundHalfUp } from './calc';
import type { HourAllocation } from './payrollPrefill';
import { SalaryPeriodKind } from './salaryPeriod';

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

/** Annual salary cents pro-rated for employed days with optional mid-period rate rows. */
export function salaryGrossCentsForPeriod(input: {
  period_start: string;
  period_end: string;
  start_date: string;
  end_date: string;
  weeks_per_year: number;
  rateCentsForDate: (dateISO: string) => number;
  periodKind: SalaryPeriodKind;
}): number {
  let start = input.period_start;
  let end = input.period_end;
  if (input.start_date && input.start_date > start) start = input.start_date;
  if (input.end_date && input.end_date < end) end = input.end_date;
  if (end < start) return 0;

  const weeks = Math.max(1, input.weeks_per_year);
  const periodDays = diffDaysInclusive(input.period_start, input.period_end);
  const employed = employmentDays(input.period_start, input.period_end, input.start_date, input.end_date);
  const factor = periodDays > 0 ? employed / periodDays : 0;
  const annual = input.rateCentsForDate(start);

  if (input.periodKind === 'month') {
    return roundHalfUp((annual / 12) * factor);
  }
  if (input.periodKind === 'week') {
    return roundHalfUp((annual / weeks) * factor);
  }
  if (input.periodKind === 'fortnight') {
    return roundHalfUp(((annual / weeks) * 2) * factor);
  }

  let total = 0;
  let cur = start;
  let guard = 0;
  while (cur <= end && guard++ < 400) {
    const annualDay = input.rateCentsForDate(cur);
    total += annualDay / (weeks * 7);
    const [y, m, d] = cur.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    cur = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
  }
  return roundHalfUp(total);
}
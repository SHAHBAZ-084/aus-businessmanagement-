import { addDaysISO, diffDaysISO } from './calc';

export const PATTERN_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type PatternWeekday = (typeof PATTERN_WEEKDAYS)[number];

export type WeekPatternHours = Partial<Record<PatternWeekday, number | null>>;
export type WorkPatternJson = {
  week1: WeekPatternHours;
  week2?: WeekPatternHours;
};

export type WorkPatternRow = {
  id: number;
  contact_id: number;
  effective_from: string;
  cycle_weeks: 1 | 2;
  is_casual: boolean;
  pattern: WorkPatternJson;
};

export type RateHistoryRow = {
  id: number;
  contact_id: number;
  effective_from: string;
  rate_cents: number;
};

export function emptyWorkPatternJson(): WorkPatternJson {
  return { week1: {}, week2: {} };
}

export function parseWorkPatternJson(raw: string | null | undefined): WorkPatternJson {
  if (!raw) return emptyWorkPatternJson();
  try {
    const p = JSON.parse(raw) as WorkPatternJson;
    return {
      week1: p.week1 || {},
      week2: p.week2 || {},
    };
  } catch {
    return emptyWorkPatternJson();
  }
}

export function hoursOnPatternDay(pattern: WorkPatternJson, weekday: PatternWeekday, cycleWeek: 1 | 2): number {
  const bucket = cycleWeek === 2 ? pattern.week2 || {} : pattern.week1;
  const v = bucket[weekday];
  if (v === null || v === undefined) return 0;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** effective_from is the first day of roster week 1. */
export function cycleWeekForDate(effectiveFrom: string, dateISO: string, cycleWeeks: 1 | 2): 1 | 2 {
  if (cycleWeeks === 1) return 1;
  const days = diffDaysISO(dateISO, effectiveFrom);
  const weekSlot = Math.floor(days / 7) % 2;
  return weekSlot === 0 ? 1 : 2;
}

export function weekdayNameForDate(dateISO: string): PatternWeekday {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const names: PatternWeekday[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return names[dow];
}

export function isSaturday(dateISO: string): boolean {
  return weekdayNameForDate(dateISO) === 'Sat';
}

export function isSunday(dateISO: string): boolean {
  return weekdayNameForDate(dateISO) === 'Sun';
}

export type RosterDayInfo = {
  date: string;
  hours: number;
  cycle_week: 1 | 2;
  weekday: PatternWeekday;
  is_public_holiday: boolean;
};

export function clipPeriodToEmployment(
  periodStart: string,
  periodEnd: string,
  startDate: string,
  endDate: string
): { start: string; end: string } {
  let start = periodStart;
  let end = periodEnd;
  if (startDate && startDate > start) start = startDate;
  if (endDate && endDate < end) end = endDate;
  if (end < start) return { start: periodEnd, end: periodStart };
  return { start, end };
}

export function listDatesInclusive(first: string, last: string): string[] {
  if (!first || !last || last < first) return [];
  const out: string[] = [];
  let cur = first;
  let guard = 0;
  while (cur <= last && guard++ < 400) {
    out.push(cur);
    cur = addDaysISO(cur, 1);
  }
  return out;
}

export function employmentDayCount(
  periodStart: string,
  periodEnd: string,
  startDate: string,
  endDate: string
): number {
  const { start, end } = clipPeriodToEmployment(periodStart, periodEnd, startDate, endDate);
  if (end < start) return 0;
  return diffDaysISO(end, start) + 1;
}
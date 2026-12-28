import { weekdayNameForDate } from './workPattern';
import { listDatesInclusive } from './workPattern';

/** Hours per rostered day from fortnight default_hours (76 / 10 = 7.6 for Mon–Fri). */
export function hoursPerDayFromFortnightDefault(
  defaultHoursFortnight: number,
  workingDays: string[]
): number {
  const n = Math.max(1, workingDays.length);
  return defaultHoursFortnight / (2 * n);
}

export function payrollWeekdaysInRange(
  rangeStart: string,
  rangeEnd: string,
  workingDays: string[]
): number {
  if (!rangeStart || !rangeEnd || rangeEnd < rangeStart) return 0;
  let count = 0;
  for (const d of listDatesInclusive(rangeStart, rangeEnd)) {
    if (workingDays.includes(weekdayNameForDate(d))) count++;
  }
  return count;
}

export function noPatternPrefillHours(
  defaultHoursFortnight: number,
  workingDays: string[],
  periodStart: string,
  periodEnd: string
): number {
  const perDay = hoursPerDayFromFortnightDefault(defaultHoursFortnight, workingDays);
  const wd = payrollWeekdaysInRange(periodStart, periodEnd, workingDays);
  return Number((wd * perDay).toFixed(2));
}
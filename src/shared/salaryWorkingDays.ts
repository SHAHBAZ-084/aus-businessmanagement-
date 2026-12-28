import {
  clipPeriodToEmployment,
  cycleWeekForDate,
  hoursOnPatternDay,
  listDatesInclusive,
  weekdayNameForDate,
  type WorkPatternRow,
} from './workPattern';

/** Working days in period for salary hours and pro-rata day pay (pattern + admin weekdays + PH). */
export function countSalaryWorkingDays(input: {
  period_start: string;
  period_end: string;
  start_date: string;
  end_date: string;
  working_days: string[];
  holiday_dates: Set<string>;
  active_pattern: WorkPatternRow | null;
}): number {
  const { start, end } = clipPeriodToEmployment(
    input.period_start,
    input.period_end,
    input.start_date,
    input.end_date
  );
  if (end < start) return 0;

  const pat = input.active_pattern;
  let count = 0;
  for (const date of listDatesInclusive(start, end)) {
    if (input.holiday_dates.has(date)) continue;
    if (pat && !pat.is_casual) {
      const cycle_week = cycleWeekForDate(pat.effective_from, date, pat.cycle_weeks);
      const weekday = weekdayNameForDate(date);
      if (hoursOnPatternDay(pat.pattern, weekday, cycle_week) > 0) count += 1;
      continue;
    }
    const weekday = weekdayNameForDate(date);
    if (input.working_days.includes(weekday)) count += 1;
  }
  return count;
}
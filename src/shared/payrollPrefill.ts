import {
  addDaysISO,
  countWorkingDays,
  diffDaysISO,
} from './calc';
import {
  clipPeriodToEmployment,
  cycleWeekForDate,
  hoursOnPatternDay,
  isSaturday,
  isSunday,
  listDatesInclusive,
  parseWorkPatternJson,
  weekdayNameForDate,
  WorkPatternRow,
  type RosterDayInfo,
} from './workPattern';

export type DayTypePayItems = {
  ordinary_pay_item_id: number | null;
  saturday_pay_item_id: number | null;
  sunday_pay_item_id: number | null;
  public_holiday_pay_item_id: number | null;
};

export type PrefillPayslipHoursInput = {
  period_start: string;
  period_end: string;
  pay_cycle_days: number;
  working_days: string[];
  leave_excludes_holidays: boolean;
  holiday_dates: Set<string>;
  default_hours: number;
  start_date: string;
  end_date: string;
  pay_type_basis: 'Hourly' | 'Salary';
  standard_hours_per_week: number;
  active_pattern: WorkPatternRow | null;
  day_type_pay_items: DayTypePayItems;
};

export type HourAllocation = { date: string; pay_item_id: number; hours: number };

export type PrefillPayslipHoursResult = {
  hours_by_pay_item_id: Record<number, number>;
  roster_days: RosterDayInfo[];
  allocations: HourAllocation[];
  warnings: string[];
  scaled_default_total: number;
};

/** Weekdays on the company working_days list; public holidays are not excluded. */
function payrollWeekdaysInRange(
  rangeStart: string,
  rangeEnd: string,
  workingDays: string[]
): number {
  return countWorkingDays(rangeStart, rangeEnd, workingDays, false, new Set());
}

function referenceWorkingDaysInPayCycle(
  periodEnd: string,
  payCycleDays: number,
  workingDays: string[]
): number {
  const refStart = addDaysISO(periodEnd, -(Math.max(1, payCycleDays) - 1));
  return payrollWeekdaysInRange(refStart, periodEnd, workingDays);
}

export function prefillPayslipHours(input: PrefillPayslipHoursInput): PrefillPayslipHoursResult {
  const warnings: string[] = [];
  const hoursMap: Record<number, number> = {};
  const allocations: HourAllocation[] = [];
  const roster_days: RosterDayInfo[] = [];
  const { start, end } = clipPeriodToEmployment(
    input.period_start,
    input.period_end,
    input.start_date,
    input.end_date
  );

  const addHours = (payItemId: number | null, h: number, date?: string) => {
    if (!payItemId || !(h > 0)) return;
    hoursMap[payItemId] = Number(((hoursMap[payItemId] || 0) + h).toFixed(4));
    if (date) allocations.push({ date, pay_item_id: payItemId, hours: h });
  };

  const ordinaryId = input.day_type_pay_items.ordinary_pay_item_id;

  if (input.pay_type_basis === 'Salary') {
    const periodDays = Math.max(1, diffDaysISO(input.period_end, input.period_start) + 1);
    const ord =
      ordinaryId != null
        ? Number(((input.standard_hours_per_week * periodDays) / 7).toFixed(2))
        : 0;
    if (ordinaryId != null) {
      hoursMap[ordinaryId] = ord;
    }
    return { hours_by_pay_item_id: hoursMap, roster_days, allocations, warnings, scaled_default_total: ord };
  }

  const pat = input.active_pattern;
  if (pat?.is_casual) {
    return {
      hours_by_pay_item_id: hoursMap,
      roster_days,
      allocations,
      warnings,
      scaled_default_total: 0,
    };
  }
  if (!pat) {
    const wdPeriod = payrollWeekdaysInRange(start, end, input.working_days);
    const wdRef = referenceWorkingDaysInPayCycle(
      input.period_end,
      input.pay_cycle_days,
      input.working_days
    );
    const scaled =
      wdRef > 0 ? Number(((input.default_hours * wdPeriod) / wdRef).toFixed(2)) : input.default_hours;
    if (ordinaryId != null && scaled > 0) {
      hoursMap[ordinaryId] = scaled;
      const workDates = listDatesInclusive(start, end).filter((d) => {
        const wd = weekdayNameForDate(d);
        return input.working_days.includes(wd);
      });
      const perDay = workDates.length > 0 ? scaled / workDates.length : scaled;
      for (const d of workDates.length ? workDates : [end]) {
        allocations.push({
          date: d,
          pay_item_id: ordinaryId,
          hours: workDates.length ? perDay : scaled,
        });
      }
    }
    return {
      hours_by_pay_item_id: hoursMap,
      roster_days,
      allocations,
      warnings,
      scaled_default_total: scaled,
    };
  }

  const pattern = pat!.pattern;
  for (const date of listDatesInclusive(start, end)) {
    const cycle_week = cycleWeekForDate(pat.effective_from, date, pat.cycle_weeks);
    const weekday = weekdayNameForDate(date);
    const h = hoursOnPatternDay(pattern, weekday, cycle_week);
    const isPh = input.holiday_dates.has(date);
    roster_days.push({
      date,
      hours: h,
      cycle_week,
      weekday,
      is_public_holiday: isPh,
    });
    if (!(h > 0)) continue;

    if (isPh) {
      if (ordinaryId) {
        addHours(ordinaryId, h, date);
      }
      const phItem = input.day_type_pay_items.public_holiday_pay_item_id;
      warnings.push(
        phItem
          ? `${date}: public holiday — ${h} h prefilled as ordinary (paid not worked). Move to your public holiday pay item if they worked that day (do not pay both).`
          : `${date}: public holiday — ${h} h prefilled as ordinary (paid not worked). Set a public holiday pay item in Admin if they worked that day.`
      );
    } else if (isSunday(date)) {
      if (input.day_type_pay_items.sunday_pay_item_id) {
        addHours(input.day_type_pay_items.sunday_pay_item_id, h, date);
      } else {
        warnings.push(`Sunday ${date}: ${h} h — set Sunday pay item in Admin → Payroll and leave.`);
      }
    } else if (isSaturday(date)) {
      if (input.day_type_pay_items.saturday_pay_item_id) {
        addHours(input.day_type_pay_items.saturday_pay_item_id, h, date);
      } else {
        warnings.push(`Saturday ${date}: ${h} h — set Saturday pay item in Admin → Payroll and leave.`);
      }
    } else if (ordinaryId) {
      addHours(ordinaryId, h, date);
    }
  }

  for (const k of Object.keys(hoursMap)) {
    hoursMap[Number(k)] = Number(hoursMap[Number(k)].toFixed(2));
  }

  return {
    hours_by_pay_item_id: hoursMap,
    roster_days,
    allocations,
    warnings,
    scaled_default_total: 0,
  };
}
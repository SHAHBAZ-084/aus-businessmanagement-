import { diffDaysISO } from './calc';
import { noPatternPrefillHours } from './payrollFortnight';
import { PayTypeBasis } from './payrollSettings';
import {
  clipPeriodToEmployment,
  cycleWeekForDate,
  hoursOnPatternDay,
  isSaturday,
  isSunday,
  listDatesInclusive,
  weekdayNameForDate,
  WorkPatternRow,
  type RosterDayInfo,
} from './workPattern';

export type DayTypePayItems = {
  ordinary_pay_item_id: number | null;
  saturday_pay_item_id: number | null;
  sunday_pay_item_id: number | null;
  public_holiday_worked_pay_item_id: number | null;
  public_holiday_not_worked_pay_item_id: number | null;
};

export type PrefillPayslipHoursInput = {
  period_start: string;
  period_end: string;
  working_days: string[];
  holiday_dates: Set<string>;
  default_hours: number;
  start_date: string;
  end_date: string;
  pay_type_basis: PayTypeBasis;
  hours_per_day: number;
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

function unitsForDaily(hoursOnDay: number, hoursPerDay: number): number {
  if (!(hoursPerDay > 0)) return hoursOnDay;
  return Number((hoursOnDay / hoursPerDay).toFixed(4));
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

  const addUnits = (payItemId: number | null, units: number, date?: string) => {
    if (!payItemId || !(units > 0)) return;
    hoursMap[payItemId] = Number(((hoursMap[payItemId] || 0) + units).toFixed(4));
    if (date) allocations.push({ date, pay_item_id: payItemId, hours: units });
  };

  const ordinaryId = input.day_type_pay_items.ordinary_pay_item_id;
  const isDaily = input.pay_type_basis === 'Daily';
  const isCasualBasis = input.pay_type_basis === 'Casual';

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
  if (isCasualBasis || pat?.is_casual) {
    return {
      hours_by_pay_item_id: hoursMap,
      roster_days,
      allocations,
      warnings,
      scaled_default_total: 0,
    };
  }

  if (!pat) {
    if (isDaily) {
      const workDates = listDatesInclusive(start, end).filter((d) => {
        const wd = weekdayNameForDate(d);
        return input.working_days.includes(wd);
      });
      for (const d of workDates) {
        addUnits(ordinaryId, 1, d);
      }
      const total = workDates.length;
      return {
        hours_by_pay_item_id: hoursMap,
        roster_days,
        allocations,
        warnings,
        scaled_default_total: total,
      };
    }

    const scaled = noPatternPrefillHours(
      input.default_hours,
      input.working_days,
      start,
      end
    );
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

    const units = isDaily ? unitsForDaily(h, input.hours_per_day) : h;

    if (isPh) {
      const notWorkedId = input.day_type_pay_items.public_holiday_not_worked_pay_item_id;
      if (notWorkedId) {
        addUnits(notWorkedId, units, date);
        const workedId = input.day_type_pay_items.public_holiday_worked_pay_item_id;
        if (workedId) {
          warnings.push(
            `${date}: ${h} h on public holiday (not worked). Move to your public holiday worked pay item if they worked that day (not both).`
          );
        }
      } else if (ordinaryId) {
        addUnits(ordinaryId, units, date);
        warnings.push(
          `${date}: public holiday — ${h} h kept in ordinary (no underpay). Set PH not worked pay item in Admin → Payroll and leave.`
        );
      }
    } else if (isSunday(date)) {
      if (input.day_type_pay_items.sunday_pay_item_id) {
        addUnits(input.day_type_pay_items.sunday_pay_item_id, units, date);
      } else {
        warnings.push(`Sunday ${date}: ${h} h — set Sunday pay item in Admin → Payroll and leave.`);
      }
    } else if (isSaturday(date)) {
      if (input.day_type_pay_items.saturday_pay_item_id) {
        addUnits(input.day_type_pay_items.saturday_pay_item_id, units, date);
      } else {
        warnings.push(`Saturday ${date}: ${h} h — set Saturday pay item in Admin → Payroll and leave.`);
      }
    } else if (ordinaryId) {
      addUnits(ordinaryId, units, date);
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
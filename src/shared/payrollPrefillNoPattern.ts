import { noPatternPrefillHours } from './payrollFortnight';
import { PayTypeBasis } from './payrollSettings';
import { listDatesInclusive, weekdayNameForDate } from './workPattern';
import type { DayTypePayItems } from './payrollPrefill';

export function prefillNoPatternWeekdays(input: {
  start: string;
  end: string;
  working_days: string[];
  holiday_dates: Set<string>;
  default_hours: number;
  pay_type_basis: PayTypeBasis;
  day_type_pay_items: DayTypePayItems;
  ordinary_pay_item_id: number | null;
  addUnits: (payItemId: number | null, units: number, date?: string) => void;
  warnings: string[];
}): number {
  const workDates = listDatesInclusive(input.start, input.end).filter((d) => {
    const wd = weekdayNameForDate(d);
    return input.working_days.includes(wd);
  });
  const isDaily = input.pay_type_basis === 'Daily';
  const scaled = isDaily
    ? workDates.length
    : noPatternPrefillHours(input.default_hours, input.working_days, input.start, input.end);
  const perDay = workDates.length > 0 && !isDaily ? scaled / workDates.length : isDaily ? 1 : scaled;
  const ordinaryId = input.ordinary_pay_item_id;
  const notWorkedId = input.day_type_pay_items.public_holiday_not_worked_pay_item_id;
  const workedId = input.day_type_pay_items.public_holiday_worked_pay_item_id;

  for (const d of workDates.length ? workDates : [input.end]) {
    const units = workDates.length ? perDay : scaled;
    const isPh = input.holiday_dates.has(d);
    if (isPh) {
      if (notWorkedId) {
        input.addUnits(notWorkedId, units, d);
        if (workedId) {
          input.warnings.push(
            `${d}: public holiday (not worked). Move to your public holiday worked pay item if they worked that day (not both).`
          );
        }
      } else if (ordinaryId) {
        input.addUnits(ordinaryId, units, d);
        input.warnings.push(
          `${d}: public holiday kept in ordinary (no underpay). Set PH not worked pay item in Admin → Payroll and leave.`
        );
      }
    } else if (ordinaryId) {
      input.addUnits(ordinaryId, units, d);
    }
  }

  return scaled;
}
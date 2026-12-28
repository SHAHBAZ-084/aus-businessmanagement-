import Database from 'better-sqlite3';
import { ListItem } from '../../shared/types';
import { payItemMeta, PayTypeBasis } from '../../shared/payrollSettings';
import { prefillPayslipHours } from '../../shared/payrollPrefill';
import { ResolvedPayrollSettings } from '../../shared/payrollSettings';
import {
  buildHourlyLineAmountCents,
  salaryGrossCentsForPeriod,
} from '../../shared/payrollHourlyAmounts';
import { roundHalfUp } from '../../shared/calc';
import { detectSalaryPeriodKind, SalaryPeriodKind } from '../../shared/salaryPeriod';
import { workPatternEffectiveOn, rateCentsOnDate } from './workPattern';
import { loadStoredPayrollSettings } from './payrollConfig';

export function ordinaryPayItemId(activePayItems: ListItem[]): number | null {
  const acc = activePayItems.find((p) => {
    const m = payItemMeta(JSON.parse(p.meta_json || '{}'));
    return m.leave_accrual === true;
  });
  return acc?.id ?? activePayItems[0]?.id ?? null;
}

export function dayTypePayItemsFromStored(
  stored: ReturnType<typeof loadStoredPayrollSettings>,
  ordinaryId: number | null
) {
  return {
    ordinary_pay_item_id: ordinaryId,
    saturday_pay_item_id: stored.pay_item_saturday_id ?? null,
    sunday_pay_item_id: stored.pay_item_sunday_id ?? null,
    public_holiday_worked_pay_item_id: stored.pay_item_public_holiday_id ?? null,
    public_holiday_not_worked_pay_item_id: stored.pay_item_public_holiday_not_worked_id ?? null,
  };
}

export function assemblePayslipHoursAndAmounts(input: {
  employeeId: number;
  emp: {
    default_hours: number;
    start_date: string;
    end_date: string;
    rate_cents: number;
  };
  basis: PayTypeBasis;
  loadingPct: number;
  periodStart: string;
  periodEnd: string;
  datePaid: string;
  settings: ResolvedPayrollSettings;
  stored: ReturnType<typeof loadStoredPayrollSettings>;
  activePayItems: ListItem[];
  holidayDates: Set<string>;
  userHours: Record<number, number>;
  salaryPeriodKind?: SalaryPeriodKind;
  db: Database.Database;
}): {
  hoursMap: Record<number, number>;
  lineAmountCentsOverride?: Record<number, number>;
  salaryAmountProration?: number;
  salaryGrossOverrideCents?: number;
  prefillWarnings: string[];
  roster_days: import('../../shared/workPattern').RosterDayInfo[];
} {
  const ordinaryId = ordinaryPayItemId(input.activePayItems);
  const pat = workPatternEffectiveOn(input.employeeId, input.periodEnd, input.db);
  const prefill = prefillPayslipHours({
    period_start: input.periodStart,
    period_end: input.periodEnd,
    working_days: input.settings.working_days,
    holiday_dates: input.holidayDates,
    default_hours: input.emp.default_hours,
    start_date: input.emp.start_date,
    end_date: input.emp.end_date,
    pay_type_basis: input.basis,
    hours_per_day: input.settings.hours_per_day,
    standard_hours_per_week: input.settings.standard_hours_per_week,
    active_pattern: pat,
    day_type_pay_items: dayTypePayItemsFromStored(input.stored, ordinaryId),
  });

  const prefillIds = new Set(Object.keys(prefill.hours_by_pay_item_id).map(Number));
  const hoursMap: Record<number, number> = { ...prefill.hours_by_pay_item_id };
  for (const [idStr, h] of Object.entries(input.userHours)) {
    hoursMap[Number(idStr)] = Number(h) || 0;
  }

  const rateForDate = (date: string) =>
    rateCentsOnDate(input.employeeId, date, input.emp.rate_cents, input.db);

  if (input.basis === 'Salary') {
    const kind =
      input.salaryPeriodKind ?? detectSalaryPeriodKind(input.periodStart, input.periodEnd);
    const grossOverride = salaryGrossCentsForPeriod({
      period_start: input.periodStart,
      period_end: input.periodEnd,
      start_date: input.emp.start_date,
      end_date: input.emp.end_date,
      weeks_per_year: input.settings.weeks_per_year,
      working_days: input.settings.working_days,
      holiday_dates: input.holidayDates,
      active_pattern: pat,
      rateCentsForDate: rateForDate,
      periodKind: kind,
    });
    const override: Record<number, number> = {};
    if (ordinaryId != null) {
      override[ordinaryId] = grossOverride;
    }
    return {
      hoursMap,
      lineAmountCentsOverride: override,
      prefillWarnings: prefill.warnings,
      roster_days: prefill.roster_days,
    };
  }

  const extraHours: Record<number, number> = {};
  for (const [idStr, h] of Object.entries(hoursMap)) {
    const id = Number(idStr);
    if (!prefillIds.has(id) && (Number(h) || 0) > 0) {
      extraHours[id] = Number(h);
    }
  }

  const rebuilt = buildHourlyLineAmountCents({
    allocations: prefill.allocations,
    payItems: input.activePayItems,
    rateCentsForDate: rateForDate,
    loadingPct: input.loadingPct,
    extraHoursByPayItemId: extraHours,
    extraHoursRateCents: rateForDate(input.datePaid),
  });

  const loading = 1 + (input.loadingPct || 0) / 100;
  const multCache = new Map<number, number>();
  const multiplierFor = (payItemId: number): number => {
    if (multCache.has(payItemId)) return multCache.get(payItemId)!;
    const item = input.activePayItems.find((p) => p.id === payItemId);
    const meta = payItemMeta(JSON.parse(item?.meta_json || '{}'));
    const m = Number(meta.multiplier ?? 1);
    multCache.set(payItemId, m);
    return m;
  };

  const lineAmountCentsOverride: Record<number, number> = {
    ...rebuilt.lineAmountCentsOverride,
  };
  for (const id of Object.keys(hoursMap).map(Number)) {
    const prefH = prefill.hours_by_pay_item_id[id] ?? 0;
    const curH = hoursMap[id] ?? 0;
    if (Math.abs(curH - prefH) > 0.009) {
      const lineRate = rateForDate(input.datePaid) * loading * multiplierFor(id);
      lineAmountCentsOverride[id] = roundHalfUp(curH * lineRate);
    }
  }

  return {
    hoursMap,
    lineAmountCentsOverride:
      Object.keys(lineAmountCentsOverride).length > 0 ? lineAmountCentsOverride : undefined,
    prefillWarnings: prefill.warnings,
    roster_days: prefill.roster_days,
  };
}
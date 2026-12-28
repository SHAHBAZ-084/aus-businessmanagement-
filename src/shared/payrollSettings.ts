import { SettingsMap } from './types';

/** Settings owned by Admin → Payroll and leave (stored in DB only for payroll logic). */
export const PAYROLL_SETTING_KEYS = [
  'hours_per_day',
  'working_days',
  'standard_hours_per_week',
  'weeks_per_year',
  'pay_cycle_days',
  'pay_cycle_anchor',
  'date_paid_offset_days',
  'financial_year_start',
  'super_pct',
  'leave_excludes_holidays',
  'payg_method',
  'payg_fallback_pct',
  'pay_item_saturday_id',
  'pay_item_sunday_id',
  'pay_item_public_holiday_id',
  'pay_item_public_holiday_not_worked_id',
] as const;

export type PayrollSettingKey = (typeof PAYROLL_SETTING_KEYS)[number];
export type PaygMethodSetting = 'manual' | 'fallback' | 'tax_scale';

export type StoredPayrollSettings = {
  hours_per_day: number | null;
  working_days: string[] | null;
  standard_hours_per_week: number | null;
  weeks_per_year: number | null;
  pay_cycle_days: number | null;
  pay_cycle_anchor: string | null;
  date_paid_offset_days: number | null;
  financial_year_start: string | null;
  super_pct: number | null;
  leave_excludes_holidays: boolean | null;
  payg_method: PaygMethodSetting | null;
  payg_fallback_pct: number | null;
  pay_item_saturday_id: number | null;
  pay_item_sunday_id: number | null;
  pay_item_public_holiday_id: number | null;
  pay_item_public_holiday_not_worked_id: number | null;
};

export type PayTypeBasis = 'Hourly' | 'Salary' | 'Daily' | 'Casual';

export function emptyStoredPayrollSettings(): StoredPayrollSettings {
  return {
    hours_per_day: null,
    working_days: null,
    standard_hours_per_week: null,
    weeks_per_year: null,
    pay_cycle_days: null,
    pay_cycle_anchor: null,
    date_paid_offset_days: null,
    financial_year_start: null,
    super_pct: null,
    leave_excludes_holidays: null,
    payg_method: null,
    payg_fallback_pct: null,
    pay_item_saturday_id: null,
    pay_item_sunday_id: null,
    pay_item_public_holiday_id: null,
    pay_item_public_holiday_not_worked_id: null,
  };
}

export function readStoredPayrollSettings(
  rows: Array<{ key: string; value: string }>
): StoredPayrollSettings {
  const out = emptyStoredPayrollSettings();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  for (const key of PAYROLL_SETTING_KEYS) {
    const raw = map.get(key);
    if (raw === undefined) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      (out as Record<string, unknown>)[key] = parsed as never;
    } catch {
      (out as Record<string, unknown>)[key] = raw as never;
    }
  }
  if (out.payg_method != null) {
    const m = String(out.payg_method);
    if (m === 'manual' || m === 'fallback' || m === 'tax_scale') {
      out.payg_method = m;
    } else {
      out.payg_method = null;
    }
  }
  return out;
}

/** Resolved numbers/strings required by calc (only after validation passes). */
export type ResolvedPayrollSettings = Pick<
  SettingsMap,
  | 'hours_per_day'
  | 'working_days'
  | 'standard_hours_per_week'
  | 'weeks_per_year'
  | 'super_pct'
  | 'payg_fallback_pct'
> & {
  pay_cycle_days: number;
  pay_cycle_anchor: string;
  date_paid_offset_days: number;
  financial_year_start: string;
  leave_excludes_holidays: boolean;
  payg_method: PaygMethodSetting;
};

export function payItemMeta(meta: Record<string, unknown>): {
  multiplier: number | null;
  ote: boolean | null;
  leave_accrual: boolean | null;
  show_when_zero: boolean | null;
} {
  return {
    multiplier: meta.multiplier != null && meta.multiplier !== '' ? Number(meta.multiplier) : null,
    ote: typeof meta.ote === 'boolean' ? meta.ote : meta.ote != null ? Boolean(meta.ote) : null,
    leave_accrual:
      typeof meta.leave_accrual === 'boolean'
        ? meta.leave_accrual
        : meta.leave_accrual != null
          ? Boolean(meta.leave_accrual)
          : null,
    show_when_zero:
      typeof meta.show_when_zero === 'boolean'
        ? meta.show_when_zero
        : meta.show_when_zero != null
          ? Boolean(meta.show_when_zero)
          : null,
  };
}

export function payTypeMeta(meta: Record<string, unknown>): {
  basis: PayTypeBasis | null;
  loading_pct: number | null;
} {
  const basisRaw = meta.basis;
  const basis: PayTypeBasis | null =
    basisRaw === 'Salary' ||
    basisRaw === 'Hourly' ||
    basisRaw === 'Daily' ||
    basisRaw === 'Casual'
      ? basisRaw
      : null;
  return {
    basis,
    loading_pct:
      meta.loading_pct != null && meta.loading_pct !== ''
        ? Number(meta.loading_pct)
        : null,
  };
}

export function leaveTypeMeta(meta: Record<string, unknown>): {
  paid: boolean | null;
  accrual_amount: number | null;
  accrual_unit: string | null;
  has_balance: boolean | null;
  show_on_payslip: boolean | null;
  payslip_order: number | null;
  accrual_pay_type_ids: number[];
} {
  const ids = Array.isArray(meta.accrual_pay_type_ids)
    ? meta.accrual_pay_type_ids.map((x) => Number(x)).filter((n) => Number.isFinite(n))
    : [];
  return {
    paid: typeof meta.paid === 'boolean' ? meta.paid : meta.paid != null ? Boolean(meta.paid) : null,
    accrual_amount:
      meta.accrual_amount != null && meta.accrual_amount !== ''
        ? Number(meta.accrual_amount)
        : null,
    accrual_unit: meta.accrual_unit != null ? String(meta.accrual_unit) : null,
    has_balance:
      typeof meta.has_balance === 'boolean'
        ? meta.has_balance
        : meta.has_balance != null
          ? Boolean(meta.has_balance)
          : null,
    show_on_payslip:
      typeof meta.show_on_payslip === 'boolean'
        ? meta.show_on_payslip
        : meta.show_on_payslip != null
          ? Boolean(meta.show_on_payslip)
          : null,
    payslip_order:
      meta.payslip_order != null && meta.payslip_order !== ''
        ? Number(meta.payslip_order)
        : null,
    accrual_pay_type_ids: ids,
  };
}
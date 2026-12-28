import { ListItem } from './types';
import {
  leaveTypeMeta,
  payItemMeta,
  payTypeMeta,
  PaygMethodSetting,
  ResolvedPayrollSettings,
  StoredPayrollSettings,
} from './payrollSettings';

export function storedPayrollWarnings(stored: StoredPayrollSettings, holidayCount: number): string[] {
  const warnings: string[] = [];
  if (holidayCount === 0) {
    warnings.push('No public holidays entered. Leave day counts will not exclude holidays.');
  }
  return warnings;
}

function isPositiveNumber(v: number | null): v is number {
  return v != null && Number.isFinite(v) && v > 0;
}

function isNonNegativeNumber(v: number | null): v is number {
  return v != null && Number.isFinite(v) && v >= 0;
}

export function validateStoredPayrollSettings(
  stored: StoredPayrollSettings,
  opts?: { forPreview?: boolean; allowBlankSuper?: boolean }
): string[] {
  const errors: string[] = [];
  if (!isPositiveNumber(stored.hours_per_day)) {
    errors.push('Set Hours per day in Admin → Payroll and leave.');
  }
  if (!stored.working_days || stored.working_days.length === 0) {
    errors.push('Set Working days in Admin → Payroll and leave.');
  }
  if (!isPositiveNumber(stored.standard_hours_per_week)) {
    errors.push('Set Standard hours per week in Admin → Payroll and leave.');
  }
  if (!isPositiveNumber(stored.weeks_per_year)) {
    errors.push('Set Weeks per year in Admin → Payroll and leave.');
  }
  if (!isPositiveNumber(stored.pay_cycle_days)) {
    errors.push('Set Pay cycle length (days) in Admin → Payroll and leave.');
  }
  if (!stored.pay_cycle_anchor || !/^\d{4}-\d{2}-\d{2}$/.test(stored.pay_cycle_anchor)) {
    errors.push('Set Pay cycle start date in Admin → Payroll and leave.');
  }
  if (!isNonNegativeNumber(stored.date_paid_offset_days)) {
    errors.push('Set Date paid offset days in Admin → Payroll and leave.');
  }
  if (!stored.financial_year_start || !/^\d{2}-\d{2}$/.test(stored.financial_year_start)) {
    errors.push('Set Financial year start in Admin → Payroll and leave.');
  }
  if (!isNonNegativeNumber(stored.super_pct)) {
    if (!(opts?.forPreview || opts?.allowBlankSuper)) {
      errors.push('Set Super % in Admin → Payroll and leave.');
    }
  }
  if (stored.leave_excludes_holidays === null) {
    errors.push('Set whether leave excludes public holidays in Admin → Payroll and leave.');
  }
  if (!stored.payg_method) {
    errors.push('Set PAYG method in Admin → Payroll and leave.');
  } else if (stored.payg_method === 'fallback') {
    if (!isPositiveNumber(stored.payg_fallback_pct)) {
      errors.push('Set PAYG fallback % in Admin → Payroll and leave.');
    }
  }
  return errors;
}

export function resolvePayrollSettings(
  stored: StoredPayrollSettings,
  opts?: { forPreview?: boolean; allowBlankSuper?: boolean }
): ResolvedPayrollSettings | null {
  const errors = validateStoredPayrollSettings(stored, opts);
  if (errors.length) return null;
  return {
    hours_per_day: stored.hours_per_day!,
    working_days: stored.working_days!,
    standard_hours_per_week: stored.standard_hours_per_week!,
    weeks_per_year: stored.weeks_per_year!,
    pay_cycle_days: stored.pay_cycle_days!,
    pay_cycle_anchor: stored.pay_cycle_anchor!,
    date_paid_offset_days: stored.date_paid_offset_days!,
    financial_year_start: stored.financial_year_start!,
    super_pct: stored.super_pct ?? 0,
    leave_excludes_holidays: stored.leave_excludes_holidays!,
    payg_method: stored.payg_method as PaygMethodSetting,
    payg_fallback_pct: stored.payg_fallback_pct ?? 0,
  };
}

export function validatePayrollCatalog(
  payTypes: ListItem[],
  payItems: ListItem[],
  leaveTypes: ListItem[]
): string[] {
  const errors: string[] = [];
  const activePayTypes = payTypes.filter((p) => p.active);
  const activePayItems = payItems.filter((p) => p.active);
  const activeLeaveTypes = leaveTypes.filter((p) => p.active);

  if (activePayTypes.length === 0) {
    errors.push('Add at least one active pay type in Admin → Payroll and leave.');
  }
  for (const pt of activePayTypes) {
    const meta = payTypeMeta((pt.meta || {}) as Record<string, unknown>);
    if (!pt.name.trim()) errors.push('Every active pay type needs a name.');
    if (!meta.basis) {
      errors.push(`Set basis for pay type “${pt.name}” in Admin → Payroll and leave.`);
    }
    if (meta.loading_pct === null) {
      errors.push(`Set loading % for pay type “${pt.name}” in Admin → Payroll and leave.`);
    }
  }

  if (activePayItems.length === 0) {
    errors.push('Add at least one active pay item in Admin → Payroll and leave.');
  }
  let accrualItemCount = 0;
  for (const pi of activePayItems) {
    const meta = payItemMeta((pi.meta || {}) as Record<string, unknown>);
    if (meta.multiplier === null || !Number.isFinite(meta.multiplier)) {
      errors.push(`Set rate multiplier for pay item “${pi.name}” in Admin → Payroll and leave.`);
    }
    if (meta.ote === null) {
      errors.push(`Set super (OTE) yes/no for pay item “${pi.name}” in Admin → Payroll and leave.`);
    }
    if (meta.leave_accrual === null) {
      errors.push(
        `Set leave accrual yes/no for pay item “${pi.name}” in Admin → Payroll and leave.`
      );
    } else if (meta.leave_accrual) accrualItemCount++;
    if (meta.show_when_zero === null) {
      errors.push(
        `Set show when zero for pay item “${pi.name}” in Admin → Payroll and leave.`
      );
    }
  }

  const needsAccrual = activeLeaveTypes.some((lt) => {
    const m = leaveTypeMeta((lt.meta || {}) as Record<string, unknown>);
    return m.has_balance && m.accrual_amount != null && m.accrual_amount > 0 && m.accrual_unit !== 'none';
  });
  if (needsAccrual && accrualItemCount === 0) {
    errors.push(
      'Turn on leave accrual for at least one pay item in Admin → Payroll and leave.'
    );
  }

  for (const lt of activeLeaveTypes) {
    const meta = leaveTypeMeta((lt.meta || {}) as Record<string, unknown>);
    if (meta.paid === null) {
      errors.push(`Set paid yes/no for leave type “${lt.name}” in Admin → Payroll and leave.`);
    }
    if (meta.has_balance === null) {
      errors.push(`Set has balance for leave type “${lt.name}” in Admin → Payroll and leave.`);
    }
    if (meta.show_on_payslip === null) {
      errors.push(
        `Set show on payslip for leave type “${lt.name}” in Admin → Payroll and leave.`
      );
    }
    if (meta.has_balance) {
      if (meta.accrual_unit === null) {
        errors.push(`Set accrual unit for leave type “${lt.name}” in Admin → Payroll and leave.`);
      }
      if (meta.accrual_amount === null) {
        errors.push(`Set accrual amount for leave type “${lt.name}” in Admin → Payroll and leave.`);
      }
      if (meta.accrual_pay_type_ids.length === 0) {
        errors.push(
          `Choose pay types that earn leave type “${lt.name}” in Admin → Payroll and leave.`
        );
      }
    }
  }

  return errors;
}

export function validateEmployeeForPayslip(input: {
  payTypeItemId: number | null | undefined;
  payTypes: ListItem[];
  rateCents: number;
  taxScaleId: number | null | undefined;
  paygMethod: PaygMethodSetting | null;
  paygOverrideDollars?: number | null;
}): string[] {
  const errors: string[] = [];
  if (!input.payTypeItemId) {
    errors.push('Choose a pay type on the employee record.');
    return errors;
  }
  const pt = input.payTypes.find((p) => p.id === input.payTypeItemId);
  if (!pt || !pt.active) {
    errors.push('Employee pay type is missing or inactive. Update the employee or Admin pay types.');
    return errors;
  }
  const meta = payTypeMeta((pt.meta || {}) as Record<string, unknown>);
  if (!meta.basis) {
    errors.push(`Pay type “${pt.name}” has no basis set in Admin → Payroll and leave.`);
  }
  if (meta.loading_pct === null) {
    errors.push(`Pay type “${pt.name}” has no loading % set in Admin → Payroll and leave.`);
  }
  if (!(input.rateCents > 0)) {
    errors.push('Set the employee pay rate.');
  }

  if (input.paygMethod === 'manual') {
    const o = input.paygOverrideDollars;
    if (o === undefined || o === null || Number.isNaN(Number(o))) {
      errors.push('Enter PAYG tax on this payslip (Admin method is manual entry).');
    }
  } else if (input.paygMethod === 'tax_scale') {
    if (!input.taxScaleId) {
      errors.push('Assign a PAYG tax scale on the employee record.');
    }
  }
  return errors;
}

export function validatePayrollConfig(input: {
  stored: StoredPayrollSettings;
  holidayCount: number;
  payTypes: ListItem[];
  payItems: ListItem[];
  leaveTypes: ListItem[];
  forPreview?: boolean;
  allowBlankSuper?: boolean;
  employee?: {
    payTypeItemId: number | null | undefined;
    rateCents: number;
    taxScaleId: number | null | undefined;
    paygOverrideDollars?: number | null;
  };
}): { ok: boolean; errors: string[]; warnings: string[] } {
  const valOpts = {
    forPreview: input.forPreview,
    allowBlankSuper: input.allowBlankSuper,
  };
  const errors = [
    ...validateStoredPayrollSettings(input.stored, valOpts),
    ...validatePayrollCatalog(input.payTypes, input.payItems, input.leaveTypes),
  ];
  const warnings = [...storedPayrollWarnings(input.stored, input.holidayCount)];
  if (input.stored.super_pct == null) {
    warnings.push('Super % is not set — super will show as $0 until you confirm or set it in Admin.');
  }
  const resolved = resolvePayrollSettings(input.stored, valOpts);
  if (input.employee && resolved) {
    errors.push(
      ...validateEmployeeForPayslip({
        payTypeItemId: input.employee.payTypeItemId,
        payTypes: input.payTypes,
        rateCents: input.employee.rateCents,
        taxScaleId: input.employee.taxScaleId,
        paygMethod: resolved.payg_method,
        paygOverrideDollars: input.employee.paygOverrideDollars,
      })
    );
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}
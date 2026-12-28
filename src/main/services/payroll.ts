import Database from 'better-sqlite3';
import { getDb } from '../db';
import { Payslip, PayslipLine, PayslipLeaveRow, TaxMethod } from '../../shared/types';
import {
  addDaysISO,
  calcPayslipEngine,
  diffDaysISO,
  formatDateAU,
  formatMoney,
  getFinancialYearStartForDate,
  getLatestPayPeriod,
  getTodayISO,
  splitLeaveHoursInPeriod,
} from '../../shared/calc';
import {
  decodeCursor,
  encodeCursor,
  offsetPageResult,
  PageQuery,
  PageResult,
  resolveTablePage,
} from '../../shared/paging';
import { addAudit } from './audit';
import { buildPayslipSnapshot, writeDocSnapshot } from './docSnapshots';
import { getContact, computeEmployeeLeaveBalances } from './contacts';
import { listItemsByKey } from './lists';
import { listPublicHolidays } from './holidays';
import { isNegativeTypedValue } from '../../shared/nonNegative';
import { payTypeMeta, leaveTypeMeta, PayTypeBasis } from '../../shared/payrollSettings';
import { detectSalaryPeriodKind, SalaryPeriodKind } from '../../shared/salaryPeriod';
import { validatePayrollConfig, resolvePayrollSettings } from '../../shared/payrollValidation';
import { loadStoredPayrollSettings } from './payrollConfig';
import { resolveValidScaleRowsForDate } from './tax';
import { assemblePayslipHoursAndAmounts, ordinaryPayItemId } from './payrollBuild';
import {
  fullTimeCapForPeriod,
  payslipHoursTooHighForPeriod,
  sumEnteredPayUnits,
} from '../../shared/payrollPeriodHoursCap';

export interface PayslipPreviewOptions {
  period_start?: string;
  period_end?: string;
  date_paid?: string;
  template_name?: string;
  hours_by_pay_item_id?: Record<number, number>;
  payg_override_dollars?: number | null;
  /** Omit this payslip from FY YTD and leave accrual when recalculating. */
  exclude_payslip_id?: number;
  confirm_blank_tax_super?: boolean;
  /** Salary only: override detected period shape. */
  salary_period_kind?: SalaryPeriodKind;
  confirm_high_hours?: boolean;
}

function payslipHoursHighError(
  employeeId: number,
  options: PayslipPreviewOptions,
  db: Database.Database
): string | null {
  const contact = getContact(employeeId, db);
  if (!contact?.employee) return null;
  const stored = loadStoredPayrollSettings(db);
  const settings = resolvePayrollSettings(stored, { forPreview: true, allowBlankSuper: true });
  if (!settings) return null;
  const suggested = suggestPayslipPeriod(employeeId, db);
  const periodStart = options.period_start || suggested.period_start;
  const periodEnd = options.period_end || suggested.period_end;
  const payType = listItemsByKey('pay_types', true, db).find(
    (p) => p.id === contact.employee!.pay_type_item_id
  );
  const basis = resolveEmployeePayBasis(
    payTypeMeta((payType?.meta || {}) as Record<string, unknown>)
  );
  if (basis === 'Salary' || basis === 'Casual') return null;
  const cap = fullTimeCapForPeriod(
    periodStart,
    periodEnd,
    settings.working_days,
    settings.hours_per_day,
    basis
  );
  const entered = sumEnteredPayUnits(options.hours_by_pay_item_id);
  const msg = payslipHoursTooHighForPeriod(entered, cap);
  return msg;
}

function resolveEmployeePayBasis(meta: ReturnType<typeof payTypeMeta>): PayTypeBasis {
  if (meta.basis === 'Salary' || meta.basis === 'Daily' || meta.basis === 'Casual') {
    return meta.basis;
  }
  return 'Hourly';
}

export function suggestPayslipPeriod(
  employeeId: number,
  db: Database.Database = getDb()
): {
  period_start: string;
  period_end: string;
  date_paid: string;
  suggested_length_days: number;
} {
  const contact = getContact(employeeId, db);
  const today = getTodayISO();
  if (!contact?.employee) {
    return {
      period_start: today,
      period_end: today,
      date_paid: today,
      suggested_length_days: 14,
    };
  }
  const latest = db
    .prepare(
      `SELECT period_start, period_end FROM payslips
       WHERE employee_id = ?
       ORDER BY period_end DESC, id DESC
       LIMIT 1`
    )
    .get(employeeId) as { period_start: string; period_end: string } | undefined;
  if (latest) {
    const len = diffDaysISO(latest.period_end, latest.period_start) + 1;
    const start = addDaysISO(latest.period_end, 1);
    const end = addDaysISO(start, Math.max(0, len - 1));
    return {
      period_start: start,
      period_end: end,
      date_paid: today,
      suggested_length_days: len,
    };
  }
  const start = contact.employee.start_date || today;
  return {
    period_start: start,
    period_end: start,
    date_paid: today,
    suggested_length_days: 14,
  };
}

type PayslipBuildMode = 'preview' | 'generate';

export function getDefaultPayPeriod(
  businessId: number,
  db: Database.Database = getDb()
): {
  period_start: string;
  period_end: string;
  date_paid: string;
  closed: boolean;
  payroll_configured: boolean;
} {
  const resolved = resolvePayrollSettings(loadStoredPayrollSettings(db));
  if (!resolved) {
    const today = getTodayISO();
    return {
      period_start: '',
      period_end: '',
      date_paid: today,
      closed: false,
      payroll_configured: false,
    };
  }
  const today = getTodayISO();
  const period = getLatestPayPeriod(
    today,
    resolved.pay_cycle_anchor,
    resolved.pay_cycle_days
  );
  const datePaid = addDaysISO(period.periodEnd, resolved.date_paid_offset_days);
  const row = db
    .prepare(
      'SELECT closed FROM pay_periods WHERE business_id = ? AND period_start = ? AND period_end = ?'
    )
    .get(businessId, period.periodStart, period.periodEnd) as { closed: number } | undefined;

  return {
    period_start: period.periodStart,
    period_end: period.periodEnd,
    date_paid: datePaid,
    closed: Boolean(row?.closed),
    payroll_configured: true,
  };
}

export function closePayPeriod(
  businessId: number,
  periodStart: string,
  periodEnd: string,
  closed: boolean,
  db: Database.Database = getDb()
): { ok: boolean } {
  db.prepare(
    `INSERT INTO pay_periods (business_id, period_start, period_end, closed)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(business_id, period_start, period_end) DO UPDATE SET closed = excluded.closed`
  ).run(businessId, periodStart, periodEnd, closed ? 1 : 0);

  addAudit(
    `Admin ${closed ? 'closed' : 'reopened'} pay period ${formatDateAU(periodStart)} - ${formatDateAU(periodEnd)}`,
    businessId,
    db
  );
  return { ok: true };
}

export function listPayslipConfigWarnings(
  employeeId: number,
  options: PayslipPreviewOptions,
  db: Database.Database = getDb()
): string[] {
  const contact = getContact(employeeId, db);
  if (!contact || !contact.employee) return [];
  const emp = contact.employee;
  const stored = loadStoredPayrollSettings(db);
  const holidays = listPublicHolidays(db);
  const payTypes = listItemsByKey('pay_types', true, db);
  const payItems = listItemsByKey('pay_items', true, db);
  const leaveTypes = listItemsByKey('leave_types', true, db);
  const base = validatePayrollConfig({
    stored,
    holidayCount: holidays.length,
    payTypes,
    payItems,
    leaveTypes,
    forPreview: true,
    allowBlankSuper: true,
    employee: {
      payTypeItemId: emp.pay_type_item_id,
      rateCents: emp.rate_cents,
      taxScaleId: emp.tax_scale_id,
      paygOverrideDollars: options.payg_override_dollars,
    },
  });
  const warnings = [...base.warnings];
  const high = payslipHoursHighError(employeeId, options, db);
  if (high) warnings.push(`${high} Confirm before generating.`);
  return warnings;
}

export function listPayslipConfigErrors(
  employeeId: number,
  options: PayslipPreviewOptions,
  db: Database.Database = getDb(),
  mode: PayslipBuildMode = 'preview'
): string[] {
  const contact = getContact(employeeId, db);
  if (!contact || !contact.employee) return ['Employee not found'];
  const emp = contact.employee;
  const stored = loadStoredPayrollSettings(db);
  const holidays = listPublicHolidays(db);
  const payTypes = listItemsByKey('pay_types', true, db);
  const payItems = listItemsByKey('pay_items', true, db);
  const leaveTypes = listItemsByKey('leave_types', true, db);
  const forPreview = mode === 'preview';
  const base = validatePayrollConfig({
    stored,
    holidayCount: holidays.length,
    payTypes,
    payItems,
    leaveTypes,
    forPreview,
    allowBlankSuper: Boolean(options.confirm_blank_tax_super),
    employee: {
      payTypeItemId: emp.pay_type_item_id,
      rateCents: emp.rate_cents,
      taxScaleId: emp.tax_scale_id,
      paygOverrideDollars: options.payg_override_dollars,
    },
  });
  const errors = [...base.errors];
  if (
    mode === 'generate' &&
    stored.super_pct == null &&
    !options.confirm_blank_tax_super
  ) {
    errors.push(
      'Super % is not set. Confirm you want to generate with $0 super, or set Super % in Admin → Payroll and leave.'
    );
  }
  const high = payslipHoursHighError(employeeId, options, db);
  if (mode === 'generate' && high && !options.confirm_high_hours) {
    errors.push(`${high} Confirm you want to generate with these hours.`);
  }
  const periodStart = options.period_start || suggestPayslipPeriod(employeeId, db).period_start;
  const periodEnd = options.period_end || options.period_start || periodStart;
  if (periodStart && periodEnd && periodEnd >= periodStart) {
    const excludeId = options.exclude_payslip_id ? Number(options.exclude_payslip_id) : 0;
    const overlap = findOverlappingPayslip(employeeId, periodStart, periodEnd, db, excludeId);
    if (overlap) {
      errors.push(
        `Payslip dates overlap an existing payslip (${formatDateAU(overlap.period_start)} – ${formatDateAU(overlap.period_end)}).`
      );
    }
  }
  const resolved = resolvePayrollSettings(stored, {
    forPreview,
    allowBlankSuper: Boolean(options.confirm_blank_tax_super),
  });
  if (resolved?.payg_method === 'tax_scale') {
    const datePaid =
      options.date_paid ||
      (() => {
        try {
          return getDefaultPayPeriod(contact.business_id, db).date_paid;
        } catch {
          return options.period_end || getTodayISO();
        }
      })();
    const { rows } = resolveValidScaleRowsForDate(emp.tax_scale_id, datePaid, db);
    if (!rows || rows.length === 0) {
      errors.push(
        'Employee tax scale is missing or has no valid rows for the payment date. Check Admin → Tax scales.'
      );
    }
  }
  return errors;
}

export function findOverlappingPayslip(
  employeeId: number,
  periodStart: string,
  periodEnd: string,
  db: Database.Database = getDb(),
  excludePayslipId = 0
): { id: number; period_start: string; period_end: string } | null {
  const row = (
    excludePayslipId
      ? db.prepare(
          `SELECT id, period_start, period_end FROM payslips
           WHERE employee_id = ? AND period_start <= ? AND period_end >= ? AND id != ?
           ORDER BY period_start DESC LIMIT 1`
        )
      : db.prepare(
          `SELECT id, period_start, period_end FROM payslips
           WHERE employee_id = ? AND period_start <= ? AND period_end >= ?
           ORDER BY period_start DESC LIMIT 1`
        )
  ).get(
    ...(excludePayslipId
      ? [employeeId, periodEnd, periodStart, excludePayslipId]
      : [employeeId, periodEnd, periodStart])
  ) as { id: number; period_start: string; period_end: string } | undefined;
  return row || null;
}

export function prefillPayslipHoursForEmployee(
  employeeId: number,
  periodStart: string,
  periodEnd: string,
  db: Database.Database = getDb()
): {
  hours_by_pay_item_id: Record<number, number>;
  warnings: string[];
  roster_days: import('../../shared/workPattern').RosterDayInfo[];
} {
  const contact = getContact(employeeId, db);
  if (!contact?.employee) {
    return { hours_by_pay_item_id: {}, warnings: ['Employee not found'], roster_days: [] };
  }
  const stored = loadStoredPayrollSettings(db);
  const settings = resolvePayrollSettings(stored, { forPreview: true, allowBlankSuper: true });
  if (!settings) {
    return { hours_by_pay_item_id: {}, warnings: ['Configure payroll settings first.'], roster_days: [] };
  }
  const emp = contact.employee;
  const payItems = listItemsByKey('pay_items', true, db).filter((p) => p.active);
  const payType = listItemsByKey('pay_types', true, db).find((p) => p.id === emp.pay_type_item_id);
  const ptMeta = payTypeMeta((payType?.meta || {}) as Record<string, unknown>);
  const basis = resolveEmployeePayBasis(ptMeta);
  const built = assemblePayslipHoursAndAmounts({
    employeeId,
    emp: {
      default_hours: emp.default_hours,
      start_date: emp.start_date,
      end_date: emp.end_date || '',
      rate_cents: emp.rate_cents,
    },
    basis,
    loadingPct: ptMeta.loading_pct ?? 0,
    periodStart,
    periodEnd,
    datePaid: periodEnd,
    settings,
    stored,
    activePayItems: payItems,
    holidayDates: new Set(listPublicHolidays(db).map((h) => h.date)),
    userHours: {},
    db,
  });
  return {
    hours_by_pay_item_id: built.hoursMap,
    warnings: built.prefillWarnings,
    roster_days: built.roster_days,
  };
}

function buildPayslipCalculation(
  employeeId: number,
  options: PayslipPreviewOptions,
  db: Database.Database,
  mode: PayslipBuildMode = 'preview'
) {
  const configErrors = listPayslipConfigErrors(employeeId, options, db, mode);
  if (configErrors.length > 0) {
    throw new Error(configErrors.join('\n'));
  }

  const contact = getContact(employeeId, db)!;
  const emp = contact.employee!;
  const stored = loadStoredPayrollSettings(db);
  const settings = resolvePayrollSettings(stored, {
    forPreview: mode === 'preview',
    allowBlankSuper: Boolean(options.confirm_blank_tax_super),
  })!;
  const suggested = suggestPayslipPeriod(employeeId, db);
  const periodStart = options.period_start || suggested.period_start;
  const periodEnd = options.period_end || suggested.period_end;
  const datePaid = options.date_paid || getTodayISO();
  const periodDays = Math.max(1, diffDaysISO(periodEnd, periodStart) + 1);

  const payItems = listItemsByKey('pay_items', true, db);
  const activePayItems = payItems.filter((p) => p.active);
  const leaveTypes = listItemsByKey('leave_types', true, db);
  const holidayDates = new Set(listPublicHolidays(db).map((h) => h.date));

  const payType = listItemsByKey('pay_types', true, db).find((p) => p.id === emp.pay_type_item_id);
  const ptMeta = payTypeMeta((payType?.meta || {}) as Record<string, unknown>);
  const basis = resolveEmployeePayBasis(ptMeta);
  const salaryKind =
    basis === 'Salary'
      ? options.salary_period_kind ?? detectSalaryPeriodKind(periodStart, periodEnd)
      : undefined;

  const hourBuild = assemblePayslipHoursAndAmounts({
    employeeId,
    emp: {
      default_hours: emp.default_hours,
      start_date: emp.start_date,
      end_date: emp.end_date || '',
      rate_cents: emp.rate_cents,
    },
    basis,
    loadingPct: ptMeta.loading_pct ?? 0,
    periodStart,
    periodEnd,
    datePaid,
    settings,
    stored,
    activePayItems,
    holidayDates,
    userHours: options.hours_by_pay_item_id || {},
    salaryPeriodKind: salaryKind,
    db,
  });

  const hoursMap = hourBuild.hoursMap;
  const defaultItemId = ordinaryPayItemId(activePayItems);
  const defaultOrdHours = defaultItemId ? Number(hoursMap[defaultItemId] || 0) : 0;

  const leaveEntries = db
    .prepare('SELECT * FROM leave_entries WHERE contact_id = ? AND first_day <= ? AND last_day >= ?')
    .all(employeeId, periodEnd, periodStart) as Array<{
    leave_type_item_id: number;
    first_day: string;
    last_day: string;
  }>;

  const leaveMetaMap = new Map(
    leaveTypes.map((lt) => [lt.id, leaveTypeMeta((lt.meta || {}) as Record<string, unknown>)])
  );
  let unpaidHours = 0;
  let paidLeaveHoursForAccrual = 0;
  const takenByType: Record<number, number> = {};

  for (const le of leaveEntries) {
    const hrs = splitLeaveHoursInPeriod(
      le.first_day,
      le.last_day,
      periodStart,
      periodEnd,
      settings.hours_per_day,
      settings.working_days,
      settings.leave_excludes_holidays,
      holidayDates
    );
    const meta = leaveMetaMap.get(le.leave_type_item_id);
    if (meta?.paid === false) {
      unpaidHours += hrs;
    } else {
      paidLeaveHoursForAccrual += hrs;
    }
    if (meta?.has_balance) {
      takenByType[le.leave_type_item_id] = (takenByType[le.leave_type_item_id] || 0) + hrs;
    }
  }

  const fyStart = getFinancialYearStartForDate(datePaid, settings.financial_year_start);
  const fyEndYear = Number(fyStart.slice(0, 4)) + 1;
  const fyEnd = addDaysISO(`${fyEndYear}-${fyStart.slice(5)}`, -1);

  const openInSameFy = Boolean(
    emp.opening_date && emp.opening_date >= fyStart && emp.opening_date <= fyEnd
  );

  const excludeId = options.exclude_payslip_id ? Number(options.exclude_payslip_id) : 0;
  const savedFySlips = (
    excludeId
      ? db.prepare(
          `SELECT lines_json, gross_cents, tax_cents, super_cents
           FROM payslips
           WHERE employee_id = ? AND date_paid >= ? AND date_paid <= ?
             AND period_end < ? AND id != ?`
        )
      : db.prepare(
          `SELECT lines_json, gross_cents, tax_cents, super_cents
           FROM payslips
           WHERE employee_id = ? AND date_paid >= ? AND date_paid <= ?
             AND period_end < ?`
        )
  ).all(
    ...(excludeId
      ? [employeeId, fyStart, fyEnd, periodStart, excludeId]
      : [employeeId, fyStart, fyEnd, periodStart])
  ) as Array<{
    lines_json: string;
    gross_cents: number;
    tax_cents: number;
    super_cents: number;
  }>;

  let savedGross = 0;
  let savedTax = 0;
  let savedSuper = 0;
  const savedByItem: Record<number, number> = {};
  for (const s of savedFySlips) {
    savedGross += s.gross_cents;
    savedTax += s.tax_cents;
    savedSuper += s.super_cents;
    try {
      const ls = JSON.parse(s.lines_json || '[]') as PayslipLine[];
      for (const l of ls) {
        savedByItem[l.pay_item_id] = (savedByItem[l.pay_item_id] || 0) + l.amount_cents;
      }
    } catch {
      // ignore
    }
  }

  // Leave balances before this payslip
  const balancesBefore = computeEmployeeLeaveBalances(employeeId, db, {
    excludePayslipIds: excludeId ? [excludeId] : undefined,
  });
  const balanceBeforeMap: Record<number, number> = {};
  for (const b of balancesBefore) {
    balanceBeforeMap[b.leave_type_item_id] = b.balance_hours;
  }

  const payTypes = listItemsByKey('pay_types', true, db);
  const { scale, rows: scaleRows } = resolveValidScaleRowsForDate(
    emp.tax_scale_id,
    datePaid,
    db
  );

  const calc = calcPayslipEngine({
    payTypeBasis: basis,
    payTypeLoadingPct: ptMeta.loading_pct ?? 0,
    employeePayTypeId: emp.pay_type_item_id,
    rateCents: emp.rate_cents,
    defaultOrdinaryHours: defaultOrdHours,
    lineAmountCentsOverride: hourBuild.lineAmountCentsOverride,
    hoursByPayItemId: hoursMap,
    payItems,
    leaveTypes,
    unpaidLeaveHours: unpaidHours,
    paidLeaveHoursForAccrual: paidLeaveHoursForAccrual,
    takenLeaveHoursByTypeId: takenByType,
    openingYtd: {
      inSameFy: openInSameFy,
      grossCents: emp.opening_ytd_gross_cents || 0,
      taxCents: emp.opening_ytd_tax_cents || 0,
      superCents: emp.opening_ytd_super_cents || 0,
    },
    savedFyYtd: {
      grossCents: savedGross,
      taxCents: savedTax,
      superCents: savedSuper,
      byPayItemId: savedByItem,
    },
    leaveBalanceBeforeByTypeId: balanceBeforeMap,
    periodDays,
    scaleRows: settings.payg_method === 'tax_scale' ? scaleRows : null,
    extraWithholdingCents: emp.extra_withholding_cents || 0,
    paygOverrideDollars: options.payg_override_dollars,
    paygMethod: settings.payg_method,
    settings,
  });

  const defaultTpl = db
    .prepare(
      "SELECT name FROM templates WHERE business_id = ? AND kind = 'payslip' ORDER BY is_default DESC, id ASC LIMIT 1"
    )
    .get(contact.business_id) as { name: string } | undefined;

  const payslip: Payslip = {
    id: 0,
    business_id: contact.business_id,
    employee_id: contact.id,
    employee_name: contact.name,
    template_name: options.template_name || defaultTpl?.name || 'Standard payslip',
    period_start: periodStart,
    period_end: periodEnd,
    date_paid: datePaid,
    lines: calc.lines,
    gross_cents: calc.grossCents,
    ote_cents: calc.oteCents,
    tax_cents: calc.taxCents,
    tax_method: calc.taxMethod,
    scale_id: settings.payg_method === 'tax_scale' ? scale?.id ?? null : null,
    super_cents: calc.superCents,
    net_cents: calc.netCents,
    hours: calc.hours,
    base_rate_cents: calc.baseRateCents,
    ytd_gross_cents: calc.ytdGrossCents,
    ytd_tax_cents: calc.ytdTaxCents,
    ytd_super_cents: calc.ytdSuperCents,
    leave: calc.leave,
    unpaid_hours: calc.unpaidHoursRemoved,
  };

  return payslip;
}

export function previewPayslip(
  employeeId: number,
  options: PayslipPreviewOptions = {},
  db: Database.Database = getDb()
): { ok: true; payslip: Payslip; warnings: string[] } | { ok: false; errors: string[] } {
  const errors = listPayslipConfigErrors(employeeId, options, db, 'preview');
  const warnings = [
    ...listPayslipConfigWarnings(employeeId, options, db),
    ...prefillPayslipHoursForEmployee(
      employeeId,
      options.period_start || getTodayISO(),
      options.period_end || options.period_start || getTodayISO(),
      db
    ).warnings,
  ];
  if (errors.length) return { ok: false, errors };
  try {
    return {
      ok: true,
      payslip: buildPayslipCalculation(employeeId, options, db, 'preview'),
      warnings: [...new Set(warnings)],
    };
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : 'Could not calculate payslip'] };
  }
}

export function generatePayslip(
  employeeId: number,
  options: PayslipPreviewOptions = {},
  db: Database.Database = getDb()
): { ok: boolean; error?: string; errors?: string[]; payslip?: Payslip } {
  for (const hours of Object.values(options.hours_by_pay_item_id || {})) {
    if (isNegativeTypedValue(hours)) return { ok: false, error: 'Hours must be 0 or more' };
  }
  if (options.payg_override_dollars != null && isNegativeTypedValue(options.payg_override_dollars)) {
    return { ok: false, error: 'Tax must be 0 or more' };
  }
  const configErrors = listPayslipConfigErrors(employeeId, options, db, 'generate');
  if (configErrors.length) {
    return { ok: false, error: configErrors.join('\n'), errors: configErrors };
  }
  let slip: Payslip;
  try {
    slip = buildPayslipCalculation(employeeId, options, db, 'generate');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not calculate payslip';
    return { ok: false, error: msg, errors: msg.split('\n') };
  }
  if (slip.period_end < slip.period_start || !slip.date_paid) {
    return { ok: false, error: 'Check the period and payment dates' };
  }
  const firstHours = slip.lines[0]?.hours ?? 0;
  if (!(firstHours > 0) && !(slip.hours > 0)) {
    return { ok: false, error: 'Enter the ordinary hours' };
  }

  const overlap = findOverlappingPayslip(
    employeeId,
    slip.period_start,
    slip.period_end,
    db,
    0
  );
  if (overlap) {
    return {
      ok: false,
      error: `Payslip dates overlap an existing payslip (${formatDateAU(overlap.period_start)} – ${formatDateAU(overlap.period_end)}).`,
    };
  }

  const res = db
    .prepare(
      `INSERT INTO payslips
       (business_id, employee_id, template_name, period_start, period_end, date_paid,
        lines_json, gross_cents, ote_cents, tax_cents, tax_method, scale_id,
        super_cents, net_cents, hours, ytd_gross_cents, ytd_tax_cents, ytd_super_cents, leave_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      slip.business_id,
      slip.employee_id,
      slip.template_name,
      slip.period_start,
      slip.period_end,
      slip.date_paid,
      JSON.stringify(slip.lines),
      slip.gross_cents,
      slip.ote_cents,
      slip.tax_cents,
      slip.tax_method,
      slip.scale_id,
      slip.super_cents,
      slip.net_cents,
      slip.hours,
      slip.ytd_gross_cents,
      slip.ytd_tax_cents,
      slip.ytd_super_cents,
      JSON.stringify(slip.leave)
    );

  slip.id = Number(res.lastInsertRowid);
  writeDocSnapshot('payslips', 'id', slip.id, buildPayslipSnapshot(slip.id, db), db);
  addAudit(
    `Admin generated payslip for ${slip.employee_name} (${formatDateAU(slip.period_start)} - ${formatDateAU(slip.period_end)})`,
    slip.business_id,
    db
  );
  return { ok: true, payslip: slip };
}

export function calculatePayRun(
  businessId: number,
  db: Database.Database = getDb()
): {
  period: { period_start: string; period_end: string; date_paid: string; closed: boolean };
  rows: Array<{
    employee_id: number;
    employee_name: string;
    employee_no: string;
    hours_label: string;
    gross_cents: number;
    tax_cents: number;
    tax_method: TaxMethod;
    super_cents: number;
    net_cents: number;
    payslip: Payslip;
  }>;
  totals: {
    gross_cents: number;
    tax_cents: number;
    super_cents: number;
    net_cents: number;
    any_fallback: boolean;
    fallback_count: number;
  };
} {
  let period: { period_start: string; period_end: string; date_paid: string; closed: boolean };
  try {
    period = getDefaultPayPeriod(businessId, db);
  } catch {
    return {
      period: { period_start: '', period_end: '', date_paid: '', closed: false },
      rows: [],
      totals: {
        gross_cents: 0,
        tax_cents: 0,
        super_cents: 0,
        net_cents: 0,
        any_fallback: false,
        fallback_count: 0,
      },
    };
  }
  const employees = db
    .prepare(
      `SELECT c.id, c.name
       FROM contacts c
       WHERE c.business_id = ? AND c.type = 'Employee' AND c.archived = 0
       ORDER BY c.id ASC`
    )
    .all(businessId) as Array<{ id: number; name: string }>;

  const rows = employees.flatMap((e) => {
    const contact = getContact(e.id, db)!;
    let slip: Payslip;
    try {
      slip = buildPayslipCalculation(
        e.id,
        {
          period_start: period.period_start,
          period_end: period.period_end,
          date_paid: period.date_paid,
        },
        db
      );
    } catch {
      return [];
    }
    const pt = listItemsByKey('pay_types', true, db).find(
      (p) => p.id === contact.employee?.pay_type_item_id
    );
    const basis = payTypeMeta((pt?.meta || {}) as Record<string, unknown>).basis || 'Hourly';
    return [
      {
        employee_id: e.id,
        employee_name: e.name,
        employee_no: contact.employee?.employee_no || '',
        hours_label: basis === 'Salary' ? 'Salary' : `${slip.hours} h`,
        gross_cents: slip.gross_cents,
        tax_cents: slip.tax_cents,
        tax_method: slip.tax_method,
        super_cents: slip.super_cents,
        net_cents: slip.net_cents,
        payslip: slip,
      },
    ];
  });

  const fallbackCount = rows.filter((r) => r.tax_method === 'fallback').length;
  return {
    period,
    rows,
    totals: {
      gross_cents: rows.reduce((s, r) => s + r.gross_cents, 0),
      tax_cents: rows.reduce((s, r) => s + r.tax_cents, 0),
      super_cents: rows.reduce((s, r) => s + r.super_cents, 0),
      net_cents: rows.reduce((s, r) => s + r.net_cents, 0),
      any_fallback: fallbackCount > 0,
      fallback_count: fallbackCount,
    },
  };
}

function mapPayslipRow(r: Record<string, unknown>): Payslip {
  return {
    id: Number(r.id),
    business_id: Number(r.business_id),
    employee_id: Number(r.employee_id),
    employee_name: String(r.employee_name || ''),
    employee_no: String(r.employee_no || ''),
    template_name: String(r.template_name),
    period_start: String(r.period_start),
    period_end: String(r.period_end),
    date_paid: String(r.date_paid),
    lines: JSON.parse(String(r.lines_json || '[]')) as PayslipLine[],
    gross_cents: Number(r.gross_cents),
    ote_cents: Number(r.ote_cents),
    tax_cents: Number(r.tax_cents),
    tax_method: String(r.tax_method) as TaxMethod,
    scale_id: r.scale_id != null ? Number(r.scale_id) : null,
    super_cents: Number(r.super_cents),
    net_cents: Number(r.net_cents),
    hours: Number(r.hours),
    ytd_gross_cents: Number(r.ytd_gross_cents),
    ytd_tax_cents: Number(r.ytd_tax_cents),
    ytd_super_cents: Number(r.ytd_super_cents),
    leave: JSON.parse(String(r.leave_json || '[]')) as PayslipLeaveRow[],
  };
}

export function listPayslipsPage(
  businessId: number,
  query: PageQuery & { dateFrom?: string; dateTo?: string; q?: string } = {},
  db: Database.Database = getDb()
): PageResult<Payslip> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const whereParams: unknown[] = [businessId];
  let where = `WHERE p.business_id = ?`;
  if (query.dateFrom) {
    where += ' AND p.date_paid >= ?';
    whereParams.push(String(query.dateFrom));
  }
  if (query.dateTo) {
    where += ' AND p.date_paid <= ?';
    whereParams.push(String(query.dateTo));
  }
  const slipQ = String(query.q || '').trim();
  if (slipQ) {
    const like = `%${slipQ.toLowerCase()}%`;
    where += ` AND (
      CAST(p.id AS TEXT) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?
      OR lower(COALESCE(p.template_name, '')) LIKE ?
    )`;
    whereParams.push(like, like, like);
  }
  if (cursor && cursor[0] != null && cursor[1] != null) {
    where += ` AND (p.date_paid < ? OR (p.date_paid = ? AND p.id < ?))`;
    whereParams.push(String(cursor[0]), String(cursor[0]), Number(cursor[1]));
  }

  const fromSql = `FROM payslips p
             JOIN contacts c ON c.id = p.employee_id
             LEFT JOIN employee_profiles ep ON ep.contact_id = p.employee_id
             ${where}`;
  const selectSql = `SELECT p.id, p.business_id, p.employee_id, p.template_name, p.period_start, p.period_end,
                    p.date_paid, p.lines_json, p.gross_cents, p.ote_cents, p.tax_cents, p.tax_method,
                    p.scale_id, p.super_cents, p.net_cents, p.hours, p.ytd_gross_cents, p.ytd_tax_cents,
                    p.ytd_super_cents, p.leave_json, c.name AS employee_name,
                    ep.employee_no AS employee_no
             ${fromSql}
             ORDER BY p.date_paid DESC, p.id DESC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Array<Record<string, unknown>>;
    return offsetPageResult(
      rows.map((r) => withPayslipMutationEligibility(mapPayslipRow(r), db)),
      total,
      paging.page,
      limit
    );
  }

  const rows = db
    .prepare(`${selectSql} LIMIT ?`)
    .all(...whereParams, limit + 1) as Array<Record<string, unknown>>;
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const mapped = page.map((r) => withPayslipMutationEligibility(mapPayslipRow(r), db));
  const last = mapped[mapped.length - 1];
  return {
    rows: mapped,
    nextCursor:
      hasMore && last ? encodeCursor([last.date_paid, last.id]) : null,
  };
}

export function payslipMutationEligibility(
  payslipId: number,
  db: Database.Database = getDb()
): { allowed: boolean; reason: string | null; payslip: Payslip | null } {
  const slip = getPayslip(payslipId, db);
  if (!slip) return { allowed: false, reason: 'Payslip not found', payslip: null };
  const latest = db
    .prepare(
      `SELECT id FROM payslips WHERE employee_id = ? ORDER BY date_paid DESC, id DESC LIMIT 1`
    )
    .get(slip.employee_id) as { id: number } | undefined;
  if (!latest || latest.id !== payslipId) {
    return {
      allowed: false,
      reason: 'Only the latest payslip for this employee can be edited or deleted',
      payslip: slip,
    };
  }
  const periodRow = db
    .prepare(
      `SELECT closed FROM pay_periods
       WHERE business_id = ? AND period_start = ? AND period_end = ?`
    )
    .get(slip.business_id, slip.period_start, slip.period_end) as { closed: number } | undefined;
  if (periodRow?.closed) {
    return { allowed: false, reason: 'This pay period is closed', payslip: slip };
  }
  return { allowed: true, reason: null, payslip: slip };
}

function withPayslipMutationEligibility(slip: Payslip, db: Database.Database): Payslip {
  const elig = payslipMutationEligibility(slip.id, db);
  return {
    ...slip,
    can_mutate: elig.allowed,
    mutate_blocked_reason: elig.reason || undefined,
  };
}

export function deletePayslip(
  payslipId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const elig = payslipMutationEligibility(payslipId, db);
  if (!elig.allowed || !elig.payslip) {
    return { ok: false, error: elig.reason || 'This payslip cannot be deleted' };
  }
  const slip = elig.payslip;
  db.transaction(() => {
    db.prepare('DELETE FROM payslips WHERE id = ?').run(payslipId);
    addAudit(
      `Admin deleted payslip #${payslipId} for ${slip.employee_name} (${formatDateAU(slip.period_start)} - ${formatDateAU(slip.period_end)}), net ${formatMoney(slip.net_cents)}`,
      slip.business_id,
      db
    );
  })();
  return { ok: true };
}

export function replacePayslip(
  payslipId: number,
  options: PayslipPreviewOptions = {},
  db: Database.Database = getDb()
): { ok: boolean; error?: string; errors?: string[]; payslip?: Payslip } {
  const elig = payslipMutationEligibility(payslipId, db);
  if (!elig.allowed || !elig.payslip) {
    return { ok: false, error: elig.reason || 'This payslip cannot be edited' };
  }
  const old = elig.payslip;
  const employeeId = old.employee_id;
  for (const hours of Object.values(options.hours_by_pay_item_id || {})) {
    if (isNegativeTypedValue(hours)) return { ok: false, error: 'Hours must be 0 or more' };
  }
  if (options.payg_override_dollars != null && isNegativeTypedValue(options.payg_override_dollars)) {
    return { ok: false, error: 'Tax must be 0 or more' };
  }
  const calcOptions: PayslipPreviewOptions = {
    ...options,
    exclude_payslip_id: payslipId,
  };
  const configErrors = listPayslipConfigErrors(employeeId, calcOptions, db);
  if (configErrors.length) {
    return { ok: false, error: configErrors.join('\n'), errors: configErrors };
  }
  let slip: Payslip;
  try {
    slip = buildPayslipCalculation(employeeId, calcOptions, db);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not calculate payslip';
    return { ok: false, error: msg, errors: msg.split('\n') };
  }
  if (slip.period_end < slip.period_start || !slip.date_paid) {
    return { ok: false, error: 'Check the period and payment dates' };
  }
  const firstHours = slip.lines[0]?.hours ?? 0;
  if (!(firstHours > 0) && !(slip.hours > 0)) {
    return { ok: false, error: 'Enter the ordinary hours' };
  }
  const overlap = findOverlappingPayslip(
    employeeId,
    slip.period_start,
    slip.period_end,
    db,
    payslipId
  );
  if (overlap) {
    return {
      ok: false,
      error: `Payslip dates overlap an existing payslip (${formatDateAU(overlap.period_start)} – ${formatDateAU(overlap.period_end)}).`,
    };
  }

  db.transaction(() => {
    db.prepare(
      `UPDATE payslips
       SET template_name = ?, period_start = ?, period_end = ?, date_paid = ?,
           lines_json = ?, gross_cents = ?, ote_cents = ?, tax_cents = ?, tax_method = ?, scale_id = ?,
           super_cents = ?, net_cents = ?, hours = ?, ytd_gross_cents = ?, ytd_tax_cents = ?, ytd_super_cents = ?,
           leave_json = ?
       WHERE id = ?`
    ).run(
      slip.template_name,
      slip.period_start,
      slip.period_end,
      slip.date_paid,
      JSON.stringify(slip.lines),
      slip.gross_cents,
      slip.ote_cents,
      slip.tax_cents,
      slip.tax_method,
      slip.scale_id,
      slip.super_cents,
      slip.net_cents,
      slip.hours,
      slip.ytd_gross_cents,
      slip.ytd_tax_cents,
      slip.ytd_super_cents,
      JSON.stringify(slip.leave),
      payslipId
    );
    slip.id = payslipId;
    writeDocSnapshot('payslips', 'id', payslipId, buildPayslipSnapshot(payslipId, db), db);
    addAudit(
      `Admin replaced payslip #${payslipId} for ${slip.employee_name}: gross ${formatMoney(old.gross_cents)} -> ${formatMoney(slip.gross_cents)}, net ${formatMoney(old.net_cents)} -> ${formatMoney(slip.net_cents)}`,
      slip.business_id,
      db
    );
  })();

  return { ok: true, payslip: getPayslip(payslipId, db)! };
}

export function getPayslip(id: number, db: Database.Database = getDb()): Payslip | null {
  const r = db
    .prepare(
      `SELECT p.*, c.name AS employee_name, ep.employee_no AS employee_no
       FROM payslips p
       JOIN contacts c ON c.id = p.employee_id
       LEFT JOIN employee_profiles ep ON ep.contact_id = p.employee_id
       WHERE p.id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: Number(r.id),
    business_id: Number(r.business_id),
    employee_id: Number(r.employee_id),
    employee_name: String(r.employee_name || ''),
    employee_no: String(r.employee_no || ''),
    template_name: String(r.template_name),
    period_start: String(r.period_start),
    period_end: String(r.period_end),
    date_paid: String(r.date_paid),
    lines: JSON.parse(String(r.lines_json || '[]')) as PayslipLine[],
    gross_cents: Number(r.gross_cents),
    ote_cents: Number(r.ote_cents),
    tax_cents: Number(r.tax_cents),
    tax_method: String(r.tax_method) as TaxMethod,
    scale_id: r.scale_id != null ? Number(r.scale_id) : null,
    super_cents: Number(r.super_cents),
    net_cents: Number(r.net_cents),
    hours: Number(r.hours),
    ytd_gross_cents: Number(r.ytd_gross_cents),
    ytd_tax_cents: Number(r.ytd_tax_cents),
    ytd_super_cents: Number(r.ytd_super_cents),
    leave: JSON.parse(String(r.leave_json || '[]')) as PayslipLeaveRow[],
  };
}

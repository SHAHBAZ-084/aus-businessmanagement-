import {
  DocumentLineInput,
  ListItem,
  PayslipLeaveRow,
  PayslipLine,
  PriceMode,
  SettingsMap,
  TaxMethod,
  TaxScaleRow,
} from './types';
import { leaveTypeMeta, payItemMeta, PaygMethodSetting } from './payrollSettings';
import { WEEKDAY_NAMES } from './constants';

export function roundHalfUp(value: number): number {
  if (value >= 0) return Math.floor(value + 0.5);
  return -Math.floor(-value + 0.5);
}

export function roundToDollarHalfUp(value: number): number {
  return roundHalfUp(value);
}

export function formatMoney(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  const sign = safe < 0 ? '-' : '';
  const absDollars = Math.abs(safe) / 100;
  return (
    sign +
    '$' +
    absDollars.toLocaleString('en-AU', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function formatDateAU(iso: string | null | undefined): string {
  if (!iso) return '–';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1].slice(2)}`;
}

/** Show a stored date or timestamp as DD/MM/YY, keeping any time after the date. */
export function formatDateTimeAU(value: string | null | undefined): string {
  if (!value) return '–';
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/.exec(value);
  if (!m) return value;
  const date = formatDateAU(m[1]);
  return m[2] ? `${date} ${m[2].slice(0, 5)}` : date;
}

function expandYear(yy: number, digits: number): number {
  if (digits === 4) return yy;
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/** Parse typed DD/MM/YY or DD/MM/YYYY. Empty text is allowed and returns ''. */
export function parseDisplayDate(
  text: string
): { ok: true; iso: string } | { ok: false; error: string } {
  const raw = String(text || '').trim();
  if (!raw) return { ok: true, iso: '' };
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(raw);
  if (!m) return { ok: false, error: 'Enter the date as DD/MM/YY' };
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = expandYear(Number(m[3]), m[3].length);
  if (!isRealCalendarDate(year, month, day)) {
    return { ok: false, error: 'That date is not valid' };
  }
  return {
    ok: true,
    iso: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/** Invoice and bill due dates. Empty means the date has not been set yet. */
export function formatDueDate(iso: string | null | undefined): string {
  if (!iso) return 'Not set';
  return formatDateAU(iso);
}

export function isDueDateAfter(docDate: string, dueDate: string | null | undefined): boolean {
  return Boolean(docDate && dueDate && dueDate > docDate);
}

/** Invoice due dates may fall on the invoice date. */
export function isDueDateOnOrAfter(docDate: string, dueDate: string | null | undefined): boolean {
  return Boolean(docDate && dueDate && dueDate >= docDate);
}

export function isOverdueDueDate(
  dueDate: string | null | undefined,
  today = getTodayISO()
): boolean {
  return Boolean(dueDate && dueDate < today);
}

export function getNowHHMM(): string {
  if (typeof process !== 'undefined' && process.env && process.env.CN_NOW) {
    return process.env.CN_NOW;
  }
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Jobs are overdue after the due time. No time means the end of the due day. */
export function isJobOverdue(
  dueDate: string | null | undefined,
  dueTime: string | null | undefined,
  today = getTodayISO(),
  now = getNowHHMM()
): boolean {
  if (!dueDate) return false;
  if (dueDate < today) return true;
  if (dueDate > today) return false;
  const time = String(dueTime || '').trim();
  if (!time) return false;
  return time < now;
}

export function formatJobDue(
  dueDate: string | null | undefined,
  dueTime: string | null | undefined
): string {
  const date = formatDateAU(dueDate);
  const time = String(dueTime || '').trim();
  if (!dueDate || !time) return date;
  return `${date} ${time}`;
}

export function normalizeJobDueTime(
  dueDate: string | null | undefined,
  dueTime: string | null | undefined
): { ok: true; dueTime: string } | { ok: false; error: string } {
  const time = String(dueTime || '').trim();
  if (!time) return { ok: true, dueTime: '' };
  if (!dueDate) return { ok: false, error: 'Choose a due date before a due time' };
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return { ok: false, error: 'Enter the due time as HH:MM' };
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return { ok: false, error: 'Enter a valid due time' };
  return { ok: true, dueTime: time };
}

export function getTodayISO(): string {
  if (typeof process !== 'undefined' && process.env && process.env.CN_TODAY) {
    return process.env.CN_TODAY;
  }
  const d = new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffDaysISO(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const t1 = Date.UTC(ay, am - 1, ad);
  const t2 = Date.UTC(by, bm - 1, bd);
  return Math.round((t1 - t2) / 86400000);
}

/**
 * Line tax calculation (R.4):
 * E = roundHalfUp(qty * unit_price_cents)
 * Tax inclusive: GST = round(E * r / (100 + r)), Net = E - GST, Total = E
 * Tax exclusive: Net = E, GST = round(E * r / 100), Total = E + GST
 * GST free / rate 0: Net = E, GST = 0, Total = E
 */
export function calcDocumentLine(
  quantity: number,
  unitPriceCents: number,
  ratePct: number,
  priceMode: PriceMode
): { net_cents: number; gst_cents: number; total_cents: number } {
  const E = roundHalfUp((quantity || 0) * (unitPriceCents || 0));
  const r = Number(ratePct) || 0;
  if (!r || r <= 0) {
    return { net_cents: E, gst_cents: 0, total_cents: E };
  }
  if (priceMode === 'inclusive') {
    const gst_cents = roundHalfUp((E * r) / (100 + r));
    return {
      net_cents: E - gst_cents,
      gst_cents,
      total_cents: E,
    };
  }
  const gst_cents = roundHalfUp((E * r) / 100);
  return {
    net_cents: E,
    gst_cents,
    total_cents: E + gst_cents,
  };
}

export function sumDocumentLines(lines: DocumentLineInput[]): {
  net_cents: number;
  gst_cents: number;
  total_cents: number;
} {
  return lines.reduce(
    (acc, l) => ({
      net_cents: acc.net_cents + (l.net_cents || 0),
      gst_cents: acc.gst_cents + (l.gst_cents || 0),
      total_cents: acc.total_cents + (l.total_cents || 0),
    }),
    { net_cents: 0, gst_cents: 0, total_cents: 0 }
  );
}

export function countWorkingDays(
  firstDay: string,
  lastDay: string,
  workingDaysList: string[],
  excludesHolidays: boolean,
  holidayDates: Set<string>
): number {
  if (!firstDay || !lastDay || lastDay < firstDay) return 0;
  let cur = firstDay;
  let count = 0;
  const maxGuard = 3660;
  let guard = 0;
  while (cur <= lastDay && guard++ < maxGuard) {
    const [y, m, d] = cur.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const dayName = WEEKDAY_NAMES[dow];
    const isWorkingDay = workingDaysList.includes(dayName);
    const isHoliday = excludesHolidays && holidayDates.has(cur);
    if (isWorkingDay && !isHoliday) {
      count++;
    }
    cur = addDaysISO(cur, 1);
  }
  return count;
}

export function splitLeaveHoursInPeriod(
  firstDay: string,
  lastDay: string,
  periodStart: string,
  periodEnd: string,
  hoursPerDay: number,
  workingDaysList: string[],
  excludesHolidays: boolean,
  holidayDates: Set<string>
): number {
  const start = firstDay > periodStart ? firstDay : periodStart;
  const end = lastDay < periodEnd ? lastDay : periodEnd;
  if (end < start) return 0;
  const days = countWorkingDays(start, end, workingDaysList, excludesHolidays, holidayDates);
  return Number((days * hoursPerDay).toFixed(4));
}

function calcPaygFromScaleRows(
  grossCents: number,
  periodDays: number,
  rows: TaxScaleRow[],
  extraWithholdingCents: number
): number {
  const safeDays = Math.max(1, periodDays);
  const weeklyGross = (grossCents / 100) * (7 / safeDays);
  for (const row of rows) {
    const limit = row.less_than;
    if (limit === null || weeklyGross < limit) {
      const taxWeekly = row.a * weeklyGross - row.b;
      const taxPeriod = Math.max(0, taxWeekly) * (safeDays / 7);
      return roundHalfUp(taxPeriod * 100) + extraWithholdingCents;
    }
  }
  const last = rows[rows.length - 1];
  const taxWeekly = last.a * weeklyGross - last.b;
  const taxPeriod = Math.max(0, taxWeekly) * (safeDays / 7);
  return roundHalfUp(taxPeriod * 100) + extraWithholdingCents;
}

export function calcPayg(params: {
  grossCents: number;
  periodDays: number;
  scaleRows: TaxScaleRow[] | null;
  extraWithholdingCents: number;
  fallbackPct: number;
  paygMethod: PaygMethodSetting;
  overrideDollars?: number | null;
}): { taxCents: number; method: TaxMethod } {
  if (
    params.overrideDollars !== undefined &&
    params.overrideDollars !== null &&
    !Number.isNaN(params.overrideDollars)
  ) {
    return {
      taxCents: roundHalfUp(params.overrideDollars * 100) + params.extraWithholdingCents,
      method: 'override',
    };
  }
  if (params.paygMethod === 'tax_scale' && params.scaleRows && params.scaleRows.length > 0) {
    return {
      taxCents: calcPaygFromScaleRows(
        params.grossCents,
        params.periodDays,
        params.scaleRows,
        params.extraWithholdingCents
      ),
      method: 'table',
    };
  }
  return {
    taxCents:
      roundHalfUp((params.grossCents * params.fallbackPct) / 100) + params.extraWithholdingCents,
    method: 'fallback',
  };
}

/** Worked example for Admin when enabling tax scales (fortnightly pay). */
export const PAYG_TAX_SCALE_WORKED_EXAMPLE = [
  'Example (fortnightly pay, 14 days): gross $2,665.00 on the payslip.',
  'Step 1 — weekly equivalent: $2,665 × 7 ÷ 14 = $1,332.50.',
  'Step 2 — find the scale row where weekly earnings are less than the row limit; tax for the week = a × weekly − b (values from the row).',
  'Step 3 — fortnightly PAYG = weekly tax × 14 ÷ 7, rounded to cents.',
  'If an employee has extra withholding on their card, that amount is added after the scale tax.',
].join('\n');

export function getFinancialYearStartForDate(dateISO: string, fyStartMMDD: string): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const [fyM, fyD] = fyStartMMDD.split('-').map(Number);
  const fyMonth = fyM;
  const fyDay = fyD;
  const startYear = m > fyMonth || (m === fyMonth && d >= fyDay) ? y : y - 1;
  return `${startYear}-${String(fyMonth).padStart(2, '0')}-${String(fyDay).padStart(2, '0')}`;
}

export function calcLeaveAccrualPerHour(
  leaveMeta: Record<string, unknown>,
  settings: Pick<SettingsMap, 'hours_per_day' | 'standard_hours_per_week' | 'weeks_per_year'>
): number {
  const amount = Number(leaveMeta.accrual_amount || 0);
  const unit = String(leaveMeta.accrual_unit || 'none');
  if (!amount || unit === 'none') return 0;
  if (unit === 'weeks per year') {
    return amount / settings.weeks_per_year;
  }
  if (unit === 'days per year') {
    return (
      (amount * settings.hours_per_day) /
      (settings.standard_hours_per_week * settings.weeks_per_year)
    );
  }
  if (unit === 'weeks per 10 years') {
    return amount / (10 * settings.weeks_per_year);
  }
  return 0;
}

export function getLatestPayPeriod(
  todayISO: string,
  anchorISO: string,
  cycleDays: number
): { periodStart: string; periodEnd: string; datePaid: string } {
  const safeCycle = Math.max(1, cycleDays);
  const diff = diffDaysISO(todayISO, anchorISO);
  // Latest period ending on or before todayISO
  const periodsElapsed = Math.floor((diff + 1) / safeCycle) - 1;
  const startOffset = periodsElapsed * safeCycle;
  const periodStart = addDaysISO(anchorISO, startOffset);
  const periodEnd = addDaysISO(periodStart, safeCycle - 1);
  return { periodStart, periodEnd, datePaid: periodEnd };
}

export function getNextPayRunDate(
  todayISO: string,
  anchorISO: string,
  cycleDays: number,
  offsetDays: number
): { periodStart: string; periodEnd: string; datePaid: string } {
  const safeCycle = Math.max(1, cycleDays);
  const latest = getLatestPayPeriod(todayISO, anchorISO, safeCycle);
  let start = latest.periodStart;
  let end = latest.periodEnd;
  let paid = addDaysISO(end, offsetDays);
  let guard = 0;
  while (paid < todayISO && guard++ < 100) {
    start = addDaysISO(start, safeCycle);
    end = addDaysISO(end, safeCycle);
    paid = addDaysISO(end, offsetDays);
  }
  return { periodStart: start, periodEnd: end, datePaid: paid };
}

export function calcPayslipEngine(params: {
  payTypeBasis: 'Hourly' | 'Salary' | 'Daily' | 'Casual';
  payTypeLoadingPct: number;
  employeePayTypeId: number | null;
  rateCents: number;
  defaultOrdinaryHours: number;
  hoursByPayItemId: Record<number, number>;
  payItems: ListItem[];
  leaveTypes: ListItem[];
  unpaidLeaveHours: number;
  paidLeaveHoursForAccrual: number;
  takenLeaveHoursByTypeId: Record<number, number>;
  openingYtd: {
    inSameFy: boolean;
    grossCents: number;
    taxCents: number;
    superCents: number;
  };
  savedFyYtd: {
    grossCents: number;
    taxCents: number;
    superCents: number;
    byPayItemId: Record<number, number>;
  };
  leaveBalanceBeforeByTypeId: Record<number, number>;
  periodDays: number;
  scaleRows: TaxScaleRow[] | null;
  extraWithholdingCents: number;
  paygOverrideDollars?: number | null;
  paygMethod: PaygMethodSetting;
  /** When set, use these amounts instead of hours × rate (hourly multi-rate periods). */
  lineAmountCentsOverride?: Record<number, number>;
  /** Salary only: multiply calculated ordinary line amount (start/end/rate changes). */
  salaryAmountProration?: number;
  settings: Pick<
    SettingsMap,
    | 'hours_per_day'
    | 'standard_hours_per_week'
    | 'weeks_per_year'
    | 'super_pct'
    | 'payg_fallback_pct'
  >;
}): {
  baseRateCents: number;
  lines: PayslipLine[];
  grossCents: number;
  oteCents: number;
  hours: number;
  superCents: number;
  taxCents: number;
  taxMethod: TaxMethod;
  netCents: number;
  ytdGrossCents: number;
  ytdTaxCents: number;
  ytdSuperCents: number;
  leave: PayslipLeaveRow[];
  unpaidHoursRemoved: number;
} {
  const loadingFactor = 1 + (params.payTypeLoadingPct || 0) / 100;
  const baseRateExact =
    params.payTypeBasis === 'Hourly' || params.payTypeBasis === 'Casual' || params.payTypeBasis === 'Daily'
      ? params.rateCents * loadingFactor
      : params.rateCents / (params.settings.standard_hours_per_week * params.settings.weeks_per_year);
  const baseRateCents = roundHalfUp(baseRateExact);

  const activeItems = params.payItems.filter((p) => p.active);
  const priorGross =
    (params.openingYtd.inSameFy ? params.openingYtd.grossCents : 0) +
    params.savedFyYtd.grossCents;
  const priorTax =
    (params.openingYtd.inSameFy ? params.openingYtd.taxCents : 0) + params.savedFyYtd.taxCents;
  const priorSuper =
    (params.openingYtd.inSameFy ? params.openingYtd.superCents : 0) +
    params.savedFyYtd.superCents;

  const lines: PayslipLine[] = [];
  let unpaidHoursRemoved = 0;
  const firstAccrualItemId = activeItems.find((item) => {
    const m = payItemMeta(JSON.parse(item.meta_json || '{}'));
    return m.leave_accrual === true;
  })?.id;

  activeItems.forEach((item, idx) => {
    const meta = payItemMeta(JSON.parse(item.meta_json || '{}'));
    const multiplier = Number(meta.multiplier ?? 0);
    const ote = Boolean(meta.ote);
    const showZero = Boolean(meta.show_when_zero) || idx === 0;
    let h = Number(params.hoursByPayItemId[item.id] ?? 0);
    if (
      firstAccrualItemId != null &&
      item.id === firstAccrualItemId &&
      params.unpaidLeaveHours > 0
    ) {
      const alreadyReduced = Math.max(0, params.defaultOrdinaryHours - h);
      const remove = Math.max(
        0,
        Math.min(params.unpaidLeaveHours - alreadyReduced, h)
      );
      unpaidHoursRemoved = remove;
      h = Math.max(0, h - remove);
    }
    if (h > 0 || showZero) {
      const lineRateExact = baseRateExact * multiplier;
      const lineRateCents = roundHalfUp(lineRateExact);
      let amountCents =
        params.lineAmountCentsOverride?.[item.id] != null
          ? params.lineAmountCentsOverride[item.id]
          : roundHalfUp(h * lineRateExact);
      if (
        params.payTypeBasis === 'Salary' &&
        params.salaryAmountProration != null &&
        idx === 0 &&
        params.lineAmountCentsOverride?.[item.id] == null
      ) {
        amountCents = roundHalfUp(amountCents * params.salaryAmountProration);
      }
      const savedLineYtd = params.savedFyYtd.byPayItemId[item.id] || 0;
      const ytdCents =
        idx === 0
          ? (params.openingYtd.inSameFy ? params.openingYtd.grossCents : 0) +
            savedLineYtd +
            amountCents
          : savedLineYtd + amountCents;
      lines.push({
        pay_item_id: item.id,
        name: item.name,
        hours: Number(h.toFixed(2)),
        rate_cents: lineRateCents,
        amount_cents: amountCents,
        ytd_cents: ytdCents,
        ote,
      });
    }
  });

  const grossCents = lines.reduce((s, l) => s + l.amount_cents, 0);
  const oteCents = lines.filter((l) => l.ote).reduce((s, l) => s + l.amount_cents, 0);
  const hours = Number(lines.reduce((s, l) => s + l.hours, 0).toFixed(2));
  const superPct = params.settings.super_pct ?? 0;
  const superCents = roundHalfUp((oteCents * superPct) / 100);

  const payg = calcPayg({
    grossCents,
    periodDays: params.periodDays,
    scaleRows: params.scaleRows,
    extraWithholdingCents: params.extraWithholdingCents,
    fallbackPct: params.settings.payg_fallback_pct,
    paygMethod: params.paygMethod,
    overrideDollars: params.paygOverrideDollars,
  });

  let hItems = 0;
  for (const item of activeItems) {
    const m = payItemMeta(JSON.parse(item.meta_json || '{}'));
    if (!m.leave_accrual) continue;
    const line = lines.find((l) => l.pay_item_id === item.id);
    if (line) hItems += line.hours;
  }
  hItems = Number(hItems.toFixed(4));
  const defaultOrd = params.defaultOrdinaryHours;
  const hPaid = Number(params.paidLeaveHoursForAccrual.toFixed(4));
  const accrualHours = Number(
    (hItems + Math.min(hPaid, Math.max(0, defaultOrd - hItems))).toFixed(4)
  );

  const netCents = grossCents - payg.taxCents;
  const leave: PayslipLeaveRow[] = [];

  const leaveSorted = [...params.leaveTypes]
    .filter((lt) => lt.active)
    .sort((a, b) => {
      const ma = JSON.parse(a.meta_json || '{}');
      const mb = JSON.parse(b.meta_json || '{}');
      return Number(ma.payslip_order ?? a.sort) - Number(mb.payslip_order ?? b.sort);
    });

  for (const lt of leaveSorted) {
    const meta = leaveTypeMeta(JSON.parse(lt.meta_json || '{}'));
    if (!meta.has_balance) continue;
    const earns =
      params.employeePayTypeId != null &&
      meta.accrual_pay_type_ids.includes(params.employeePayTypeId);
    const perHour = earns ? calcLeaveAccrualPerHour(meta as Record<string, unknown>, params.settings) : 0;
    const accrued = earns ? Number((accrualHours * perHour).toFixed(4)) : 0;
    const taken = Number((params.takenLeaveHoursByTypeId[lt.id] || 0).toFixed(4));
    const before = params.leaveBalanceBeforeByTypeId[lt.id] || 0;
    const remaining = Number((before + accrued - taken).toFixed(4));
    leave.push({
      leave_type_item_id: lt.id,
      name: lt.name,
      accrued,
      taken,
      remaining,
      show_on_payslip: Boolean(meta.show_on_payslip),
    });
  }

  return {
    baseRateCents,
    lines,
    grossCents,
    oteCents,
    hours,
    superCents,
    taxCents: payg.taxCents,
    taxMethod: payg.method,
    netCents,
    ytdGrossCents: priorGross + grossCents,
    ytdTaxCents: priorTax + payg.taxCents,
    ytdSuperCents: priorSuper + superCents,
    leave,
    unpaidHoursRemoved,
  };
}

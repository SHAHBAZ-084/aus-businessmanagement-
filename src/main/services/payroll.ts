import Database from 'better-sqlite3';
import { getDb } from '../db';
import { Payslip, PayslipLine, PayslipLeaveRow, TaxMethod } from '../../shared/types';
import {
  addDaysISO,
  calcPayslipEngine,
  diffDaysISO,
  formatDateAU,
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
import { getAllSettings } from './settings';
import { isNegativeTypedValue } from '../../shared/nonNegative';

export interface PayslipPreviewOptions {
  period_start?: string;
  period_end?: string;
  date_paid?: string;
  template_name?: string;
  hours_by_pay_item_id?: Record<number, number>;
  payg_override_dollars?: number | null;
}

export function getDefaultPayPeriod(
  businessId: number,
  db: Database.Database = getDb()
): { period_start: string; period_end: string; date_paid: string; closed: boolean } {
  const settings = getAllSettings(db);
  const today = getTodayISO();
  const period = getLatestPayPeriod(
    today,
    settings.pay_cycle_anchor || '2026-11-24',
    Number(settings.pay_cycle_days || 14)
  );
  const datePaid = addDaysISO(period.periodEnd, Number(settings.date_paid_offset_days ?? 4));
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

function buildPayslipCalculation(
  employeeId: number,
  options: PayslipPreviewOptions,
  db: Database.Database
) {
  const contact = getContact(employeeId, db);
  if (!contact || !contact.employee) {
    throw new Error('Employee not found');
  }
  const emp = contact.employee;
  const settings = getAllSettings(db);
  const defPeriod = getDefaultPayPeriod(contact.business_id, db);
  const periodStart = options.period_start || defPeriod.period_start;
  const periodEnd = options.period_end || defPeriod.period_end;
  const datePaid = options.date_paid || defPeriod.date_paid;
  const periodDays = Math.max(1, diffDaysISO(periodEnd, periodStart) + 1);

  const payItems = listItemsByKey('pay_items', true, db);
  const activePayItems = payItems.filter((p) => p.active);
  const leaveTypes = listItemsByKey('leave_types', true, db);
  const holidayDates = new Set(listPublicHolidays(db).map((h) => h.date));

  const basis = emp.pay_type_basis || 'Hourly';
  const defaultOrdHours =
    basis === 'Salary'
      ? Number(((Number(settings.standard_hours_per_week || 38) * periodDays) / 7).toFixed(2))
      : Number(emp.default_hours || 0);

  const hoursMap: Record<number, number> = { ...(options.hours_by_pay_item_id || {}) };
  if (activePayItems.length > 0 && hoursMap[activePayItems[0].id] === undefined) {
    hoursMap[activePayItems[0].id] = defaultOrdHours;
  }

  // Compute leave hours inside [periodStart, periodEnd]
  const leaveEntries = db
    .prepare('SELECT * FROM leave_entries WHERE contact_id = ? AND first_day <= ? AND last_day >= ?')
    .all(employeeId, periodEnd, periodStart) as Array<{
    leave_type_item_id: number;
    first_day: string;
    last_day: string;
  }>;

  const leaveMetaMap = new Map(leaveTypes.map((lt) => [lt.id, lt.meta || {}]));
  let unpaidHours = 0;
  const takenByType: Record<number, number> = {};

  for (const le of leaveEntries) {
    const hrs = splitLeaveHoursInPeriod(
      le.first_day,
      le.last_day,
      periodStart,
      periodEnd,
      Number(settings.hours_per_day || 7.6),
      settings.working_days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      Boolean(settings.leave_excludes_holidays),
      holidayDates
    );
    const meta = leaveMetaMap.get(le.leave_type_item_id) || {};
    if (meta.paid === false) {
      unpaidHours += hrs;
    } else if (meta.has_balance) {
      takenByType[le.leave_type_item_id] = (takenByType[le.leave_type_item_id] || 0) + hrs;
    }
  }

  // Financial year YTD
  const fyStart = getFinancialYearStartForDate(
    datePaid,
    settings.financial_year_start || '07-01'
  );
  const fyEndYear = Number(fyStart.slice(0, 4)) + 1;
  const fyEnd = addDaysISO(`${fyEndYear}-${fyStart.slice(5)}`, -1);

  const openInSameFy = Boolean(
    emp.opening_date && emp.opening_date >= fyStart && emp.opening_date <= fyEnd
  );

  const savedFySlips = db
    .prepare(
      `SELECT lines_json, gross_cents, tax_cents, super_cents
       FROM payslips
       WHERE employee_id = ? AND date_paid >= ? AND date_paid <= ?`
    )
    .all(employeeId, fyStart, fyEnd) as Array<{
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
  const balancesBefore = computeEmployeeLeaveBalances(employeeId, db);
  const balanceBeforeMap: Record<number, number> = {};
  for (const b of balancesBefore) {
    balanceBeforeMap[b.leave_type_item_id] = b.balance_hours;
  }

  const calc = calcPayslipEngine({
    payTypeBasis: basis,
    payTypeLoadingPct: emp.pay_type_loading || 0,
    payTypeLeaveEntitled: emp.pay_type_leave_entitled !== false,
    rateCents: emp.rate_cents,
    defaultHours: defaultOrdHours,
    hoursByPayItemId: hoursMap,
    payItems,
    leaveTypes,
    unpaidLeaveHours: unpaidHours,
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
    scaleRows: null,
    extraWithholdingCents: 0,
    paygOverrideDollars: options.payg_override_dollars,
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
    scale_id: null,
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
): Payslip {
  return buildPayslipCalculation(employeeId, options, db);
}

export function generatePayslip(
  employeeId: number,
  options: PayslipPreviewOptions = {},
  db: Database.Database = getDb()
): { ok: boolean; error?: string; payslip?: Payslip } {
  for (const hours of Object.values(options.hours_by_pay_item_id || {})) {
    if (isNegativeTypedValue(hours)) return { ok: false, error: 'Hours must be 0 or more' };
  }
  if (options.payg_override_dollars != null && isNegativeTypedValue(options.payg_override_dollars)) {
    return { ok: false, error: 'Tax must be 0 or more' };
  }
  const slip = buildPayslipCalculation(employeeId, options, db);
  if (slip.period_end < slip.period_start || !slip.date_paid) {
    return { ok: false, error: 'Check the period and payment dates' };
  }
  const firstHours = slip.lines[0]?.hours ?? 0;
  if (!(firstHours > 0) && !(slip.hours > 0)) {
    return { ok: false, error: 'Enter the ordinary hours' };
  }
  const fallbackPct = Number(getAllSettings(db).payg_fallback_pct || 0);
  const override = options.payg_override_dollars;
  const hasTax =
    override !== undefined && override !== null && Number.isFinite(Number(override));
  if (!hasTax && !(fallbackPct > 0)) {
    return { ok: false, error: 'Enter the tax amount' };
  }

  // Check duplicate
  const dup = db
    .prepare(
      'SELECT id FROM payslips WHERE employee_id = ? AND period_start = ? AND period_end = ?'
    )
    .get(employeeId, slip.period_start, slip.period_end);
  if (dup) {
    return { ok: false, error: 'A payslip already exists for this employee and period.' };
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
  const period = getDefaultPayPeriod(businessId, db);
  const employees = db
    .prepare(
      `SELECT c.id, c.name
       FROM contacts c
       WHERE c.business_id = ? AND c.type = 'Employee' AND c.archived = 0
       ORDER BY c.id ASC`
    )
    .all(businessId) as Array<{ id: number; name: string }>;

  const rows = employees.map((e) => {
    const contact = getContact(e.id, db)!;
    const slip = buildPayslipCalculation(
      e.id,
      {
        period_start: period.period_start,
        period_end: period.period_end,
        date_paid: period.date_paid,
      },
      db
    );
    const basis = contact.employee?.pay_type_basis || 'Hourly';
    return {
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
    };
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
    return offsetPageResult(rows.map(mapPayslipRow), total, paging.page, limit);
  }

  const rows = db
    .prepare(`${selectSql} LIMIT ?`)
    .all(...whereParams, limit + 1) as Array<Record<string, unknown>>;
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const mapped = page.map(mapPayslipRow);
  const last = mapped[mapped.length - 1];
  return {
    rows: mapped,
    nextCursor:
      hasMore && last ? encodeCursor([last.date_paid, last.id]) : null,
  };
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

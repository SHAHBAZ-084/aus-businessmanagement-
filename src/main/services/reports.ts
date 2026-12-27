import Database from 'better-sqlite3';
import { getDb } from '../db';
import {
  addDaysISO,
  diffDaysISO,
  formatDateAU,
  formatDueDate,
  formatJobDue,
  formatMoney,
  getTodayISO,
  isOverdueDueDate,
} from '../../shared/calc';
import { JOB_STATUSES, inspectionStatusLabel, taskStatusLabel } from '../../shared/constants';
import { clampLimit, decodeCursor, encodeCursor } from '../../shared/paging';
import { getAllSettings } from './settings';
import { listContactsPage, getContactFolio } from './contacts';
import type { Contact } from '../../shared/types';
import { listBusinesses } from './businesses';
import { calculatePayRun } from './payroll';
import { getBackupStatus } from './backup';
import { getWorkloadCounts } from './history';
import { escapeCsvCell, escapeCsvEmployeeId } from '../../shared/csv';
import { listLeaveEntries } from './leave';
import { listInvoiceCashSlices, sumCashSlices } from './invoiceCash';

/** Page size for report row streams (never silently hide rows — use Load more). */
export const REPORT_PAGE_SIZE = 100;

export interface ReportResult {
  key: string;
  title: string;
  columns: string[];
  rows: Array<{ cells: Array<string | number>; raw?: Record<string, unknown> }>;
  nextCursor?: string | null;
  /** SQL aggregate totals (not derived from the loaded page). */
  totals?: Record<string, number | string>;
  totalRowCount?: number;
}

export type ReportFilters = {
  from?: string;
  to?: string;
  contactId?: number;
  period?: string;
  cursor?: string | null;
  limit?: number;
  /** When true, return every matching row (export path). Prefer streamExportReport. */
  exportAll?: boolean;
};

export function getDashboardData(
  businessId: number,
  db: Database.Database = getDb()
) {
  const settings = getAllSettings(db);
  const today = getTodayISO();

  const jobCounts = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN (0, 1, 2, 3) THEN 1 ELSE 0 END), 0) AS active_jobs,
         COALESCE(SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END), 0) AS st0,
         COALESCE(SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END), 0) AS st1,
         COALESCE(SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END), 0) AS st2,
         COALESCE(SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END), 0) AS st3,
         COALESCE(SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END), 0) AS to_approve,
         COALESCE(SUM(CASE WHEN status = 2 AND assigned_contact_id IS NULL THEN 1 ELSE 0 END), 0) AS to_assign,
         COALESCE(SUM(CASE WHEN status = 4 THEN 1 ELSE 0 END), 0) AS to_invoice,
         COALESCE(SUM(CASE WHEN status = 5 THEN 1 ELSE 0 END), 0) AS st5,
         COALESCE(SUM(CASE WHEN status = 6 THEN 1 ELSE 0 END), 0) AS st6,
         COALESCE(SUM(CASE WHEN status = 7 THEN 1 ELSE 0 END), 0) AS st7
       FROM jobs WHERE business_id = ?`
    )
    .get(businessId) as Record<string, number>;

  const invAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN amount_paid_cents < total_cents AND is_draft = 0 THEN total_cents - amount_paid_cents ELSE 0 END), 0) AS invoices_due_cents,
         COALESCE(SUM(CASE WHEN amount_paid_cents < total_cents AND is_draft = 0 THEN 1 ELSE 0 END), 0) AS unpaid_issued,
         COALESCE(SUM(CASE WHEN amount_paid_cents < total_cents AND is_draft = 0 AND due_date <> '' AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_count
       FROM invoices WHERE business_id = ?`
    )
    .get(today, businessId) as {
    invoices_due_cents: number;
    unpaid_issued: number;
    overdue_count: number;
  };

  const billAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN paid_date IS NULL THEN total_cents ELSE 0 END), 0) AS bills_due_cents,
         COALESCE(SUM(CASE WHEN paid_date IS NULL AND due_date <> '' AND due_date < ? THEN 1 ELSE 0 END), 0) AS bills_overdue
       FROM bills WHERE business_id = ? AND voided_at IS NULL`
    )
    .get(today, businessId) as { bills_due_cents: number; bills_overdue: number };

  const taskAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status < 3 AND due_date IS NOT NULL AND due_date < ?
           AND (job_no IS NULL OR NOT EXISTS (SELECT 1 FROM jobs hj WHERE hj.job_no = tasks.job_no AND hj.status IN (6, 7)))
           THEN 1 ELSE 0 END), 0) AS overdue,
         COALESCE(SUM(CASE WHEN status < 3 AND due_date = ?
           AND (job_no IS NULL OR NOT EXISTS (SELECT 1 FROM jobs hj WHERE hj.job_no = tasks.job_no AND hj.status IN (6, 7)))
           THEN 1 ELSE 0 END), 0) AS due_today,
         COALESCE(SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END), 0) AS in_progress,
         COALESCE(SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END), 0) AS completed
       FROM tasks WHERE business_id = ?`
    )
    .get(today, today, businessId) as {
    overdue: number;
    due_today: number;
    in_progress: number;
    completed: number;
  };

  const weekEnd = addDaysISO(today, 7);
  const inspectionAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
         COALESCE(SUM(CASE WHEN due_date = ? THEN 1 ELSE 0 END), 0) AS due_today,
         COALESCE(SUM(CASE WHEN due_date > ? AND due_date <= ? THEN 1 ELSE 0 END), 0) AS due_week
       FROM tasks
       WHERE business_id = ? AND kind = 'inspection' AND status < 3`
    )
    .get(today, today, today, weekEnd, businessId) as {
    overdue: number;
    due_today: number;
    due_week: number;
  };

  const payRun = calculatePayRun(businessId, db);
  const onLeaveToday = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM leave_entries le
       JOIN contacts c ON c.id = le.contact_id
       WHERE c.business_id = ? AND le.first_day <= ? AND le.last_day >= ?`
      )
      .get(businessId, today, today) as { c: number }
  ).c;

  // Arrears sparkline: one narrow SELECT, then O(days) over that set (not N full scans)
  const arrDays = Math.max(7, Number(settings.arrears_chart_days || 30));
  const windowStart = addDaysISO(today, -(arrDays - 1));
  const arrearsRows = db
    .prepare(
      `SELECT issue_date, due_date, paid_date
       FROM invoices
       WHERE business_id = ? AND is_draft = 0
         AND issue_date <= ?
         AND (paid_date IS NULL OR paid_date > ?)`
    )
    .all(businessId, today, windowStart) as Array<{
    issue_date: string;
    due_date: string;
    paid_date: string | null;
  }>;
  const arrearsPoints: number[] = [];
  for (let d = arrDays - 1; d >= 0; d--) {
    const dayISO = addDaysISO(today, -d);
    let issued = 0;
    let overdue = 0;
    for (const r of arrearsRows) {
      if (r.issue_date > dayISO) continue;
      if (r.paid_date && r.paid_date <= dayISO) continue;
      issued++;
      if (r.due_date && r.due_date < dayISO) overdue++;
    }
    arrearsPoints.push(issued > 0 ? Math.round((overdue / issued) * 100) : 0);
  }

  const alertWindow = Number(settings.doc_expiry_alert_days || 90);
  const docBuckets = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN julianday(d.expires) - julianday(?) <= ? THEN 1 ELSE 0 END), 0) AS total,
         COALESCE(SUM(CASE WHEN julianday(d.expires) - julianday(?) <= 30 THEN 1 ELSE 0 END), 0) AS b0,
         COALESCE(SUM(CASE WHEN julianday(d.expires) - julianday(?) > 30 AND julianday(d.expires) - julianday(?) <= 60 THEN 1 ELSE 0 END), 0) AS b1,
         COALESCE(SUM(CASE WHEN julianday(d.expires) - julianday(?) > 60 AND julianday(d.expires) - julianday(?) <= 90 THEN 1 ELSE 0 END), 0) AS b2
       FROM contact_documents d
       JOIN contacts c ON c.id = d.contact_id
       WHERE c.business_id = ? AND c.type = 'Employee' AND c.archived = 0 AND d.expires != ''`
    )
    .get(
      today,
      alertWindow,
      today,
      today,
      today,
      today,
      today,
      businessId
    ) as { total: number; b0: number; b1: number; b2: number };

  const revMonths = Math.max(1, Number(settings.revenue_chart_months || 6));
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [curY, curM] = today.split('-').map(Number);
  const start = new Date(Date.UTC(curY, curM - revMonths, 1));
  const startYm = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
  const cashSlices = listInvoiceCashSlices(businessId, db, startYm + '-01');
  const byYm = new Map<string, number>();
  for (const slice of cashSlices) {
    const ym = slice.date.slice(0, 7);
    byYm.set(ym, (byYm.get(ym) || 0) + slice.net_cents);
  }
  const revenueBars: Array<{ label: string; amount_cents: number }> = [];
  for (let i = revMonths - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(curY, curM - 1 - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    revenueBars.push({
      label: monthNames[d.getUTCMonth()],
      amount_cents: byYm.get(ym) || 0,
    });
  }

  const unpaidIssued = Number(invAgg.unpaid_issued) || 0;
  const overdueCount = Number(invAgg.overdue_count) || 0;
  const workload = getWorkloadCounts(businessId, db, today);

  return {
    tiles: {
      active_jobs: Number(jobCounts.active_jobs) || 0,
      invoices_due_cents: Number(invAgg.invoices_due_cents) || 0,
      bills_due_cents: Number(billAgg.bills_due_cents) || 0,
      bills_overdue: Number(billAgg.bills_overdue) || 0,
      payroll_due_cents: payRun.totals.net_cents,
      on_leave_today: onLeaveToday,
    },
    jobs_to_move: {
      to_approve: Number(jobCounts.to_approve) || 0,
      to_assign: Number(jobCounts.to_assign) || 0,
      to_invoice: Number(jobCounts.to_invoice) || 0,
    },
    arrears: {
      pct: unpaidIssued > 0 ? Math.round((overdueCount / unpaidIssued) * 100) : 0,
      overdue_count: overdueCount,
      points: arrearsPoints,
    },
    expiring_docs: {
      count: Number(docBuckets.total) || 0,
      buckets: [Number(docBuckets.b0) || 0, Number(docBuckets.b1) || 0, Number(docBuckets.b2) || 0],
    },
    backup: getBackupStatus(db),
    active_jobs_breakdown: [
      Number(jobCounts.st0) || 0,
      Number(jobCounts.st1) || 0,
      Number(jobCounts.st2) || 0,
      Number(jobCounts.st3) || 0,
    ],
    jobs_finished: Number(jobCounts.to_invoice) || 0,
    jobs_closed: Number(jobCounts.st5) || 0,
    jobs_on_hold: Number(jobCounts.st6) || 0,
    jobs_cancelled: Number(jobCounts.st7) || 0,
    jobs_unassigned: workload.unassigned,
    jobs_overdue: workload.overdue,
    revenue_bars: revenueBars,
    tasks_breakdown: {
      overdue: Number(taskAgg.overdue) || 0,
      due_today: Number(taskAgg.due_today) || 0,
      in_progress: Number(taskAgg.in_progress) || 0,
      completed: Number(taskAgg.completed) || 0,
    },
    inspections_breakdown: {
      overdue: Number(inspectionAgg.overdue) || 0,
      due_today: Number(inspectionAgg.due_today) || 0,
      due_week: Number(inspectionAgg.due_week) || 0,
    },
  };
}

function periodToRange(period?: string): { from?: string; to?: string } {
  if (!period) return {};
  const today = getTodayISO();
  const [y, m] = today.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (period === 'This Month') {
    return { from: `${y}-${pad(m)}-01`, to: today };
  }
  if (period === 'Last Month') {
    const lm = m === 1 ? 12 : m - 1;
    const ly = m === 1 ? y - 1 : y;
    const lastDay = new Date(ly, lm, 0).getDate();
    return { from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(lastDay)}` };
  }
  if (period === 'This Year') {
    return { from: `${y}-01-01`, to: today };
  }
  return {};
}

function listAllEmployees(businessId: number, db: Database.Database): Contact[] {
  const emps: Contact[] = [];
  let cursor: string | null | undefined;
  do {
    const page = listContactsPage(
      businessId,
      { type: 'Employee', includeArchived: false, limit: 200, cursor },
      db
    );
    emps.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor);
  return emps;
}

/** Matches inRange(): null/empty dates pass; otherwise inclusive from/to bounds. */
function sqlInRangeClause(
  col: string,
  from?: string,
  to?: string
): { clause: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (from) {
    parts.push(`(${col} IS NULL OR ${col} = '' OR ${col} >= ?)`);
    params.push(from);
  }
  if (to) {
    parts.push(`(${col} IS NULL OR ${col} = '' OR ${col} <= ?)`);
    params.push(to);
  }
  return { clause: parts.length ? ` AND ${parts.join(' AND ')}` : '', params };
}

function reportPageLimit(filters: ReportFilters): number {
  if (filters.exportAll) return 1_000_000;
  return clampLimit(filters.limit ?? REPORT_PAGE_SIZE);
}

export function runReport(
  reportKey: string,
  businessId: number,
  filters: ReportFilters = {},
  db: Database.Database = getDb()
): ReportResult {
  const today = getTodayISO();
  const range = periodToRange(filters.period);
  const from = filters.from || range.from;
  const to = filters.to || range.to;
  const limit = reportPageLimit(filters);
  const cursor = decodeCursor(filters.cursor);

  if (reportKey === 'jobs_by_property' || reportKey === 'jobs_by_assignee') {
    const orderSql =
      reportKey === 'jobs_by_property'
        ? `ORDER BY IFNULL(p.address,''), j.job_no`
        : `ORDER BY IFNULL(a.name,'Unassigned'), j.job_no`;
    let where = 'WHERE j.business_id = ?';
    const params: unknown[] = [businessId];
    if (cursor && cursor[0] != null) {
      where += ' AND j.job_no > ?';
      params.push(Number(cursor[0]));
    }
    const totalRowCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM jobs j WHERE j.business_id = ?`).get(businessId) as {
        n: number;
      }
    ).n;
    const jobs = db
      .prepare(
        `SELECT j.job_no, j.summary, j.due_date, j.due_time, j.status, j.quote_total_cents,
                p.address AS property_address, a.name AS assigned_name
         FROM jobs j
         LEFT JOIN properties p ON p.id = j.property_id
         LEFT JOIN contacts a ON a.id = j.assigned_contact_id
         ${where}
         ${orderSql}
         LIMIT ?`
      )
      .all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = jobs.length > limit;
    const page = hasMore ? jobs.slice(0, limit) : jobs;
    const nextCursor =
      hasMore && page.length ? encodeCursor([Number(page[page.length - 1].job_no)]) : null;

    if (reportKey === 'jobs_by_property') {
      return {
        key: reportKey,
        title: 'Jobs - Sorted by Property',
        columns: ['Job #', 'Property', 'Summary', 'Assigned', 'Due', 'Status'],
        rows: page.map((j) => ({
          cells: [
            Number(j.job_no),
            String(j.property_address || '–').split(',')[0],
            String(j.summary || '–'),
            String(j.assigned_name || 'Unassigned'),
            formatJobDue(j.due_date as string | null, j.due_time as string | null),
            JOB_STATUSES[Number(j.status)],
          ],
        })),
        nextCursor,
        totalRowCount,
      };
    }

    return {
      key: reportKey,
      title: 'Jobs - Sorted by Contractor or Staff',
      columns: ['Assigned', 'Job #', 'Summary', 'Due', 'Status', '>Quote'],
      rows: page.map((j) => ({
        cells: [
          String(j.assigned_name || 'Unassigned'),
          Number(j.job_no),
          String(j.summary || '–'),
          formatJobDue(j.due_date as string | null, j.due_time as string | null),
          JOB_STATUSES[Number(j.status)],
          formatMoney(Number(j.quote_total_cents || 0)),
        ],
      })),
      nextCursor,
      totalRowCount,
    };
  }

  if (reportKey === 'tasks') {
    let where = 'WHERE t.business_id = ?';
    const params: unknown[] = [businessId];
    if (cursor && cursor[0] != null) {
      where += ' AND t.task_no > ?';
      params.push(Number(cursor[0]));
    }
    const totalRowCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM tasks t WHERE t.business_id = ?`).get(businessId) as {
        n: number;
      }
    ).n;
    const rows = db
      .prepare(
        `SELECT t.task_no, t.summary, t.assignee, t.due_date, t.priority, t.status, t.kind
         FROM tasks t
         ${where}
         ORDER BY t.task_no ASC
         LIMIT ?`
      )
      .all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      key: reportKey,
      title: 'Tasks',
      columns: ['Task #', 'Summary', 'Assigned', 'Due', 'Priority', 'Status'],
      rows: page.map((t) => ({
        cells: [
          Number(t.task_no),
          String(t.summary),
          String(t.assignee || 'Admin'),
          formatDateAU(t.due_date as string | null),
          String(t.priority),
          t.kind === 'inspection'
            ? inspectionStatusLabel(Number(t.status))
            : taskStatusLabel(Number(t.status)),
        ],
      })),
      nextCursor:
        hasMore && page.length ? encodeCursor([Number(page[page.length - 1].task_no)]) : null,
      totalRowCount,
    };
  }

  if (reportKey === 'leave') {
    const leaves = listLeaveEntries(businessId, db);
    return {
      key: reportKey,
      title: 'Leave',
      columns: ['Employee Id', 'Staff', 'Type', 'Dates', 'Days', 'Pay'],
      rows: leaves.map((l) => ({
        cells: [
          l.employee_no || '',
          l.employee_name || '',
          l.leave_type_name || '',
          `${formatDateAU(l.first_day)} - ${formatDateAU(l.last_day)}`,
          l.working_days,
          l.paid ? 'Paid' : 'Unpaid',
        ],
      })),
    };
  }

  if (reportKey === 'employee_details') {
    const emps = listAllEmployees(businessId, db);
    return {
      key: reportKey,
      title: 'Employee Details',
      columns: ['Employee Id', 'Name', 'Role', 'Pay type', '>Rate'],
      rows: emps.map((e) => ({
        cells: [
          e.employee?.employee_no || '',
          e.name,
          e.employee?.role_name || '',
          e.employee?.pay_type_name || '',
          formatMoney(e.employee?.rate_cents || 0),
        ],
      })),
    };
  }

  if (reportKey === 'bills' || reportKey === 'bills_unpaid' || reportKey === 'bills_paid') {
    const dateCol =
      reportKey === 'bills_paid' ? 'b.paid_date' : 'b.due_date';
    const rangeSql = sqlInRangeClause(dateCol, from, to);
    let where = 'WHERE b.business_id = ? AND b.voided_at IS NULL';
    const params: unknown[] = [businessId];
    if (reportKey === 'bills_unpaid') {
      where += ' AND b.paid_date IS NULL';
    } else if (reportKey === 'bills_paid') {
      where += ' AND b.paid_date IS NOT NULL';
    }
    where += rangeSql.clause;
    params.push(...rangeSql.params);
    if (cursor && cursor[0] != null) {
      where += ' AND b.bill_no < ?';
      params.push(Number(cursor[0]));
    }

    const agg = db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(b.total_cents), 0) AS total_cents
         FROM bills b ${where.replace(/ AND b\.bill_no < \?/, '')}`
      )
      .get(...params.slice(0, params.length - (cursor && cursor[0] != null ? 1 : 0))) as {
      n: number;
      total_cents: number;
    };

    const bills = db
      .prepare(
        `SELECT b.bill_no, b.due_date, b.paid_date, b.details, b.total_cents, b.reference,
                c.name AS supplier_name, p.address AS property_address
         FROM bills b
         LEFT JOIN contacts c ON c.id = b.supplier_id
         LEFT JOIN properties p ON p.id = b.property_id
         ${where}
         ORDER BY b.bill_no DESC
         LIMIT ?`
      )
      .all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = bills.length > limit;
    const page = hasMore ? bills.slice(0, limit) : bills;
    const nextCursor =
      hasMore && page.length ? encodeCursor([Number(page[page.length - 1].bill_no)]) : null;
    const totals = {
      count: Number(agg.n) || 0,
      amount_cents: Number(agg.total_cents) || 0,
      amount: formatMoney(Number(agg.total_cents) || 0),
    };

    if (reportKey === 'bills_unpaid') {
      return {
        key: reportKey,
        title: 'Bills - Unpaid',
        columns: ['Number', 'Contractor', 'Property', 'Due', 'Detail', '>Amount'],
        rows: page.map((b) => ({
          cells: [
            `#${b.bill_no}`,
            String(b.supplier_name || ''),
            b.property_address ? String(b.property_address).split(',')[0] : '–',
            formatDueDate(b.due_date as string),
            String(b.details || ''),
            formatMoney(Number(b.total_cents || 0)),
          ],
        })),
        nextCursor,
        totals,
        totalRowCount: totals.count,
      };
    }
    if (reportKey === 'bills_paid') {
      return {
        key: reportKey,
        title: 'Bills - Paid',
        columns: ['Number', 'Contractor', 'Paid', 'Detail', '>Amount'],
        rows: page.map((b) => ({
          cells: [
            `#${b.bill_no}`,
            String(b.supplier_name || ''),
            formatDateAU(b.paid_date as string),
            String(b.details || ''),
            formatMoney(Number(b.total_cents || 0)),
          ],
        })),
        nextCursor,
        totals,
        totalRowCount: totals.count,
      };
    }
    return {
      key: reportKey,
      title: 'Bills',
      columns: ['Number', 'Contractor', 'Property', 'Ref', 'Due', 'Detail', 'Status', '>Amount'],
      rows: page.map((b) => ({
        cells: [
          `#${b.bill_no}`,
          String(b.supplier_name || ''),
          b.property_address ? String(b.property_address).split(',')[0] : '–',
          String(b.reference || ''),
          formatDueDate(b.due_date as string),
          String(b.details || ''),
          b.paid_date ? 'Paid' : isOverdueDueDate(b.due_date as string, today) ? 'Overdue' : 'Due',
          formatMoney(Number(b.total_cents || 0)),
        ],
      })),
      nextCursor,
      totals,
      totalRowCount: totals.count,
    };
  }

  if (reportKey === 'invoices' || reportKey === 'invoices_unpaid' || reportKey === 'invoices_paid') {
    const dateCol =
      reportKey === 'invoices_paid' ? 'i.paid_date' : 'i.due_date';
    const rangeSql = sqlInRangeClause(dateCol, from, to);
    let where = 'WHERE i.business_id = ?';
    const params: unknown[] = [businessId];
    if (reportKey === 'invoices_unpaid') {
      where += ' AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0';
    } else if (reportKey === 'invoices_paid') {
      where += ' AND i.is_draft = 0 AND i.amount_paid_cents >= i.total_cents AND i.total_cents > 0';
    }
    where += rangeSql.clause;
    params.push(...rangeSql.params);
    if (cursor && cursor[0] != null) {
      where += ' AND i.id < ?';
      params.push(Number(cursor[0]));
    }

    const aggParams = params.slice(0, params.length - (cursor && cursor[0] != null ? 1 : 0));
    const aggWhere = where.replace(/ AND i\.id < \?/, '');
    const agg = db
      .prepare(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(CASE WHEN i.is_draft = 0 AND i.amount_paid_cents >= i.total_cents
                  THEN i.amount_paid_cents
                  ELSE i.total_cents - i.amount_paid_cents END), 0) AS total_cents
         FROM invoices i ${aggWhere}`
      )
      .get(...aggParams) as { n: number; total_cents: number };

    const invs = db
      .prepare(
        `SELECT i.id, i.number, i.due_date, i.paid_date, i.is_draft, i.total_cents, i.amount_paid_cents,
                c.name AS client_name, p.address AS property_address
         FROM invoices i
         LEFT JOIN contacts c ON c.id = i.client_id
         LEFT JOIN properties p ON p.id = i.property_id
         ${where}
         ORDER BY i.id DESC
         LIMIT ?`
      )
      .all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = invs.length > limit;
    const page = hasMore ? invs.slice(0, limit) : invs;
    const nextCursor =
      hasMore && page.length ? encodeCursor([Number(page[page.length - 1].id)]) : null;
    const totals = {
      count: Number(agg.n) || 0,
      amount_cents: Number(agg.total_cents) || 0,
      amount: formatMoney(Number(agg.total_cents) || 0),
    };

    const invoiceBalance = (i: Record<string, unknown>) =>
      Math.max(0, Number(i.total_cents || 0) - Number(i.amount_paid_cents || 0));
    const getSt = (i: Record<string, unknown>) => {
      if (i.is_draft) return 'Draft';
      if (invoiceBalance(i) <= 0 && Number(i.total_cents || 0) > 0) return 'Paid';
      if (Number(i.amount_paid_cents || 0) > 0) return 'Partially paid';
      return isOverdueDueDate(i.due_date as string, today) ? 'Overdue' : 'Due';
    };

    if (reportKey === 'invoices_paid') {
      return {
        key: reportKey,
        title: 'Invoices - Paid',
        columns: ['Number', 'Client', 'Paid', '>Amount', '>Balance'],
        rows: page.map((i) => ({
          cells: [
            String(i.number),
            String(i.client_name || ''),
            formatDateAU(i.paid_date as string),
            formatMoney(Number(i.total_cents || 0)),
            formatMoney(invoiceBalance(i)),
          ],
        })),
        nextCursor,
        totals,
        totalRowCount: totals.count,
      };
    }

    return {
      key: reportKey,
      title: reportKey === 'invoices_unpaid' ? 'Invoices - Unpaid' : 'Invoices',
      columns: ['Number', 'Client', 'Property', 'Due', 'Status', '>Amount', '>Balance'],
      rows: page.map((i) => ({
        cells: [
          String(i.number),
          String(i.client_name || ''),
          i.property_address ? String(i.property_address).split(',')[0] : '–',
          formatDueDate(i.due_date as string),
          getSt(i),
          formatMoney(Number(i.total_cents || 0)),
          formatMoney(invoiceBalance(i)),
        ],
      })),
      nextCursor,
      totals,
      totalRowCount: totals.count,
    };
  }

  if (reportKey === 'folio_ledger') {
    let targetId = filters.contactId;
    if (!targetId) {
      const first = listContactsPage(businessId, { limit: 1 }, db);
      targetId = first.rows[0]?.id;
    }
    const folio = targetId ? getContactFolio(targetId, db) : null;
    let running = 0;
    return {
      key: reportKey,
      title: 'Folio Ledger',
      columns: ['Date', 'Ref', 'Type', 'Summary', '>Debit', '>Credit', '>Balance'],
      rows: (folio?.rows || []).map((r) => {
        running += r.debit_cents - r.credit_cents;
        return {
          cells: [
            formatDateAU(r.date),
            r.ref,
            r.type,
            r.summary,
            r.debit_cents ? formatMoney(r.debit_cents) : '',
            r.credit_cents ? formatMoney(r.credit_cents) : '',
            formatMoney(running),
          ],
        };
      }),
    };
  }

  if (reportKey === 'transactions') {
    const rangeSql = sqlInRangeClause('t.date', from, to);
    let where = `WHERE t.business_id = ? AND t.voided_at IS NULL${rangeSql.clause}`;
    const params: unknown[] = [businessId, ...rangeSql.params];
    if (cursor && cursor[0] != null && cursor[1] != null) {
      where += ` AND (t.date < ? OR (t.date = ? AND t.audit_no < ?))`;
      params.push(String(cursor[0]), String(cursor[0]), Number(cursor[1]));
    }
    const aggParams = params.slice(
      0,
      params.length - (cursor && cursor[0] != null ? 3 : 0)
    );
    const aggWhere = `WHERE t.business_id = ? AND t.voided_at IS NULL${rangeSql.clause}`;
    const agg = db
      .prepare(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(CASE WHEN t.type = 'Receipt' THEN t.amount_cents ELSE 0 END), 0) AS in_cents,
                COALESCE(SUM(CASE WHEN t.type = 'Payment' THEN t.amount_cents ELSE 0 END), 0) AS out_cents
         FROM transactions t ${aggWhere}`
      )
      .get(...aggParams) as { n: number; in_cents: number; out_cents: number };

    const trs = db
      .prepare(
        `SELECT t.audit_no, t.date, t.type, t.summary, t.amount_cents,
                p.address AS property_address
         FROM transactions t
         LEFT JOIN properties p ON p.id = t.property_id
         ${where}
         ORDER BY t.date DESC, t.audit_no DESC
         LIMIT ?`
      )
      .all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = trs.length > limit;
    const page = hasMore ? trs.slice(0, limit) : trs;
    return {
      key: reportKey,
      title: 'Transactions',
      columns: ['Audit #', 'Date', 'Type', 'Property', 'Summary', '>Amount'],
      rows: page.map((t) => ({
        cells: [
          `#${t.audit_no}`,
          formatDateAU(t.date as string),
          String(t.type),
          t.property_address ? String(t.property_address).split(',')[0] : '–',
          String(t.summary),
          formatMoney(Number(t.amount_cents || 0)),
        ],
      })),
      nextCursor:
        hasMore && page.length
          ? encodeCursor([String(page[page.length - 1].date), Number(page[page.length - 1].audit_no)])
          : null,
      totals: {
        count: Number(agg.n) || 0,
        in_cents: Number(agg.in_cents) || 0,
        out_cents: Number(agg.out_cents) || 0,
        in: formatMoney(Number(agg.in_cents) || 0),
        out: formatMoney(Number(agg.out_cents) || 0),
      },
      totalRowCount: Number(agg.n) || 0,
    };
  }

  if (reportKey === 'payroll_summary') {
    const run = calculatePayRun(businessId, db);
    return {
      key: reportKey,
      title: 'Payroll Summary',
      columns: ['Employee Id', 'Staff', '>Gross', '>Tax', '>Super', '>Net'],
      rows: run.rows.map((r) => ({
        cells: [
          r.employee_no || '',
          r.employee_name,
          formatMoney(r.gross_cents),
          formatMoney(r.tax_cents),
          formatMoney(r.super_cents),
          formatMoney(r.net_cents),
        ],
      })),
    };
  }

  if (reportKey === 'gst_summary') {
    const invGst = sumCashSlices(listInvoiceCashSlices(businessId, db, from, to)).gst_cents;
    const billGst = (
      db
        .prepare(
          `SELECT COALESCE(SUM(gst_cents), 0) as s FROM bills WHERE business_id = ? AND paid_date IS NOT NULL`
        )
        .get(businessId) as { s: number }
    ).s;
    return {
      key: reportKey,
      title: 'GST Summary',
      columns: ['Item', '>Amount'],
      rows: [
        { cells: ['GST collected on paid invoices', formatMoney(invGst)] },
        { cells: ['GST paid on paid bills', formatMoney(billGst)] },
        { cells: ['Net GST', formatMoney(invGst - billGst)] },
      ],
    };
  }

  if (reportKey === 'profit_and_loss') {
    const income = sumCashSlices(listInvoiceCashSlices(businessId, db, from, to)).net_cents;
    const billsPaid = (
      db
        .prepare(
          `SELECT COALESCE(SUM(total_cents), 0) as s FROM bills WHERE business_id = ? AND paid_date IS NOT NULL`
        )
        .get(businessId) as { s: number }
    ).s;
    const ym = today.slice(0, 7);
    const savedPayroll = (
      db
        .prepare(
          `SELECT COALESCE(SUM(gross_cents + super_cents), 0) as s
           FROM payslips WHERE business_id = ? AND substr(date_paid, 1, 7) = ?`
        )
        .get(businessId, ym) as { s: number }
    ).s;
    let payrollCost = savedPayroll;
    if (payrollCost === 0) {
      const run = calculatePayRun(businessId, db);
      payrollCost = (run.totals.gross_cents + run.totals.super_cents) * 2;
    }
    return {
      key: reportKey,
      title: 'Profit and Loss',
      columns: ['Item', '>Amount'],
      rows: [
        { cells: ['Income (paid invoices, before GST)', formatMoney(income)] },
        { cells: ['Bills paid', formatMoney(billsPaid)] },
        { cells: ['Payroll and super (this month)', formatMoney(payrollCost)] },
        { cells: ['Profit or loss', formatMoney(income - billsPaid - payrollCost)] },
      ],
    };
  }

  if (reportKey === 'revenue_by_month') {
    const settings = getAllSettings(db);
    const monthNames = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    let rangeFrom = from;
    let rangeTo = to;
    if (!from && !to) {
      const revMonths = Math.max(1, Number(settings.revenue_chart_months || 6));
      const [curY, curM] = today.split('-').map(Number);
      const start = new Date(Date.UTC(curY, curM - revMonths, 1));
      const startYm = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
      rangeFrom = `${startYm}-01`;
    }
    const cashByMonth = new Map<string, number>();
    for (const slice of listInvoiceCashSlices(businessId, db, rangeFrom, rangeTo)) {
      const ym = slice.date.slice(0, 7);
      cashByMonth.set(ym, (cashByMonth.get(ym) || 0) + slice.net_cents);
    }
    const paidByMonth = Array.from(cashByMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ym, amount_cents]) => ({ ym, amount_cents }));
    const byYm = new Map(paidByMonth.map((r) => [r.ym, Number(r.amount_cents) || 0]));

    let rows: Array<{ label: string; amount_cents: number }>;
    if (from || to) {
      rows = paidByMonth.map((r) => {
        const [, m] = r.ym.split('-').map(Number);
        return { label: `${monthNames[m - 1]} ${r.ym.slice(0, 4)}`, amount_cents: byYm.get(r.ym) || 0 };
      });
    } else {
      const revMonths = Math.max(1, Number(settings.revenue_chart_months || 6));
      const [curY, curM] = today.split('-').map(Number);
      rows = [];
      for (let i = revMonths - 1; i >= 0; i--) {
        const d = new Date(Date.UTC(curY, curM - 1 - i, 1));
        const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        rows.push({
          label: `${monthNames[d.getUTCMonth()]} ${d.getUTCFullYear()}`,
          amount_cents: byYm.get(ym) || 0,
        });
      }
    }

    return {
      key: reportKey,
      title: 'Revenue by Month',
      columns: ['Month', '>Revenue'],
      rows: rows.map((b) => ({
        cells: [b.label, formatMoney(b.amount_cents)],
      })),
    };
  }

  if (reportKey === 'revenue_by_client') {
    const clientRows = db
      .prepare(
        `SELECT c.name AS client_name,
                COALESCE(SUM(CASE WHEN i.is_draft = 0 THEN i.total_cents ELSE 0 END), 0) AS invoiced_cents,
                COALESCE(SUM(CASE WHEN i.is_draft = 0 THEN i.amount_paid_cents ELSE 0 END), 0) AS paid_cents
         FROM contacts c
         LEFT JOIN invoices i ON i.client_id = c.id
         WHERE c.business_id = ? AND c.type = 'Client' AND c.archived = 0
         GROUP BY c.id
         ORDER BY c.name COLLATE NOCASE`
      )
      .all(businessId) as Array<{
      client_name: string;
      invoiced_cents: number;
      paid_cents: number;
    }>;
    return {
      key: reportKey,
      title: 'Revenue by Client',
      columns: ['Client', '>Invoiced', '>Paid'],
      rows: clientRows.map((c) => ({
        cells: [
          String(c.client_name),
          formatMoney(Number(c.invoiced_cents || 0)),
          formatMoney(Number(c.paid_cents || 0)),
        ],
      })),
    };
  }

  if (reportKey === 'profit_per_job') {
    const range = sqlInRangeClause('due_date', from, to);
    const params: unknown[] = [businessId, ...range.params];
    const jobs = db
      .prepare(
        `SELECT job_no, summary, quote_total_cents, cost_cents
         FROM jobs
         WHERE business_id = ? AND status IN (4, 5)${range.clause}
         ORDER BY job_no DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return {
      key: reportKey,
      title: 'Profit per Job',
      columns: ['Job #', 'Summary', '>Price', '>Cost', '>Profit'],
      rows: jobs.map((j) => {
        const price = Number(j.quote_total_cents || 0);
        const cost = Number(j.cost_cents || 0);
        return {
          cells: [
            Number(j.job_no),
            String(j.summary || '–'),
            formatMoney(price),
            formatMoney(cost),
            formatMoney(price - cost),
          ],
        };
      }),
    };
  }

  if (reportKey === 'business_comparison') {
    const businesses = listBusinesses(db);
    return {
      key: reportKey,
      title: 'Business Comparison',
      columns: ['Business', '>Active jobs', '>Unpaid invoices', '>Bills to pay'],
      rows: businesses.map((b) => {
        const aj = (
          db
            .prepare('SELECT COUNT(*) as c FROM jobs WHERE business_id = ? AND status IN (0, 1, 2, 3)')
            .get(b.id) as { c: number }
        ).c;
        const ui = (
          db
            .prepare(
              'SELECT COALESCE(SUM(total_cents - amount_paid_cents), 0) as s FROM invoices WHERE business_id = ? AND is_draft = 0 AND amount_paid_cents < total_cents'
            )
            .get(b.id) as { s: number }
        ).s;
        const bp = (
          db
            .prepare(
              'SELECT COALESCE(SUM(total_cents), 0) as s FROM bills WHERE business_id = ? AND paid_date IS NULL'
            )
            .get(b.id) as { s: number }
        ).s;
        return { cells: [b.name, aj, formatMoney(ui), formatMoney(bp)] };
      }),
    };
  }

  return { key: reportKey, title: reportKey, columns: [], rows: [] };
}

export function listSavedReports(db: Database.Database = getDb()) {
  return db.prepare('SELECT * FROM report_saved ORDER BY id DESC').all() as Array<{
    id: number;
    name: string;
    definition_json: string;
  }>;
}

export function saveReportDefinition(
  name: string,
  definition: Record<string, unknown>,
  db: Database.Database = getDb()
): { ok: boolean; id?: number } {
  if (!name.trim()) return { ok: false };
  const res = db
    .prepare('INSERT INTO report_saved (name, definition_json) VALUES (?, ?)')
    .run(name.trim(), JSON.stringify(definition));
  return { ok: true, id: Number(res.lastInsertRowid) };
}

export function runCustomReport(
  definition: {
    dataset: 'Jobs' | 'Tasks' | 'Invoices' | 'Bills' | 'Transactions' | 'Contacts' | 'Payslips';
    columns: string[];
    filters?: Array<{ column: string; op: 'is' | 'contains' | 'gt' | 'lt'; value: string }>;
    sortColumn?: string;
  },
  businessId: number,
  db: Database.Database = getDb()
): ReportResult {
  let rawRows: Array<Record<string, unknown>> = [];
  if (definition.dataset === 'Jobs') {
    rawRows = db
      .prepare(
        `SELECT j.job_no AS "Job #", j.summary AS "Summary", p.address AS "Property", c.name AS "Client",
                COALESCE(a.name, 'Unassigned') AS "Assigned", j.due_date AS "Due", j.due_time AS "DueTime", j.priority AS "Priority",
                j.status AS "StatusCode", j.quote_total_cents AS "Quote"
         FROM jobs j
         LEFT JOIN properties p ON p.id = j.property_id
         LEFT JOIN contacts c ON c.id = j.client_id
         LEFT JOIN contacts a ON a.id = j.assigned_contact_id
         WHERE j.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Summary = String(r.Summary || '–');
      r.Property = String(r.Property || '–').split(',')[0];
      r.Client = String(r.Client || '–');
      r.Status = JOB_STATUSES[Number(r.StatusCode)];
      r.Due = formatJobDue(String(r.Due || ''), String(r.DueTime || ''));
      delete r.DueTime;
      r.Quote = formatMoney(Number(r.Quote || 0));
    });
  } else if (definition.dataset === 'Tasks') {
    rawRows = db
      .prepare(
        `SELECT task_no AS "Task #", summary AS "Summary", assignee AS "Assigned", due_date AS "Due",
                priority AS "Priority", status AS "StatusCode", kind AS "Kind"
         FROM tasks WHERE business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Status =
        r.Kind === 'inspection'
          ? inspectionStatusLabel(Number(r.StatusCode))
          : taskStatusLabel(Number(r.StatusCode));
      r.Due = formatDateAU(String(r.Due || ''));
      delete r.StatusCode;
      delete r.Kind;
    });
  } else if (definition.dataset === 'Invoices') {
    rawRows = db
      .prepare(
        `SELECT i.number AS "Invoice #", c.name AS "Client", i.reference AS "Ref", i.issue_date AS "Issued",
                i.due_date AS "Due", i.paid_date AS "Paid", i.total_cents AS "Total",
                i.amount_paid_cents AS "PaidToDate", (i.total_cents - i.amount_paid_cents) AS "Balance"
         FROM invoices i LEFT JOIN contacts c ON c.id = i.client_id WHERE i.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Issued = formatDateAU(String(r.Issued || ''));
      r.Due = formatDueDate(String(r.Due || ''));
      r.Paid = r.Paid ? formatDateAU(String(r.Paid)) : '';
      r.Total = formatMoney(Number(r.Total || 0));
      r.PaidToDate = formatMoney(Number(r.PaidToDate || 0));
      r.Balance = formatMoney(Number(r.Balance || 0));
    });
  } else if (definition.dataset === 'Bills') {
    rawRows = db
      .prepare(
        `SELECT b.bill_no AS "Bill #", c.name AS "Contractor", b.reference AS "Ref", b.due_date AS "Due",
                b.details AS "Detail", b.priority AS "Priority", b.total_cents AS "Amount"
         FROM bills b LEFT JOIN contacts c ON c.id = b.supplier_id WHERE b.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Due = formatDueDate(String(r.Due || ''));
      r.Amount = formatMoney(Number(r.Amount || 0));
    });
  } else if (definition.dataset === 'Transactions') {
    rawRows = db
      .prepare(
        `SELECT audit_no AS "Audit #", date AS "Date", ref AS "Ref", type AS "Type",
                summary AS "Summary", amount_cents AS "Amount"
         FROM transactions WHERE business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Date = formatDateAU(String(r.Date || ''));
      r.Amount = formatMoney(Number(r.Amount || 0));
    });
  } else if (definition.dataset === 'Contacts') {
    rawRows = db
      .prepare(
        `SELECT c.folio_code AS "Folio", COALESCE(ep.employee_no, '') AS "Employee Id",
                c.name AS "Name", c.type AS "Type", c.mobile AS "Phone", c.email AS "Email"
         FROM contacts c
         LEFT JOIN employee_profiles ep ON ep.contact_id = c.id
         WHERE c.business_id = ? AND c.archived = 0`
      )
      .all(businessId) as Array<Record<string, unknown>>;
  } else if (definition.dataset === 'Payslips') {
    rawRows = db
      .prepare(
        `SELECT p.id AS "#", COALESCE(ep.employee_no, '') AS "Employee Id", c.name AS "Employee",
                p.period_start AS "Period Start", p.period_end AS "Period End",
                p.date_paid AS "Date Paid", p.gross_cents AS "Gross", p.tax_cents AS "Tax", p.super_cents AS "Super", p.net_cents AS "Net"
         FROM payslips p
         JOIN contacts c ON c.id = p.employee_id
         LEFT JOIN employee_profiles ep ON ep.contact_id = p.employee_id
         WHERE p.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r['Period Start'] = formatDateAU(String(r['Period Start'] || ''));
      r['Period End'] = formatDateAU(String(r['Period End'] || ''));
      r['Date Paid'] = formatDateAU(String(r['Date Paid'] || ''));
      r.Gross = formatMoney(Number(r.Gross || 0));
      r.Tax = formatMoney(Number(r.Tax || 0));
      r.Super = formatMoney(Number(r.Super || 0));
      r.Net = formatMoney(Number(r.Net || 0));
    });
  }

  for (const f of definition.filters || []) {
    if (!f.column || f.value === '') continue;
    rawRows = rawRows.filter((r) => {
      const val = String(r[f.column] ?? '').toLowerCase();
      const target = f.value.toLowerCase();
      if (f.op === 'is') return val === target;
      if (f.op === 'contains') return val.includes(target);
      const numVal = parseFloat(val.replace(/[^0-9.-]/g, ''));
      const numTarget = parseFloat(target.replace(/[^0-9.-]/g, ''));
      if (f.op === 'gt') return numVal > numTarget;
      if (f.op === 'lt') return numVal < numTarget;
      return true;
    });
  }

  if (definition.sortColumn) {
    const col = definition.sortColumn;
    rawRows.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')));
  }

  const cols = definition.columns.length > 0 ? definition.columns : Object.keys(rawRows[0] || {});
  return {
    key: 'custom',
    title: definition.dataset,
    columns: cols,
    rows: rawRows.map((r) => ({ cells: cols.map((c) => String(r[c] ?? '')) })),
  };
}

/**
 * Stream a full report for CSV/PDF export in SQL chunks (never loads 100k into one page).
 */
export function* iterateReportPages(
  reportKey: string,
  businessId: number,
  filters: ReportFilters = {},
  db: Database.Database = getDb()
): Generator<ReportResult, void, unknown> {
  let cursor: string | null = null;
  for (let i = 0; i < 100_000; i++) {
    const page = runReport(reportKey, businessId, { ...filters, cursor, limit: REPORT_PAGE_SIZE }, db);
    yield page;
    if (!page.nextCursor) return;
    cursor = page.nextCursor;
  }
}

export function exportReportCsv(
  reportKey: string,
  businessId: number,
  filters: ReportFilters = {},
  db: Database.Database = getDb()
): string {
  let header: string[] | null = null;
  const lines: string[] = [];
  for (const page of iterateReportPages(reportKey, businessId, filters, db)) {
    if (!header) {
      header = page.columns.map((c) => c.replace(/^>/, ''));
      lines.push(header.map((h) => escapeCsvCell(h)).join(','));
    }
    for (const row of page.rows) {
      lines.push(
        row.cells
          .map((cell, i) =>
            header![i] === 'Employee Id' ? escapeCsvEmployeeId(cell) : escapeCsvCell(cell)
          )
          .join(',')
      );
    }
  }
  return lines.join('\n');
}

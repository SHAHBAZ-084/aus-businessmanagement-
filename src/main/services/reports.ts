import Database from 'better-sqlite3';
import { getDb } from '../db';
import {
  addDaysISO,
  diffDaysISO,
  formatDateAU,
  formatMoney,
  getTodayISO,
} from '../../shared/calc';
import { JOB_STATUSES, TASK_STATUSES } from '../../shared/constants';
import { getAllSettings } from './settings';
import { listContacts, getContactFolio } from './contacts';
import { listBusinesses } from './businesses';
import { calculatePayRun } from './payroll';
import { getBackupStatus } from './backup';
import { listLeaveEntries } from './leave';

export interface ReportResult {
  key: string;
  title: string;
  columns: string[];
  rows: Array<{ cells: Array<string | number>; raw?: Record<string, unknown> }>;
}

export function getDashboardData(
  businessId: number,
  db: Database.Database = getDb(),
  staffContactId?: number | null
) {
  const settings = getAllSettings(db);
  const today = getTodayISO();

  let staffName: string | null = null;
  if (staffContactId) {
    const staff = db
      .prepare('SELECT name FROM contacts WHERE id = ? AND business_id = ?')
      .get(staffContactId, businessId) as { name: string } | undefined;
    staffName = staff?.name ?? null;
  }

  let jobs = db.prepare('SELECT * FROM jobs WHERE business_id = ?').all(businessId) as Array<{
    job_no: number;
    status: number;
    assigned_contact_id: number | null;
  }>;
  if (staffContactId) {
    jobs = jobs.filter((j) => j.assigned_contact_id === staffContactId);
  }
  const invs = db.prepare('SELECT * FROM invoices WHERE business_id = ?').all(businessId) as Array<{
    id: number;
    issue_date: string;
    due_date: string;
    is_draft: number;
    paid_date: string | null;
    net_cents: number;
    total_cents: number;
  }>;
  const bills = db.prepare('SELECT * FROM bills WHERE business_id = ?').all(businessId) as Array<{
    bill_no: number;
    due_date: string;
    paid_date: string | null;
    total_cents: number;
  }>;
  let tasks = db
    .prepare('SELECT status, due_date, assignee FROM tasks WHERE business_id = ?')
    .all(businessId) as Array<{ status: number; due_date: string | null; assignee: string }>;
  if (staffName) {
    tasks = tasks.filter((t) => t.assignee === staffName);
  }

  const activeJobs = jobs.filter((j) => j.status < 4);
  const unpaidIssued = invs.filter((i) => !i.paid_date && !i.is_draft);
  const overdueInvs = unpaidIssued.filter((i) => i.due_date < today);
  const unpaidBills = bills.filter((b) => !b.paid_date);
  const overdueBills = unpaidBills.filter((b) => b.due_date < today);

  const payRun = calculatePayRun(businessId, db);
  let leaves = listLeaveEntries(businessId, db);
  if (staffContactId) {
    leaves = leaves.filter((l) => l.contact_id === staffContactId);
  }
  const onLeaveToday = leaves.filter((l) => l.first_day <= today && l.last_day >= today).length;

  const openTasks = tasks.filter((t) => t.status < 3);
  const tasksOverdue = openTasks.filter((t) => t.due_date && t.due_date < today).length;
  const tasksDueToday = openTasks.filter((t) => t.due_date === today).length;

  // Arrears line over last arrears_chart_days
  const arrDays = Math.max(7, Number(settings.arrears_chart_days || 30));
  const arrearsPoints: number[] = [];
  for (let d = arrDays - 1; d >= 0; d--) {
    const dayISO = addDaysISO(today, -d);
    const issuedOnDay = invs.filter(
      (i) => !i.is_draft && i.issue_date <= dayISO && (!i.paid_date || i.paid_date > dayISO)
    );
    const overdueOnDay = issuedOnDay.filter((i) => i.due_date < dayISO);
    const pct = issuedOnDay.length > 0 ? Math.round((overdueOnDay.length / issuedOnDay.length) * 100) : 0;
    arrearsPoints.push(pct);
  }

  // Expiring documents buckets (0-30, 31-60, 61-90)
  const employees = listContacts(businessId, 'Employee', false, db);
  const alertWindow = Number(settings.doc_expiry_alert_days || 90);
  let docTotalExpiring = 0;
  let bucket0_30 = 0;
  let bucket31_60 = 0;
  let bucket61_90 = 0;
  const empDocs = db
    .prepare(
      `SELECT d.expires FROM contact_documents d
       JOIN contacts c ON c.id = d.contact_id
       WHERE c.business_id = ? AND c.type = 'Employee' AND c.archived = 0 AND d.expires != ''`
    )
    .all(businessId) as Array<{ expires: string }>;
  for (const ed of empDocs) {
    const dl = diffDaysISO(ed.expires, today);
    if (dl <= alertWindow) {
      docTotalExpiring++;
      if (dl <= 30) bucket0_30++;
      else if (dl <= 60) bucket31_60++;
      else bucket61_90++;
    }
  }
  const expiringEmployeeCount = employees.filter((e) => e.docs_expiring).length;

  // Revenue by month (last revenue_chart_months)
  const revMonths = Math.max(1, Number(settings.revenue_chart_months || 6));
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [curY, curM] = today.split('-').map(Number);
  const revenueBars: Array<{ label: string; amount_cents: number }> = [];
  for (let i = revMonths - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(curY, curM - 1 - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const paidInMonth = invs
      .filter((inv) => inv.paid_date && inv.paid_date.startsWith(ym))
      .reduce((s, inv) => s + inv.net_cents, 0);
    revenueBars.push({ label: monthNames[d.getUTCMonth()], amount_cents: paidInMonth });
  }

  return {
    tiles: {
      active_jobs: activeJobs.length,
      invoices_due_cents: unpaidIssued.reduce((s, i) => s + i.total_cents, 0),
      bills_due_cents: unpaidBills.reduce((s, b) => s + b.total_cents, 0),
      bills_overdue: overdueBills.length,
      payroll_due_cents: staffContactId
        ? payRun.rows.find((r) => r.employee_id === staffContactId)?.net_cents ?? 0
        : payRun.totals.net_cents,
      on_leave_today: onLeaveToday,
    },
    jobs_to_move: {
      to_approve: jobs.filter((j) => j.status === 1).length,
      to_assign: jobs.filter((j) => j.status === 2).length,
      to_invoice: jobs.filter((j) => j.status === 4).length,
    },
    arrears: {
      pct:
        unpaidIssued.length > 0
          ? Math.round((overdueInvs.length / unpaidIssued.length) * 100)
          : 0,
      overdue_count: overdueInvs.length,
      points: arrearsPoints,
    },
    expiring_docs: {
      count: Math.max(expiringEmployeeCount, docTotalExpiring),
      buckets: [bucket0_30, bucket31_60, bucket61_90],
    },
    backup: getBackupStatus(db),
    active_jobs_breakdown: [
      jobs.filter((j) => j.status === 0).length,
      jobs.filter((j) => j.status === 1).length,
      jobs.filter((j) => j.status === 2).length,
      jobs.filter((j) => j.status === 3).length,
    ],
    revenue_bars: revenueBars,
    tasks_breakdown: {
      overdue: tasksOverdue,
      due_today: tasksDueToday,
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

export function runReport(
  reportKey: string,
  businessId: number,
  filters: { from?: string; to?: string; contactId?: number; period?: string } = {},
  db: Database.Database = getDb()
): ReportResult {
  const today = getTodayISO();
  const range = periodToRange(filters.period);
  const from = filters.from || range.from;
  const to = filters.to || range.to;
  const inRange = (d: string | null | undefined) => {
    if (!d) return true;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  };

  if (reportKey === 'jobs_by_property' || reportKey === 'jobs_by_assignee') {
    const jobs = db
      .prepare(
        `SELECT j.*, p.address AS property_address, a.name AS assigned_name
         FROM jobs j
         LEFT JOIN properties p ON p.id = j.property_id
         LEFT JOIN contacts a ON a.id = j.assigned_contact_id
         WHERE j.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;

    if (reportKey === 'jobs_by_property') {
      jobs.sort((x, y) =>
        String(x.property_address || '').localeCompare(String(y.property_address || ''))
      );
      return {
        key: reportKey,
        title: 'Jobs - Sorted by Property',
        columns: ['Job #', 'Property', 'Summary', 'Assigned', 'Due', 'Status'],
        rows: jobs.map((j) => ({
          cells: [
            Number(j.job_no),
            String(j.property_address || '–').split(',')[0],
            String(j.summary),
            String(j.assigned_name || 'Unassigned'),
            formatDateAU(j.due_date as string | null),
            JOB_STATUSES[Number(j.status)],
          ],
        })),
      };
    }

    jobs.sort((x, y) =>
      String(x.assigned_name || 'Unassigned').localeCompare(String(y.assigned_name || 'Unassigned'))
    );
    return {
      key: reportKey,
      title: 'Jobs - Sorted by Contractor or Staff',
      columns: ['Assigned', 'Job #', 'Summary', 'Due', 'Status', '>Quote'],
      rows: jobs.map((j) => ({
        cells: [
          String(j.assigned_name || 'Unassigned'),
          Number(j.job_no),
          String(j.summary),
          formatDateAU(j.due_date as string | null),
          JOB_STATUSES[Number(j.status)],
          formatMoney(Number(j.quote_total_cents || 0)),
        ],
      })),
    };
  }

  if (reportKey === 'tasks') {
    const rows = db
      .prepare('SELECT * FROM tasks WHERE business_id = ? ORDER BY task_no ASC')
      .all(businessId) as Array<Record<string, unknown>>;
    return {
      key: reportKey,
      title: 'Tasks',
      columns: ['Task #', 'Summary', 'Assigned', 'Due', 'Priority', 'Status'],
      rows: rows.map((t) => ({
        cells: [
          Number(t.task_no),
          String(t.summary),
          String(t.assignee),
          formatDateAU(t.due_date as string | null),
          String(t.priority),
          TASK_STATUSES[Number(t.status)],
        ],
      })),
    };
  }

  if (reportKey === 'leave') {
    const leaves = listLeaveEntries(businessId, db);
    return {
      key: reportKey,
      title: 'Leave',
      columns: ['Staff', 'Type', 'Dates', 'Days', 'Pay'],
      rows: leaves.map((l) => ({
        cells: [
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
    const emps = listContacts(businessId, 'Employee', false, db);
    return {
      key: reportKey,
      title: 'Employee Details',
      columns: ['Name', 'Role', 'Pay type', '>Rate'],
      rows: emps.map((e) => ({
        cells: [
          e.name,
          e.employee?.role_name || '',
          e.employee?.pay_type_name || '',
          formatMoney(e.employee?.rate_cents || 0),
        ],
      })),
    };
  }

  if (reportKey === 'bills' || reportKey === 'bills_unpaid' || reportKey === 'bills_paid') {
    const bills = db
      .prepare(
        `SELECT b.*, c.name AS supplier_name, p.address AS property_address
         FROM bills b
         LEFT JOIN contacts c ON c.id = b.supplier_id
         LEFT JOIN properties p ON p.id = b.property_id
         WHERE b.business_id = ? ORDER BY b.bill_no DESC`
      )
      .all(businessId) as Array<Record<string, unknown>>;

    const filtered = bills.filter((b) => {
      if (reportKey === 'bills_unpaid') return !b.paid_date && inRange(b.due_date as string);
      if (reportKey === 'bills_paid') return Boolean(b.paid_date) && inRange(b.paid_date as string);
      return inRange(b.due_date as string);
    });

    if (reportKey === 'bills_unpaid') {
      return {
        key: reportKey,
        title: 'Bills - Unpaid',
        columns: ['Number', 'Supplier', 'Property', 'Due', 'Detail', '>Amount'],
        rows: filtered.map((b) => ({
          cells: [
            `#${b.bill_no}`,
            String(b.supplier_name || ''),
            b.property_address ? String(b.property_address).split(',')[0] : '–',
            formatDateAU(b.due_date as string),
            String(b.details || ''),
            formatMoney(Number(b.total_cents || 0)),
          ],
        })),
      };
    }
    if (reportKey === 'bills_paid') {
      return {
        key: reportKey,
        title: 'Bills - Paid',
        columns: ['Number', 'Supplier', 'Paid', 'Detail', '>Amount'],
        rows: filtered.map((b) => ({
          cells: [
            `#${b.bill_no}`,
            String(b.supplier_name || ''),
            formatDateAU(b.paid_date as string),
            String(b.details || ''),
            formatMoney(Number(b.total_cents || 0)),
          ],
        })),
      };
    }
    return {
      key: reportKey,
      title: 'Bills',
      columns: ['Number', 'Supplier', 'Property', 'Ref', 'Due', 'Detail', 'Status', '>Amount'],
      rows: filtered.map((b) => ({
        cells: [
          `#${b.bill_no}`,
          String(b.supplier_name || ''),
          b.property_address ? String(b.property_address).split(',')[0] : '–',
          String(b.reference || ''),
          formatDateAU(b.due_date as string),
          String(b.details || ''),
          b.paid_date ? 'Paid' : (b.due_date as string) < today ? 'Overdue' : 'Due',
          formatMoney(Number(b.total_cents || 0)),
        ],
      })),
    };
  }

  if (reportKey === 'invoices' || reportKey === 'invoices_unpaid' || reportKey === 'invoices_paid') {
    const invs = db
      .prepare(
        `SELECT i.*, c.name AS client_name, p.address AS property_address
         FROM invoices i
         LEFT JOIN contacts c ON c.id = i.client_id
         LEFT JOIN properties p ON p.id = i.property_id
         WHERE i.business_id = ? ORDER BY i.number DESC`
      )
      .all(businessId) as Array<Record<string, unknown>>;

    const filtered = invs.filter((i) => {
      if (reportKey === 'invoices_unpaid') {
        return !i.paid_date && !i.is_draft && inRange(i.due_date as string);
      }
      if (reportKey === 'invoices_paid') {
        return Boolean(i.paid_date) && inRange(i.paid_date as string);
      }
      return inRange(i.due_date as string);
    });

    const getSt = (i: Record<string, unknown>) =>
      i.paid_date ? 'Paid' : i.is_draft ? 'Draft' : (i.due_date as string) < today ? 'Overdue' : 'Due';

    if (reportKey === 'invoices_paid') {
      return {
        key: reportKey,
        title: 'Invoices - Paid',
        columns: ['Number', 'Client', 'Paid', '>Amount'],
        rows: filtered.map((i) => ({
          cells: [
            String(i.number),
            String(i.client_name || ''),
            formatDateAU(i.paid_date as string),
            formatMoney(Number(i.total_cents || 0)),
          ],
        })),
      };
    }

    return {
      key: reportKey,
      title: reportKey === 'invoices_unpaid' ? 'Invoices - Unpaid' : 'Invoices',
      columns: ['Number', 'Client', 'Property', 'Due', 'Status', '>Amount'],
      rows: filtered.map((i) => ({
        cells: [
          String(i.number),
          String(i.client_name || ''),
          i.property_address ? String(i.property_address).split(',')[0] : '–',
          formatDateAU(i.due_date as string),
          getSt(i),
          formatMoney(Number(i.total_cents || 0)),
        ],
      })),
    };
  }

  if (reportKey === 'folio_ledger') {
    const contacts = listContacts(businessId, undefined, false, db);
    const targetId = filters.contactId || contacts[0]?.id;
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
    const trs = db
      .prepare(
        `SELECT t.*, p.address AS property_address
         FROM transactions t
         LEFT JOIN properties p ON p.id = t.property_id
         WHERE t.business_id = ? ORDER BY t.date DESC, t.audit_no DESC`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    return {
      key: reportKey,
      title: 'Transactions',
      columns: ['Audit #', 'Date', 'Type', 'Property', 'Summary', '>Amount'],
      rows: trs
        .filter((t) => inRange(t.date as string))
        .map((t) => ({
          cells: [
            `#${t.audit_no}`,
            formatDateAU(t.date as string),
            String(t.type),
            t.property_address ? String(t.property_address).split(',')[0] : '–',
            String(t.summary),
            formatMoney(Number(t.amount_cents || 0)),
          ],
        })),
    };
  }

  if (reportKey === 'payroll_summary') {
    const run = calculatePayRun(businessId, db);
    return {
      key: reportKey,
      title: 'Payroll Summary',
      columns: ['Staff', '>Gross', '>Tax', '>Super', '>Net'],
      rows: run.rows.map((r) => ({
        cells: [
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
    const invGst = (
      db
        .prepare(
          `SELECT COALESCE(SUM(gst_cents), 0) as s FROM invoices WHERE business_id = ? AND paid_date IS NOT NULL`
        )
        .get(businessId) as { s: number }
    ).s;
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
    const income = (
      db
        .prepare(
          `SELECT COALESCE(SUM(net_cents), 0) as s FROM invoices WHERE business_id = ? AND paid_date IS NOT NULL`
        )
        .get(businessId) as { s: number }
    ).s;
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
    const dash = getDashboardData(businessId, db);
    const year = today.slice(0, 4);
    return {
      key: reportKey,
      title: 'Revenue by Month',
      columns: ['Month', '>Revenue'],
      rows: dash.revenue_bars.map((b) => ({
        cells: [`${b.label} ${year}`, formatMoney(b.amount_cents)],
      })),
    };
  }

  if (reportKey === 'revenue_by_client') {
    const clients = listContacts(businessId, 'Client', false, db);
    return {
      key: reportKey,
      title: 'Revenue by Client',
      columns: ['Client', '>Invoiced', '>Paid'],
      rows: clients.map((c) => {
        const inv = (
          db
            .prepare(
              'SELECT COALESCE(SUM(total_cents), 0) as s FROM invoices WHERE client_id = ? AND is_draft = 0'
            )
            .get(c.id) as { s: number }
        ).s;
        const paid = (
          db
            .prepare(
              'SELECT COALESCE(SUM(total_cents), 0) as s FROM invoices WHERE client_id = ? AND paid_date IS NOT NULL'
            )
            .get(c.id) as { s: number }
        ).s;
        return { cells: [c.name, formatMoney(inv), formatMoney(paid)] };
      }),
    };
  }

  if (reportKey === 'profit_per_job') {
    const jobs = db
      .prepare('SELECT * FROM jobs WHERE business_id = ? AND status >= 4 ORDER BY job_no DESC')
      .all(businessId) as Array<Record<string, unknown>>;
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
            String(j.summary),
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
            .prepare('SELECT COUNT(*) as c FROM jobs WHERE business_id = ? AND status < 4')
            .get(b.id) as { c: number }
        ).c;
        const ui = (
          db
            .prepare(
              'SELECT COALESCE(SUM(total_cents), 0) as s FROM invoices WHERE business_id = ? AND is_draft = 0 AND paid_date IS NULL'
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
                COALESCE(a.name, 'Unassigned') AS "Assigned", j.due_date AS "Due", j.priority AS "Priority",
                j.status AS "StatusCode", j.quote_total_cents AS "Quote"
         FROM jobs j
         LEFT JOIN properties p ON p.id = j.property_id
         LEFT JOIN contacts c ON c.id = j.client_id
         LEFT JOIN contacts a ON a.id = j.assigned_contact_id
         WHERE j.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Status = JOB_STATUSES[Number(r.StatusCode)];
      r.Quote = formatMoney(Number(r.Quote || 0));
    });
  } else if (definition.dataset === 'Tasks') {
    rawRows = db
      .prepare(
        `SELECT task_no AS "Task #", summary AS "Summary", assignee AS "Assigned", due_date AS "Due",
                priority AS "Priority", status AS "StatusCode"
         FROM tasks WHERE business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Status = TASK_STATUSES[Number(r.StatusCode)];
    });
  } else if (definition.dataset === 'Invoices') {
    rawRows = db
      .prepare(
        `SELECT i.number AS "Invoice #", c.name AS "Client", i.reference AS "Ref", i.issue_date AS "Issued",
                i.due_date AS "Due", i.paid_date AS "Paid", i.total_cents AS "Total"
         FROM invoices i LEFT JOIN contacts c ON c.id = i.client_id WHERE i.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
      r.Total = formatMoney(Number(r.Total || 0));
    });
  } else if (definition.dataset === 'Bills') {
    rawRows = db
      .prepare(
        `SELECT b.bill_no AS "Bill #", c.name AS "Supplier", b.reference AS "Ref", b.due_date AS "Due",
                b.details AS "Detail", b.priority AS "Priority", b.total_cents AS "Amount"
         FROM bills b LEFT JOIN contacts c ON c.id = b.supplier_id WHERE b.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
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
      r.Amount = formatMoney(Number(r.Amount || 0));
    });
  } else if (definition.dataset === 'Contacts') {
    rawRows = db
      .prepare(
        `SELECT folio_code AS "Folio", name AS "Name", type AS "Type", mobile AS "Phone", email AS "Email"
         FROM contacts WHERE business_id = ? AND archived = 0`
      )
      .all(businessId) as Array<Record<string, unknown>>;
  } else if (definition.dataset === 'Payslips') {
    rawRows = db
      .prepare(
        `SELECT p.id AS "#", c.name AS "Employee", p.period_start AS "Period Start", p.period_end AS "Period End",
                p.date_paid AS "Date Paid", p.gross_cents AS "Gross", p.tax_cents AS "Tax", p.super_cents AS "Super", p.net_cents AS "Net"
         FROM payslips p JOIN contacts c ON c.id = p.employee_id WHERE p.business_id = ?`
      )
      .all(businessId) as Array<Record<string, unknown>>;
    rawRows.forEach((r) => {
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

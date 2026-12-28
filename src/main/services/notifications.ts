import Database from 'better-sqlite3';
import { getDb } from '../db';
import { NotificationItem } from '../../shared/types';
import {
  addDaysISO,
  diffDaysISO,
  formatDateAU,
  formatMoney,
  getTodayISO,
} from '../../shared/calc';
import { getAllSettings } from './settings';
import { getBackupStatus } from './backup';

const MAX_PER_GROUP = 40;

export function buildNotificationsForBusiness(
  businessId: number,
  includeSystem = true,
  db: Database.Database = getDb()
): NotificationItem[] {
  const settings = getAllSettings(db);
  const today = getTodayISO();
  const soonDays = Number(settings.notify_soon_days || 7);
  const payrunDays = Number(settings.notify_payrun_days || 3);
  const soonLimit = addDaysISO(today, soonDays);
  const alertWindow = Number(settings.doc_expiry_alert_days || 90);

  const raw: NotificationItem[] = [];
  const push = (
    group: NotificationItem['group'],
    level: NotificationItem['level'],
    text: string,
    target: string
  ) => {
    raw.push({ key: `${group}:${text}`, group, level, text, target });
  };

  // Draft invoices (capped)
  const drafts = db
    .prepare(
      `SELECT i.number, c.name AS client_name
       FROM invoices i
       JOIN contacts c ON c.id = i.client_id
       WHERE i.business_id = ? AND i.is_draft = 1 AND i.paid_date IS NULL
       ORDER BY i.id DESC LIMIT ?`
    )
    .all(businessId, MAX_PER_GROUP) as Array<{ number: string; client_name: string }>;
  for (const i of drafts) {
    push(
      'Money',
      'Info',
      `Draft invoice ${i.number} for ${i.client_name} is not issued yet`,
      'accounts:invoices'
    );
  }

  // Overdue invoices only (index-friendly)
  const overdueInvs = db
    .prepare(
      `SELECT i.number, (i.total_cents - i.amount_paid_cents) AS balance_cents, c.name AS client_name
       FROM invoices i
       JOIN contacts c ON c.id = i.client_id
       WHERE i.business_id = ? AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0 AND i.due_date <> '' AND i.due_date < ?
       ORDER BY i.due_date ASC LIMIT ?`
    )
    .all(businessId, today, MAX_PER_GROUP) as Array<{
    number: string;
    balance_cents: number;
    client_name: string;
  }>;
  for (const i of overdueInvs) {
    push(
      'Money',
      'Urgent',
      `Invoice ${i.number} for ${i.client_name} is overdue (${formatMoney(i.balance_cents)})`,
      'accounts:invoices'
    );
  }

  // Overdue / soon bills
  const overdueBills = db
    .prepare(
      `SELECT b.bill_no, b.total_cents, c.name AS supplier_name
       FROM bills b
       JOIN contacts c ON c.id = b.supplier_id
       WHERE b.business_id = ? AND b.paid_date IS NULL AND b.due_date <> '' AND b.due_date < ?
       ORDER BY b.due_date ASC LIMIT ?`
    )
    .all(businessId, today, MAX_PER_GROUP) as Array<{
    bill_no: number;
    total_cents: number;
    supplier_name: string;
  }>;
  for (const b of overdueBills) {
    push(
      'Money',
      'Urgent',
      `Bill #${b.bill_no} from ${b.supplier_name} is overdue (${formatMoney(b.total_cents)})`,
      'accounts:bills'
    );
  }

  const soonBills = db
    .prepare(
      `SELECT b.bill_no, b.due_date, c.name AS supplier_name
       FROM bills b
       JOIN contacts c ON c.id = b.supplier_id
       WHERE b.business_id = ? AND b.paid_date IS NULL AND b.due_date >= ? AND b.due_date <= ?
       ORDER BY b.due_date ASC LIMIT ?`
    )
    .all(businessId, today, soonLimit, MAX_PER_GROUP) as Array<{
    bill_no: number;
    due_date: string;
    supplier_name: string;
  }>;
  for (const b of soonBills) {
    push(
      'Money',
      'Soon',
      `Bill #${b.bill_no} from ${b.supplier_name} is due ${formatDateAU(b.due_date)}`,
      'accounts:bills'
    );
  }

  // Tasks due / overdue
  const overdueTasks = db
    .prepare(
      `SELECT task_no, summary, kind FROM tasks
       WHERE business_id = ? AND status < 3 AND due_date IS NOT NULL AND due_date < ?
         AND (job_no IS NULL OR NOT EXISTS (
           SELECT 1 FROM jobs hj WHERE hj.job_no = tasks.job_no AND hj.status IN (6, 7)
         ))
       ORDER BY due_date ASC LIMIT ?`
    )
    .all(businessId, today, MAX_PER_GROUP) as Array<{ task_no: number; summary: string; kind?: string }>;
  for (const t of overdueTasks) {
    const label = t.kind === 'inspection' ? 'Inspection overdue' : 'Task overdue';
    push('Jobs', 'Urgent', `${label}: ${t.summary}`, 'tasks');
  }
  const todayTasks = db
    .prepare(
      `SELECT task_no, summary, kind FROM tasks
       WHERE business_id = ? AND status < 3 AND due_date = ?
         AND (job_no IS NULL OR NOT EXISTS (
           SELECT 1 FROM jobs hj WHERE hj.job_no = tasks.job_no AND hj.status IN (6, 7)
         ))
       ORDER BY task_no ASC LIMIT ?`
    )
    .all(businessId, today, MAX_PER_GROUP) as Array<{ task_no: number; summary: string; kind?: string }>;
  for (const t of todayTasks) {
    const label = t.kind === 'inspection' ? 'Inspection due today' : 'Task due today';
    push('Jobs', 'Soon', `${label}: ${t.summary}`, 'tasks');
  }

  // Jobs needing action — status filter in SQL
  const quoteJobs = db
    .prepare(
      `SELECT job_no FROM jobs WHERE business_id = ? AND status = 1 ORDER BY job_no DESC LIMIT ?`
    )
    .all(businessId, MAX_PER_GROUP) as Array<{ job_no: number }>;
  for (const j of quoteJobs) {
    push('Jobs', 'Soon', `Quote for job #${j.job_no} is waiting for approval`, 'jobs:Quoted');
  }
  const assignJobs = db
    .prepare(
      `SELECT job_no FROM jobs
       WHERE business_id = ? AND status = 2 AND assigned_contact_id IS NULL
       ORDER BY job_no DESC LIMIT ?`
    )
    .all(businessId, MAX_PER_GROUP) as Array<{ job_no: number }>;
  for (const j of assignJobs) {
    push('Jobs', 'Soon', `Job #${j.job_no} is approved and needs assigning`, 'jobs:Approved');
  }
  const finishJobs = db
    .prepare(
      `SELECT job_no FROM jobs WHERE business_id = ? AND status = 4 ORDER BY job_no DESC LIMIT ?`
    )
    .all(businessId, MAX_PER_GROUP) as Array<{ job_no: number }>;
  for (const j of finishJobs) {
    push('Jobs', 'Info', `Job #${j.job_no} is finished and ready to invoice`, 'jobs:Finished');
  }

  // Expiring employee documents — SQL only
  const expiring = db
    .prepare(
      `SELECT c.name, d.expires, li.name AS doc_type_name
       FROM contact_documents d
       JOIN contacts c ON c.id = d.contact_id
       LEFT JOIN list_items li ON li.id = d.doc_type_item_id
       WHERE c.business_id = ? AND c.type = 'Employee' AND c.archived = 0
         AND d.expires != ''
         AND julianday(d.expires) - julianday(?) <= ?
       ORDER BY d.expires ASC LIMIT ?`
    )
    .all(businessId, today, alertWindow, MAX_PER_GROUP) as Array<{
    name: string;
    expires: string;
    doc_type_name: string | null;
  }>;
  for (const ed of expiring) {
    const dl = diffDaysISO(ed.expires, today);
    const text =
      dl < 0
        ? `${ed.name}: ${ed.doc_type_name || 'Document'} expired`
        : `${ed.name}: ${ed.doc_type_name || 'Document'} expires in ${dl} days`;
    push('People', 'Urgent', text, 'contacts');
  }

  // Payslip due — per employee latest payslip (no payslip → no reminder)
  const employees = db
    .prepare(
      `SELECT id FROM contacts
       WHERE business_id = ? AND type = 'Employee' AND archived = 0`
    )
    .all(businessId) as Array<{ id: number }>;
  let soonestDue: string | null = null;
  let dueCount = 0;
  for (const emp of employees) {
    const latest = db
      .prepare(
        `SELECT period_start, period_end FROM payslips
         WHERE employee_id = ?
         ORDER BY period_end DESC, id DESC
         LIMIT 1`
      )
      .get(emp.id) as { period_start: string; period_end: string } | undefined;
    if (!latest) continue;
    const len = diffDaysISO(latest.period_end, latest.period_start) + 1;
    const due = addDaysISO(latest.period_end, len);
    const nextStart = addDaysISO(latest.period_end, 1);
    const hasNext = db
      .prepare(
        `SELECT 1 FROM payslips WHERE employee_id = ? AND period_start >= ? LIMIT 1`
      )
      .get(emp.id, nextStart);
    if (hasNext) continue;
    const daysToDue = diffDaysISO(due, today);
    if (daysToDue >= 0 && daysToDue <= payrunDays) {
      dueCount++;
      if (!soonestDue || due < soonestDue) soonestDue = due;
    }
  }
  if (dueCount > 0 && soonestDue) {
    const d = new Date(soonestDue + 'T00:00:00');
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
      d.getMonth()
    ];
    const suffix = dueCount > 1 ? ` (${dueCount} employees)` : '';
    push(
      'People',
      'Soon',
      `Payslips are due ${wd} ${d.getDate()} ${mon}${suffix}`,
      'accounts:payroll'
    );
  }

  if (includeSystem) {
    const bk = getBackupStatus(db);
    if (bk.status === 'Failed' || bk.status === 'Overdue') {
      push('System', 'Urgent', `Backup: ${bk.text}`, 'admin:backup');
    } else if (bk.status === 'Due') {
      push('System', 'Soon', `Backup: ${bk.text}`, 'admin:backup');
    } else if (bk.status === 'Off' && (settings.backup_folder || '').trim()) {
      push('System', 'Info', `Backup: ${bk.text}`, 'admin:backup');
    }
  }

  const dismissed = new Set(
    (
      db
        .prepare('SELECT key FROM dismissed_notifications WHERE business_id = ?')
        .all(businessId) as Array<{ key: string }>
    ).map((r) => r.key)
  );

  return raw.filter((n) => !dismissed.has(n.key));
}

/** Fast count for other businesses without building full notification text. */
function countNotificationsForBusiness(
  businessId: number,
  db: Database.Database
): number {
  return buildNotificationsForBusiness(businessId, false, db).length;
}

export function listNotifications(
  businessId: number,
  db: Database.Database = getDb()
): { items: NotificationItem[]; otherBusinessesCount: number } {
  const items = buildNotificationsForBusiness(businessId, true, db);
  const others = db
    .prepare('SELECT id FROM businesses WHERE id != ?')
    .all(businessId) as Array<{ id: number }>;
  let otherCount = 0;
  for (const o of others) {
    otherCount += countNotificationsForBusiness(o.id, db);
  }
  return { items, otherBusinessesCount: otherCount };
}

export function dismissNotification(
  key: string,
  businessId: number,
  db: Database.Database = getDb()
): void {
  db.prepare(
    'INSERT OR IGNORE INTO dismissed_notifications (key, business_id) VALUES (?, ?)'
  ).run(key, businessId);
}

export function dismissAllNotifications(
  businessId: number,
  db: Database.Database = getDb()
): void {
  const items = buildNotificationsForBusiness(businessId, true, db);
  const ins = db.prepare(
    'INSERT OR IGNORE INTO dismissed_notifications (key, business_id) VALUES (?, ?)'
  );
  const tx = db.transaction(() => {
    for (const item of items) {
      ins.run(item.key, businessId);
    }
  });
  tx();
}

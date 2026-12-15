import Database from 'better-sqlite3';
import { getDb } from '../db';
import { NotificationItem } from '../../shared/types';
import {
  addDaysISO,
  diffDaysISO,
  formatDateAU,
  formatMoney,
  getNextPayRunDate,
  getTodayISO,
} from '../../shared/calc';
import { getAllSettings } from './settings';
import { getBackupStatus } from './backup';
import { listContacts } from './contacts';
import { calculatePayRun } from './payroll';

export function buildNotificationsForBusiness(
  businessId: number,
  includeSystem = true,
  db: Database.Database = getDb()
): NotificationItem[] {
  const settings = getAllSettings(db);
  const today = getTodayISO();
  const soonDays = Number(settings.notify_soon_days || 7);
  const payrunDays = Number(settings.notify_payrun_days || 3);

  const raw: NotificationItem[] = [];
  const push = (
    group: NotificationItem['group'],
    level: NotificationItem['level'],
    text: string,
    target: string
  ) => {
    raw.push({ key: `${group}:${text}`, group, level, text, target });
  };

  // Invoices
  const invs = db
    .prepare(
      `SELECT i.number, i.due_date, i.is_draft, i.paid_date, i.total_cents, c.name AS client_name
       FROM invoices i
       JOIN contacts c ON c.id = i.client_id
       WHERE i.business_id = ? AND i.paid_date IS NULL`
    )
    .all(businessId) as Array<{
    number: string;
    due_date: string;
    is_draft: number;
    total_cents: number;
    client_name: string;
  }>;

  for (const i of invs) {
    if (i.is_draft) {
      push('Money', 'Info', `Draft invoice ${i.number} for ${i.client_name} is not issued yet`, 'accounts:invoices');
    } else if (i.due_date < today) {
      push(
        'Money',
        'Urgent',
        `Invoice ${i.number} for ${i.client_name} is overdue (${formatMoney(i.total_cents)})`,
        'accounts:invoices'
      );
    }
  }

  // Bills
  const bills = db
    .prepare(
      `SELECT b.bill_no, b.due_date, b.total_cents, c.name AS supplier_name
       FROM bills b
       JOIN contacts c ON c.id = b.supplier_id
       WHERE b.business_id = ? AND b.paid_date IS NULL`
    )
    .all(businessId) as Array<{
    bill_no: number;
    due_date: string;
    total_cents: number;
    supplier_name: string;
  }>;

  const soonLimit = addDaysISO(today, soonDays);
  for (const b of bills) {
    if (b.due_date < today) {
      push(
        'Money',
        'Urgent',
        `Bill #${b.bill_no} from ${b.supplier_name} is overdue (${formatMoney(b.total_cents)})`,
        'accounts:bills'
      );
    } else if (b.due_date <= soonLimit) {
      push(
        'Money',
        'Soon',
        `Bill #${b.bill_no} from ${b.supplier_name} is due ${formatDateAU(b.due_date)}`,
        'accounts:bills'
      );
    }
  }

  // Tasks
  const tasks = db
    .prepare(
      `SELECT task_no, summary, due_date FROM tasks WHERE business_id = ? AND status < 3 AND due_date IS NOT NULL`
    )
    .all(businessId) as Array<{ task_no: number; summary: string; due_date: string }>;

  for (const t of tasks) {
    if (t.due_date < today) {
      push('Jobs', 'Urgent', `Task overdue: ${t.summary}`, 'tasks');
    } else if (t.due_date === today) {
      push('Jobs', 'Soon', `Task due today: ${t.summary}`, 'tasks');
    }
  }

  // Jobs
  const jobs = db
    .prepare('SELECT job_no, status, assigned_contact_id FROM jobs WHERE business_id = ?')
    .all(businessId) as Array<{
    job_no: number;
    status: number;
    assigned_contact_id: number | null;
  }>;
  for (const j of jobs) {
    if (j.status === 1) {
      push('Jobs', 'Soon', `Quote for job #${j.job_no} is waiting for approval`, 'jobs:Quoted');
    } else if (j.status === 2 && !j.assigned_contact_id) {
      push('Jobs', 'Soon', `Job #${j.job_no} is approved and needs assigning`, 'jobs:Approved');
    } else if (j.status === 4) {
      push('Jobs', 'Info', `Job #${j.job_no} is finished and ready to invoice`, 'jobs:Finished');
    }
  }

  // Employee expiring documents
  const employees = listContacts(businessId, 'Employee', false, db);
  for (const emp of employees) {
    if (emp.docs_expiring && emp.expiring_text) {
      push('People', 'Urgent', `${emp.name}: ${emp.expiring_text}`, `contact:${emp.id}`);
    }
  }

  // Pay run due & PAYG fallback alerts
  if (employees.length > 0) {
    const nextRun = getNextPayRunDate(
      today,
      settings.pay_cycle_anchor || '2026-11-24',
      Number(settings.pay_cycle_days || 14),
      Number(settings.date_paid_offset_days ?? 4)
    );
    const daysToPayRun = diffDaysISO(nextRun.datePaid, today);
    const existingSlips = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM payslips WHERE business_id = ? AND period_start = ? AND period_end = ?'
        )
        .get(businessId, nextRun.periodStart, nextRun.periodEnd) as { c: number }
    ).c;

    if (daysToPayRun >= 0 && daysToPayRun <= payrunDays && existingSlips === 0) {
      const d = new Date(nextRun.datePaid + 'T00:00:00');
      const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
        d.getMonth()
      ];
      push('People', 'Soon', `Pay run is due ${wd} ${d.getDate()} ${mon}`, 'accounts:payroll');
    }

    const payRun = calculatePayRun(businessId, db);
    if (payRun.totals.fallback_count > 0) {
      push(
        'People',
        'Soon',
        `PAYG tax table is not set for ${payRun.totals.fallback_count} employee(s)`,
        'accounts:payroll'
      );
    }
  }

  // System alerts (only when backup is configured or failed/overdue)
  if (includeSystem) {
    const bk = getBackupStatus(db);
    if (bk.status === 'Failed' || bk.status === 'Overdue') {
      push('System', 'Urgent', `Backup: ${bk.text}`, 'admin:backup');
    } else if (bk.status === 'Due') {
      push('System', 'Soon', `Backup: ${bk.text}`, 'admin:backup');
    } else if (bk.status === 'Off' && (settings.backup_folder || '').trim()) {
      push('System', 'Info', `Backup: ${bk.text}`, 'admin:backup');
    }
    if ((settings.backup_folder || '').trim() && !bk.driveLinked) {
      push('System', 'Soon', 'Google Drive backup link is not set', 'admin:backup');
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
    otherCount += buildNotificationsForBusiness(o.id, false, db).length;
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

import Database from 'better-sqlite3';
import { getDb } from '../db';
import { LeaveEntry } from '../../shared/types';
import { countWorkingDays } from '../../shared/calc';
import { listPublicHolidays } from './holidays';
import { loadStoredPayrollSettings } from './payrollConfig';
import { resolvePayrollSettings } from '../../shared/payrollValidation';
import { addAudit } from './audit';

export function listLeaveEntries(
  businessId: number,
  db: Database.Database = getDb()
): LeaveEntry[] {
  const rows = db
    .prepare(
      `SELECT le.*, c.name AS employee_name, ep.employee_no AS employee_no, li.name AS leave_type_name, li.meta_json
       FROM leave_entries le
       JOIN contacts c ON c.id = le.contact_id
       LEFT JOIN employee_profiles ep ON ep.contact_id = le.contact_id
       JOIN list_items li ON li.id = le.leave_type_item_id
       WHERE c.business_id = ?
       ORDER BY le.first_day DESC, le.id DESC`
    )
    .all(businessId) as Array<LeaveEntry & { meta_json: string }>;

  return rows.map((r) => {
    let paid = true;
    try {
      const m = JSON.parse(r.meta_json || '{}');
      paid = m.paid !== false;
    } catch {
      // ignore
    }
    return {
      id: r.id,
      contact_id: r.contact_id,
      employee_name: r.employee_name,
      employee_no: r.employee_no ? String(r.employee_no) : '',
      leave_type_item_id: r.leave_type_item_id,
      leave_type_name: r.leave_type_name,
      paid,
      first_day: r.first_day,
      last_day: r.last_day,
      working_days: r.working_days,
      hours: r.hours,
      notes: r.notes,
    };
  });
}

export function previewLeaveWorkingDays(
  firstDay: string,
  lastDay: string,
  db: Database.Database = getDb()
): { working_days: number; hours: number } {
  if (!firstDay || !lastDay || lastDay < firstDay) return { working_days: 0, hours: 0 };
  const resolved = resolvePayrollSettings(loadStoredPayrollSettings(db));
  if (!resolved) return { working_days: 0, hours: 0 };
  const holidays = new Set(listPublicHolidays(db).map((h) => h.date));
  const days = countWorkingDays(
    firstDay,
    lastDay,
    resolved.working_days,
    resolved.leave_excludes_holidays,
    holidays
  );
  const hours = Number((days * resolved.hours_per_day).toFixed(2));
  return { working_days: days, hours };
}

export function recordLeave(
  input: {
    contact_id: number;
    leave_type_item_id: number;
    first_day: string;
    last_day: string;
    notes?: string;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; entry?: LeaveEntry } {
  if (!input.first_day) return { ok: false, error: 'Choose the first day' };
  const lastDay = input.last_day || input.first_day;
  if (lastDay < input.first_day) {
    return { ok: false, error: 'Last day cannot be before the first day' };
  }

  const { working_days, hours } = previewLeaveWorkingDays(input.first_day, lastDay, db);
  if (working_days <= 0) {
    return { ok: false, error: 'No working days in that range' };
  }

  const contact = db
    .prepare('SELECT id, name, business_id FROM contacts WHERE id = ?')
    .get(input.contact_id) as { id: number; name: string; business_id: number } | undefined;
  const lt = db
    .prepare('SELECT name FROM list_items WHERE id = ?')
    .get(input.leave_type_item_id) as { name: string } | undefined;

  const res = db
    .prepare(
      `INSERT INTO leave_entries (contact_id, leave_type_item_id, first_day, last_day, working_days, hours, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.contact_id,
      input.leave_type_item_id,
      input.first_day,
      lastDay,
      working_days,
      hours,
      input.notes || ''
    );

  if (contact && lt) {
    addAudit(
      `Admin recorded ${lt.name.toLowerCase()}: ${contact.name}, ${working_days} days`,
      contact.business_id,
      db
    );
  }
  const list = listLeaveEntries(contact?.business_id || 1, db);
  return { ok: true, entry: list.find((l) => l.id === Number(res.lastInsertRowid)) };
}

export function cancelLeave(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const entry = db
    .prepare(
      `SELECT le.*, c.name AS employee_name, c.business_id
       FROM leave_entries le
       JOIN contacts c ON c.id = le.contact_id
       WHERE le.id = ?`
    )
    .get(id) as (LeaveEntry & { business_id: number }) | undefined;
  if (!entry) return { ok: false, error: 'Leave entry not found' };

  // Block cancelling once any of its days is on a saved payslip
  const overlappingPayslip = db
    .prepare(
      `SELECT id FROM payslips
       WHERE employee_id = ? AND period_start <= ? AND period_end >= ?
       LIMIT 1`
    )
    .get(entry.contact_id, entry.last_day, entry.first_day);
  if (overlappingPayslip) {
    return { ok: false, error: 'This leave is already on a saved payslip.' };
  }

  db.prepare('DELETE FROM leave_entries WHERE id = ?').run(id);
  addAudit(`Admin cancelled leave for ${entry.employee_name}`, entry.business_id, db);
  return { ok: true };
}

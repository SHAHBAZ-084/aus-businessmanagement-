import Database from 'better-sqlite3';
import { getDb } from '../db';
import { LeaveEntry } from '../../shared/types';
import { countWorkingDays } from '../../shared/calc';
import { listPublicHolidays } from './holidays';
import { loadStoredPayrollSettings } from './payrollConfig';
import { resolvePayrollSettings } from '../../shared/payrollValidation';
import { addAudit } from './audit';
import { computeEmployeeLeaveBalances } from './contacts';
import { leaveTypeMeta } from '../../shared/payrollSettings';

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

export function findOverlappingLeave(
  contactId: number,
  firstDay: string,
  lastDay: string,
  db: Database.Database = getDb(),
  excludeId?: number
): { id: number; first_day: string; last_day: string } | null {
  const row = (
    excludeId
      ? db.prepare(
          `SELECT id, first_day, last_day FROM leave_entries
           WHERE contact_id = ? AND first_day <= ? AND last_day >= ? AND id != ?
           LIMIT 1`
        )
      : db.prepare(
          `SELECT id, first_day, last_day FROM leave_entries
           WHERE contact_id = ? AND first_day <= ? AND last_day >= ?
           LIMIT 1`
        )
  ).get(...(excludeId ? [contactId, lastDay, firstDay, excludeId] : [contactId, lastDay, firstDay])) as
    | { id: number; first_day: string; last_day: string }
    | undefined;
  return row || null;
}

export function recordLeave(
  input: {
    contact_id: number;
    leave_type_item_id: number;
    first_day: string;
    last_day: string;
    notes?: string;
    confirm_low_balance?: boolean;
  },
  db: Database.Database = getDb()
): {
  ok: boolean;
  error?: string;
  entry?: LeaveEntry;
  needs_confirm?: boolean;
  warnings?: string[];
} {
  if (!input.first_day) return { ok: false, error: 'Choose the first day' };
  if (!input.last_day) return { ok: false, error: 'Choose the period ending' };
  const lastDay = input.last_day;
  if (lastDay < input.first_day) {
    return { ok: false, error: 'Period ending cannot be before the first day' };
  }

  const overlap = findOverlappingLeave(input.contact_id, input.first_day, lastDay, db);
  if (overlap) {
    return {
      ok: false,
      error: `Leave dates overlap existing leave (${overlap.first_day} – ${overlap.last_day}).`,
    };
  }

  const { working_days, hours } = previewLeaveWorkingDays(input.first_day, lastDay, db);
  if (working_days <= 0) {
    return { ok: false, error: 'No working days in that range' };
  }

  const contact = db
    .prepare('SELECT id, name, business_id FROM contacts WHERE id = ?')
    .get(input.contact_id) as { id: number; name: string; business_id: number } | undefined;
  const ltRow = db
    .prepare('SELECT name, meta_json FROM list_items WHERE id = ?')
    .get(input.leave_type_item_id) as { name: string; meta_json: string } | undefined;
  const ltMeta = leaveTypeMeta(JSON.parse(ltRow?.meta_json || '{}'));
  const warnings: string[] = [];
  if (ltMeta.has_balance) {
    const balances = computeEmployeeLeaveBalances(input.contact_id, db);
    const bal = balances.find((b) => b.leave_type_item_id === input.leave_type_item_id);
    const booked = (
      db
        .prepare(
          `SELECT COALESCE(SUM(hours), 0) AS h FROM leave_entries
           WHERE contact_id = ? AND leave_type_item_id = ?`
        )
        .get(input.contact_id, input.leave_type_item_id) as { h: number }
    ).h;
    const available = (bal?.balance_hours ?? 0) - booked;
    if (available + 0.009 < hours) {
      warnings.push(
        `Low balance: ${available.toFixed(2)} h available before this leave; you are booking ${hours.toFixed(2)} h.`
      );
    }
  }
  if (warnings.length && !input.confirm_low_balance) {
    return { ok: false, needs_confirm: true, warnings, error: warnings.join(' ') };
  }

  const lt = ltRow;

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

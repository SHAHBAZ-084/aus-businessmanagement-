import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import { findOverlappingLeave, recordLeave } from '../src/main/services/leave';

describe('leave record', () => {
  const ctx = createTestDb('leave-record');
  let employeeId = 0;
  let leaveTypeId = 0;

  beforeAll(() => {
    const seeded = seedPayrollConfig(ctx.db);
    const lt = ctx.db
      .prepare(`SELECT id FROM list_items WHERE list_key = 'leave_types' LIMIT 1`)
      .get() as { id: number };
    leaveTypeId = lt.id;
    const c = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMPLV1', 1, 'Employee', 'Leave Emp', 'Leave', 'Emp')`
      )
      .run();
    employeeId = Number(c.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours, start_date)
         VALUES (?, 'LV1', ?, 3000, 76, '2026-01-01')`
      )
      .run(employeeId, seeded.payTypeId);
    ctx.db
      .prepare(
        `INSERT INTO leave_openings (employee_id, leave_type_item_id, hours) VALUES (?, ?, 8)`
      )
      .run(employeeId, leaveTypeId);
    ctx.db
      .prepare(
        `UPDATE leave_openings SET hours = 200 WHERE employee_id = ? AND leave_type_item_id = ?`
      )
      .run(employeeId, leaveTypeId);
  });

  afterAll(() => ctx.close());

  it('requires period ending', () => {
    const res = recordLeave(
      {
        contact_id: employeeId,
        leave_type_item_id: leaveTypeId,
        first_day: '2026-12-01',
        last_day: '',
      },
      ctx.db
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/period ending/i);
  });

  it('blocks overlapping leave', () => {
    const ok = recordLeave(
      {
        contact_id: employeeId,
        leave_type_item_id: leaveTypeId,
        first_day: '2026-12-08',
        last_day: '2026-12-10',
      },
      ctx.db
    );
    expect(ok.ok).toBe(true);
    const overlap = findOverlappingLeave(employeeId, '2026-12-09', '2026-12-09', ctx.db);
    expect(overlap).toBeTruthy();
    const blocked = recordLeave(
      {
        contact_id: employeeId,
        leave_type_item_id: leaveTypeId,
        first_day: '2026-12-09',
        last_day: '2026-12-12',
      },
      ctx.db
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/overlap/i);
  });

  it('warns on low balance until confirmed', () => {
    ctx.db.prepare('DELETE FROM leave_entries WHERE contact_id = ?').run(employeeId);
    ctx.db
      .prepare(
        `UPDATE leave_openings SET hours = 8 WHERE employee_id = ? AND leave_type_item_id = ?`
      )
      .run(employeeId, leaveTypeId);
    const res = recordLeave(
      {
        contact_id: employeeId,
        leave_type_item_id: leaveTypeId,
        first_day: '2026-12-15',
        last_day: '2026-12-19',
      },
      ctx.db
    );
    expect(res.ok).toBe(false);
    expect(res.needs_confirm).toBe(true);
    expect(res.warnings?.some((w) => /Low balance/i.test(w))).toBe(true);
    const ok = recordLeave(
      {
        contact_id: employeeId,
        leave_type_item_id: leaveTypeId,
        first_day: '2026-12-15',
        last_day: '2026-12-19',
        confirm_low_balance: true,
      },
      ctx.db
    );
    expect(ok.ok).toBe(true);
  });
});
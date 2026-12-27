import Database from 'better-sqlite3';
import { getDb } from '../db';
import { ListItem } from '../../shared/types';
import { addAudit } from './audit';
import { listItemsByKey, normalizeListName } from './lists';

export const PAYROLL_LIST_KEYS = new Set(['pay_types', 'pay_items', 'leave_types']);

function assertPayrollKey(listKey: string): void {
  if (!PAYROLL_LIST_KEYS.has(listKey)) {
    throw new Error('Invalid payroll list');
  }
}

export function listPayrollCatalog(
  listKey: string,
  db: Database.Database = getDb()
): ListItem[] {
  assertPayrollKey(listKey);
  return listItemsByKey(listKey, true, db);
}

export type PayrollListSaveInput = {
  id?: number;
  list_key: string;
  name: string;
  sort?: number;
  active?: number;
  meta?: Record<string, unknown>;
};

function payrollItemInUse(item: ListItem, db: Database.Database): boolean {
  if (item.list_key === 'pay_types') {
    const row = db
      .prepare('SELECT contact_id FROM employee_profiles WHERE pay_type_item_id = ? LIMIT 1')
      .get(item.id);
    return Boolean(row);
  }
  if (item.list_key === 'pay_items') {
    const slips = db
      .prepare('SELECT lines_json FROM payslips LIMIT 2000')
      .all() as Array<{ lines_json: string }>;
    for (const s of slips) {
      try {
        const lines = JSON.parse(s.lines_json || '[]') as Array<{ pay_item_id: number }>;
        if (lines.some((l) => l.pay_item_id === item.id)) return true;
      } catch {
        // ignore
      }
    }
    return false;
  }
  const leaveRow = db
    .prepare(
      'SELECT id FROM leave_entries WHERE leave_type_item_id = ? LIMIT 1'
    )
    .get(item.id);
  if (leaveRow) return true;
  const openRow = db
    .prepare('SELECT employee_id FROM leave_openings WHERE leave_type_item_id = ? LIMIT 1')
    .get(item.id);
  if (openRow) return true;
  const slips = db.prepare('SELECT leave_json FROM payslips LIMIT 2000').all() as Array<{
    leave_json: string;
  }>;
  for (const s of slips) {
    try {
      const rows = JSON.parse(s.leave_json || '[]') as Array<{ leave_type_item_id: number }>;
      if (rows.some((r) => r.leave_type_item_id === item.id)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function savePayrollListItem(
  input: PayrollListSaveInput,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; item?: ListItem } {
  try {
    assertPayrollKey(input.list_key);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const name = normalizeListName(input.name);
  if (!name) return { ok: false, error: 'Type a name' };
  const metaJson = JSON.stringify(input.meta || {});
  const active = input.active === 0 ? 0 : 1;

  if (input.id) {
    const existing = db
      .prepare('SELECT * FROM list_items WHERE id = ? AND list_key = ?')
      .get(input.id, input.list_key) as ListItem | undefined;
    if (!existing) return { ok: false, error: 'Entry not found' };
    const sort = input.sort ?? existing.sort;
    db.prepare(
      'UPDATE list_items SET name = ?, sort = ?, active = ?, meta_json = ? WHERE id = ?'
    ).run(name, sort, active, metaJson, input.id);
    addAudit(`Admin updated ${input.list_key} ${name}`, null, db);
    const item = listPayrollCatalog(input.list_key, db).find((r) => r.id === input.id);
    return { ok: true, item };
  }

  const maxSort = db
    .prepare('SELECT COALESCE(MAX(sort), 0) AS sort FROM list_items WHERE list_key = ?')
    .get(input.list_key) as { sort: number };
  const sort = input.sort ?? Number(maxSort.sort || 0) + 1;
  const res = db
    .prepare(
      `INSERT INTO list_items (list_key, name, active, sort, meta_json)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(input.list_key, name, active, sort, metaJson);
  const id = Number(res.lastInsertRowid);
  addAudit(`Admin added ${input.list_key} ${name}`, null, db);
  const item = listPayrollCatalog(input.list_key, db).find((r) => r.id === id);
  return { ok: true, item };
}

export function removePayrollListItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; inUse?: boolean } {
  const item = db.prepare('SELECT * FROM list_items WHERE id = ?').get(id) as ListItem | undefined;
  if (!item || !PAYROLL_LIST_KEYS.has(item.list_key)) {
    return { ok: false, error: 'Entry not found' };
  }
  if (payrollItemInUse(item, db)) {
    return {
      ok: false,
      inUse: true,
      error: 'This entry is used on records. Deactivate it instead.',
    };
  }
  db.prepare('DELETE FROM list_items WHERE id = ?').run(id);
  addAudit(`Admin removed ${item.list_key} ${item.name}`, null, db);
  return { ok: true };
}

export function hidePayrollListItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const item = db.prepare('SELECT * FROM list_items WHERE id = ?').get(id) as ListItem | undefined;
  if (!item || !PAYROLL_LIST_KEYS.has(item.list_key)) {
    return { ok: false, error: 'Entry not found' };
  }
  db.prepare('UPDATE list_items SET active = 0 WHERE id = ?').run(id);
  addAudit(`Admin deactivated ${item.list_key} ${item.name}`, null, db);
  return { ok: true };
}

export function restorePayrollListItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const item = db.prepare('SELECT * FROM list_items WHERE id = ?').get(id) as ListItem | undefined;
  if (!item || !PAYROLL_LIST_KEYS.has(item.list_key)) {
    return { ok: false, error: 'Entry not found' };
  }
  db.prepare('UPDATE list_items SET active = 1 WHERE id = ?').run(id);
  addAudit(`Admin restored ${item.list_key} ${item.name}`, null, db);
  return { ok: true };
}
import Database from 'better-sqlite3';
import { getDb } from '../db';
import { ListItem } from '../../shared/types';
import { addAudit } from './audit';

export function listItemsByKey(
  listKey?: string,
  includeInactive = true,
  db: Database.Database = getDb()
): ListItem[] {
  const rows = listKey
    ? (db
        .prepare(
          `SELECT * FROM list_items WHERE list_key = ? ${
            includeInactive ? '' : 'AND active = 1'
          } ORDER BY sort ASC, id ASC`
        )
        .all(listKey) as ListItem[])
    : (db
        .prepare(
          `SELECT * FROM list_items ${
            includeInactive ? '' : 'WHERE active = 1'
          } ORDER BY list_key ASC, sort ASC, id ASC`
        )
        .all() as ListItem[]);
  return rows.map((r) => ({
    ...r,
    meta: safeParseJson(r.meta_json),
  }));
}

function safeParseJson(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
}

export function saveListItem(
  input: {
    id?: number;
    list_key: string;
    name: string;
    active?: number;
    meta?: Record<string, unknown>;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; item?: ListItem } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type a name' };
  const metaJson = JSON.stringify(input.meta || {});

  if (input.id) {
    db.prepare(
      `UPDATE list_items SET name = ?, active = COALESCE(?, active), meta_json = ? WHERE id = ?`
    ).run(name, input.active ?? null, metaJson, input.id);
    addAudit(`Admin updated list item ${name} (${input.list_key})`, null, db);
    const row = db.prepare('SELECT * FROM list_items WHERE id = ?').get(input.id) as ListItem;
    return { ok: true, item: { ...row, meta: safeParseJson(row.meta_json) } };
  }

  const maxSort = (
    db
      .prepare('SELECT COALESCE(MAX(sort), 0) as m FROM list_items WHERE list_key = ?')
      .get(input.list_key) as { m: number }
  ).m;
  const res = db
    .prepare(
      'INSERT INTO list_items (list_key, name, active, sort, meta_json) VALUES (?, ?, ?, ?, ?)'
    )
    .run(input.list_key, name, input.active ?? 1, maxSort + 1, metaJson);
  const newId = Number(res.lastInsertRowid);
  addAudit(`Admin added list item ${name} (${input.list_key})`, null, db);
  const row = db.prepare('SELECT * FROM list_items WHERE id = ?').get(newId) as ListItem;
  return { ok: true, item: { ...row, meta: safeParseJson(row.meta_json) } };
}

export function isListItemUsed(id: number, db: Database.Database = getDb()): boolean {
  const checks = [
    'SELECT COUNT(*) as c FROM contacts WHERE trade_item_id = ?',
    'SELECT COUNT(*) as c FROM contact_documents WHERE doc_type_item_id = ?',
    'SELECT COUNT(*) as c FROM employee_profiles WHERE role_item_id = ? OR pay_type_item_id = ?',
    'SELECT COUNT(*) as c FROM leave_entries WHERE leave_type_item_id = ?',
    'SELECT COUNT(*) as c FROM leave_openings WHERE leave_type_item_id = ?',
  ];
  for (const sql of checks) {
    const paramCount = (sql.match(/\?/g) || []).length;
    const params = Array(paramCount).fill(id);
    const row = db.prepare(sql).get(...params) as { c: number };
    if (row.c > 0) return true;
  }
  // Check JSON label_item_ids on contacts
  const contacts = db.prepare('SELECT label_item_ids FROM contacts').all() as Array<{
    label_item_ids: string;
  }>;
  for (const c of contacts) {
    try {
      const arr = JSON.parse(c.label_item_ids || '[]');
      if (Array.isArray(arr) && arr.includes(id)) return true;
    } catch {
      // ignore
    }
  }
  // Check payslip lines_json and leave_json
  const payslips = db.prepare('SELECT lines_json, leave_json FROM payslips').all() as Array<{
    lines_json: string;
    leave_json: string;
  }>;
  for (const p of payslips) {
    try {
      const lines = JSON.parse(p.lines_json || '[]');
      if (Array.isArray(lines) && lines.some((l) => l.pay_item_id === id)) return true;
      const leaves = JSON.parse(p.leave_json || '[]');
      if (Array.isArray(leaves) && leaves.some((l) => l.leave_type_item_id === id)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function toggleListItemActive(
  id: number,
  active: boolean,
  db: Database.Database = getDb()
): { ok: boolean } {
  db.prepare('UPDATE list_items SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  const row = db.prepare('SELECT name, list_key FROM list_items WHERE id = ?').get(id) as
    | { name: string; list_key: string }
    | undefined;
  if (row) {
    addAudit(
      `Admin marked ${row.name} (${row.list_key}) ${active ? 'active' : 'inactive'}`,
      null,
      db
    );
  }
  return { ok: true };
}

export function deleteListItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  if (isListItemUsed(id, db)) {
    return {
      ok: false,
      error: 'This list item is used by a contact, job or payslip and cannot be deleted. Make it inactive instead.',
    };
  }
  const row = db.prepare('SELECT name, list_key FROM list_items WHERE id = ?').get(id) as
    | { name: string; list_key: string }
    | undefined;
  db.prepare('DELETE FROM list_items WHERE id = ?').run(id);
  if (row) addAudit(`Admin deleted list item ${row.name} (${row.list_key})`, null, db);
  return { ok: true };
}

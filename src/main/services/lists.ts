import Database from 'better-sqlite3';
import { getDb } from '../db';
import { ListItem } from '../../shared/types';
import { addAudit } from './audit';

const MANAGED_LIST_KEYS = new Set(['roles', 'trades']);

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

export function normalizeListName(name: string): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function assertManagedKey(listKey: string): void {
  if (!MANAGED_LIST_KEYS.has(listKey)) {
    throw new Error('Only roles and trades can be managed here');
  }
}

function findNameClash(
  listKey: string,
  name: string,
  excludeId: number,
  db: Database.Database
): boolean {
  const wanted = normalizeListName(name).toLowerCase();
  const rows = db
    .prepare('SELECT id, name FROM list_items WHERE list_key = ?')
    .all(listKey) as Array<{ id: number; name: string }>;
  return rows.some(
    (row) => row.id !== excludeId && normalizeListName(row.name).toLowerCase() === wanted
  );
}

function replaceExactName(value: unknown, oldName: string, newName: string): unknown {
  if (typeof value === 'string') return value === oldName ? newName : value;
  if (Array.isArray(value)) return value.map((item) => replaceExactName(item, oldName, newName));
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      next[key] = replaceExactName(item, oldName, newName);
    }
    return next;
  }
  return value;
}

function rewriteJsonColumn(raw: string, oldName: string, newName: string): string {
  try {
    return JSON.stringify(replaceExactName(JSON.parse(raw || 'null'), oldName, newName));
  } catch {
    return raw;
  }
}

function updateJobTemplatesUsingName(
  oldName: string,
  newName: string,
  db: Database.Database
): void {
  const rows = db
    .prepare(
      `SELECT id, job_type, payload_json, custom_fields_json, checklist_json
       FROM preset_templates WHERE kind = 'job'`
    )
    .all() as Array<{
    id: number;
    job_type: string;
    payload_json: string;
    custom_fields_json: string;
    checklist_json: string;
  }>;
  const update = db.prepare(
    `UPDATE preset_templates
     SET job_type = ?, payload_json = ?, custom_fields_json = ?, checklist_json = ?
     WHERE id = ?`
  );
  for (const row of rows) {
    const jobType = row.job_type === oldName ? newName : row.job_type;
    const payload = rewriteJsonColumn(row.payload_json, oldName, newName);
    const fields = rewriteJsonColumn(row.custom_fields_json, oldName, newName);
    const checklist = rewriteJsonColumn(row.checklist_json, oldName, newName);
    if (
      jobType !== row.job_type ||
      payload !== row.payload_json ||
      fields !== row.custom_fields_json ||
      checklist !== row.checklist_json
    ) {
      update.run(jobType, payload, fields, checklist, row.id);
    }
  }
}

export function listManagedItems(
  listKey: string,
  db: Database.Database = getDb()
): ListItem[] {
  assertManagedKey(listKey);
  return listItemsByKey(listKey, true, db);
}

export function saveManagedItem(
  input: { id?: number; list_key: string; name: string },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; item?: ListItem } {
  try {
    assertManagedKey(input.list_key);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const name = normalizeListName(input.name);
  if (!name) return { ok: false, error: 'Type a name' };
  if (findNameClash(input.list_key, name, input.id || 0, db)) {
    return { ok: false, error: 'That name is already used' };
  }

  if (input.id) {
    const existing = db
      .prepare('SELECT * FROM list_items WHERE id = ? AND list_key = ?')
      .get(input.id, input.list_key) as ListItem | undefined;
    if (!existing) return { ok: false, error: 'Entry not found' };
    const oldName = existing.name;
    db.transaction(() => {
      db.prepare('UPDATE list_items SET name = ? WHERE id = ?').run(name, input.id);
      if (oldName !== name) updateJobTemplatesUsingName(oldName, name, db);
      addAudit(`Admin renamed ${input.list_key.slice(0, -1)} ${oldName} to ${name}`, null, db);
    })();
    const item = listItemsByKey(input.list_key, true, db).find((row) => row.id === input.id);
    return { ok: true, item };
  }

  const maxSort = db
    .prepare('SELECT COALESCE(MAX(sort), 0) AS sort FROM list_items WHERE list_key = ?')
    .get(input.list_key) as { sort: number };
  const res = db
    .prepare(
      `INSERT INTO list_items (list_key, name, active, sort, meta_json)
       VALUES (?, ?, 1, ?, '{}')`
    )
    .run(input.list_key, name, Number(maxSort.sort || 0) + 1);
  const id = Number(res.lastInsertRowid);
  addAudit(`Admin added ${input.list_key.slice(0, -1)} ${name}`, null, db);
  const item = listItemsByKey(input.list_key, true, db).find((row) => row.id === id);
  return { ok: true, item };
}

function managedItemInUse(item: ListItem, db: Database.Database): boolean {
  if (item.list_key === 'roles') {
    const row = db
      .prepare('SELECT contact_id FROM employee_profiles WHERE role_item_id = ? LIMIT 1')
      .get(item.id) as { contact_id: number } | undefined;
    return Boolean(row);
  }
  const row = db
    .prepare('SELECT id FROM contacts WHERE trade_item_id = ? LIMIT 1')
    .get(item.id) as { id: number } | undefined;
  return Boolean(row);
}

function loadManagedItem(id: number, db: Database.Database): ListItem | undefined {
  const item = db.prepare('SELECT * FROM list_items WHERE id = ?').get(id) as ListItem | undefined;
  if (!item || !MANAGED_LIST_KEYS.has(item.list_key)) return undefined;
  return item;
}

export function removeManagedItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; inUse?: boolean } {
  const item = loadManagedItem(id, db);
  if (!item) return { ok: false, error: 'Entry not found' };
  if (managedItemInUse(item, db)) {
    return {
      ok: false,
      inUse: true,
      error: 'This entry is used by existing contacts. Hide it instead.',
    };
  }
  try {
    db.prepare('DELETE FROM list_items WHERE id = ?').run(id);
  } catch {
    return {
      ok: false,
      inUse: true,
      error: 'This entry is used by existing contacts. Hide it instead.',
    };
  }
  addAudit(`Admin removed ${item.list_key.slice(0, -1)} ${item.name}`, null, db);
  return { ok: true };
}

export function hideManagedItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const item = loadManagedItem(id, db);
  if (!item) return { ok: false, error: 'Entry not found' };
  db.prepare('UPDATE list_items SET active = 0 WHERE id = ?').run(id);
  addAudit(`Admin hid ${item.list_key.slice(0, -1)} ${item.name}`, null, db);
  return { ok: true };
}

export function restoreManagedItem(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const item = loadManagedItem(id, db);
  if (!item) return { ok: false, error: 'Entry not found' };
  db.prepare('UPDATE list_items SET active = 1 WHERE id = ?').run(id);
  addAudit(`Admin restored ${item.list_key.slice(0, -1)} ${item.name}`, null, db);
  return { ok: true };
}

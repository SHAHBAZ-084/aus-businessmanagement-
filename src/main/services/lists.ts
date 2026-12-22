import Database from 'better-sqlite3';
import { getDb } from '../db';
import { ListItem } from '../../shared/types';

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

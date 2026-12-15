import Database from 'better-sqlite3';
import { getDb } from '../db';
import { AuditEntry } from '../../shared/types';
import {
  clampLimit,
  decodeCursor,
  encodeCursor,
  MAX_PAGE_SIZE,
  PageQuery,
  PageResult,
} from '../../shared/paging';
import { nextCounter } from './settings';

export function addAudit(
  text: string,
  businessId: number | null = null,
  db: Database.Database = getDb()
): AuditEntry {
  const auditNo = nextCounter('next_audit_no', db);
  const at = new Date().toISOString();
  db.prepare(
    'INSERT INTO audit_log (audit_no, at, business_id, text) VALUES (?, ?, ?, ?)'
  ).run(auditNo, at, businessId, text);
  return { audit_no: auditNo, at, business_id: businessId, text };
}

export function listAudit(db: Database.Database = getDb()): AuditEntry[] {
  return listAuditPage({}, db).rows;
}

export function listAuditPage(
  query: PageQuery = {},
  db: Database.Database = getDb()
): PageResult<AuditEntry> {
  const limit = clampLimit(query.limit ?? MAX_PAGE_SIZE);
  const cursor = decodeCursor(query.cursor);
  const params: unknown[] = [];
  let sql = `SELECT audit_no, at, business_id, text FROM audit_log`;
  if (cursor && cursor[0] != null) {
    sql += ` WHERE audit_no < ?`;
    params.push(Number(cursor[0]));
  }
  sql += ` ORDER BY audit_no DESC LIMIT ?`;
  params.push(limit + 1);

  const rows = db.prepare(sql).all(...params) as AuditEntry[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    rows: page,
    nextCursor:
      hasMore && page.length ? encodeCursor([page[page.length - 1].audit_no]) : null,
  };
}

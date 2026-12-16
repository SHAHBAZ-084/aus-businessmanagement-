import Database from 'better-sqlite3';
import { getDb } from '../db';
import { AuditEntry } from '../../shared/types';
import {
  clampLimit,
  decodeCursor,
  encodeCursor,
  PageQuery,
  PageResult,
} from '../../shared/paging';
import { nextCounter } from './settings';

export function addAudit(
  text: string,
  businessId: number | null = null,
  db: Database.Database = getDb(),
  contactId: number | null = null
): AuditEntry {
  const auditNo = nextCounter('next_audit_no', db);
  const at = new Date().toISOString();
  db.prepare(
    'INSERT INTO audit_log (audit_no, at, business_id, text, contact_id) VALUES (?, ?, ?, ?, ?)'
  ).run(auditNo, at, businessId, text, contactId);
  return {
    audit_no: auditNo,
    at,
    business_id: businessId,
    text,
    contact_id: contactId,
  };
}

export function listAuditPage(
  query: PageQuery & { q?: string; contactId?: number; businessId?: number } = {},
  db: Database.Database = getDb()
): PageResult<AuditEntry> {
  const limit = clampLimit(query.limit);
  const cursor = decodeCursor(query.cursor);
  const params: unknown[] = [];
  const where: string[] = [];
  let sql = `SELECT audit_no, at, business_id, text, contact_id FROM audit_log`;
  if (query.contactId != null) {
    // Prefer contact_id; also match legacy rows that only mention the name in text
    const name = (
      db.prepare('SELECT name FROM contacts WHERE id = ?').get(Number(query.contactId)) as
        | { name: string }
        | undefined
    )?.name;
    if (name) {
      where.push(`(contact_id = ? OR (contact_id IS NULL AND instr(text, ?) > 0))`);
      params.push(Number(query.contactId), name);
    } else {
      where.push('contact_id = ?');
      params.push(Number(query.contactId));
    }
  }
  if (query.businessId != null) {
    where.push('business_id = ?');
    params.push(Number(query.businessId));
  }
  if (query.q && String(query.q).trim()) {
    where.push('instr(lower(text), lower(?)) > 0');
    params.push(String(query.q).trim());
  }
  if (cursor && cursor[0] != null) {
    where.push('audit_no < ?');
    params.push(Number(cursor[0]));
  }
  if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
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

/** Stream all matching audit rows for CSV export (chunked). */
export function* iterateAuditRows(
  query: { q?: string; businessId?: number } = {},
  chunkSize = 500,
  db: Database.Database = getDb()
): Generator<AuditEntry[], void, unknown> {
  let cursor: string | null = null;
  for (;;) {
    const page = listAuditPage({ ...query, limit: chunkSize, cursor }, db);
    if (!page.rows.length) return;
    yield page.rows;
    if (!page.nextCursor) return;
    cursor = page.nextCursor;
  }
}

export function exportAuditCsv(
  query: { q?: string; businessId?: number } = {},
  db: Database.Database = getDb()
): string {
  const esc = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
  const lines = ['audit_no,at,business_id,text'];
  for (const chunk of iterateAuditRows(query, 500, db)) {
    for (const r of chunk) {
      lines.push(
        [r.audit_no, esc(r.at), r.business_id ?? '', esc(r.text)].join(',')
      );
    }
  }
  return lines.join('\n');
}

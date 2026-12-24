import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getDataDir } from '../db';
import { AuditEntry } from '../../shared/types';
import {
  decodeCursor,
  encodeCursor,
  offsetPageResult,
  PageQuery,
  PageResult,
  resolveTablePage,
} from '../../shared/paging';
import { nextCounter } from './settings';
import { escapeCsvCell } from '../../shared/csv';
import { formatDateTimeAU } from '../../shared/calc';

function sha256Hex(s: string): string {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

function auditRowPayload(
  prevHash: string,
  at: string,
  businessId: number | null,
  text: string
): string {
  return `${prevHash}|${at}|${businessId ?? ''}|${text}`;
}

export function addAudit(
  text: string,
  businessId: number | null = null,
  db: Database.Database = getDb(),
  contactId: number | null = null
): AuditEntry {
  const auditNo = nextCounter('next_audit_no', db);
  const at = new Date().toISOString();
  const cols = db.prepare(`PRAGMA table_info(audit_log)`).all() as Array<{ name: string }>;
  const hasHash = cols.some((c) => c.name === 'row_hash');
  if (hasHash) {
    const prev = db
      .prepare(
        `SELECT row_hash FROM audit_log WHERE audit_no = (
           SELECT MAX(audit_no) FROM audit_log
         )`
      )
      .get() as { row_hash: string } | undefined;
    const prevHash = prev?.row_hash || '';
    const rowHash = sha256Hex(auditRowPayload(prevHash, at, businessId, text));
    db.prepare(
      `INSERT INTO audit_log (audit_no, at, business_id, text, contact_id, prev_hash, row_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(auditNo, at, businessId, text, contactId, prevHash, rowHash);
  } else {
    db.prepare(
      'INSERT INTO audit_log (audit_no, at, business_id, text, contact_id) VALUES (?, ?, ?, ?, ?)'
    ).run(auditNo, at, businessId, text, contactId);
  }
  return {
    audit_no: auditNo,
    at,
    business_id: businessId,
    text,
    contact_id: contactId,
  };
}

export function verifyAuditChain(db: Database.Database = getDb()): {
  ok: boolean;
  detail: string;
} {
  const cols = db.prepare(`PRAGMA table_info(audit_log)`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'row_hash')) {
    return { ok: true, detail: 'hash columns not yet migrated' };
  }
  const rows = db
    .prepare(
      `SELECT audit_no, at, business_id, text, prev_hash, row_hash FROM audit_log ORDER BY audit_no ASC`
    )
    .all() as Array<{
    audit_no: number;
    at: string;
    business_id: number | null;
    text: string;
    prev_hash: string;
    row_hash: string;
  }>;
  let expectPrev = '';
  let hashed = 0;
  for (const r of rows) {
    // Legacy rows (pre-hash migration) have empty row_hash — skip until the first hashed row.
    if (!r.row_hash) {
      expectPrev = '';
      continue;
    }
    if ((r.prev_hash || '') !== expectPrev) {
      return {
        ok: false,
        detail: `audit chain break at #${r.audit_no}: prev_hash mismatch`,
      };
    }
    const calc = sha256Hex(auditRowPayload(expectPrev, r.at, r.business_id, r.text));
    if (calc !== r.row_hash) {
      return {
        ok: false,
        detail: `audit chain break at #${r.audit_no}: row_hash mismatch`,
      };
    }
    expectPrev = r.row_hash;
    hashed++;
  }
  return { ok: true, detail: `verified ${hashed} hashed rows (${rows.length} total)` };
}

export function verifyAuditChainAtStartup(db: Database.Database = getDb()): void {
  const result = verifyAuditChain(db);
  try {
    const logsDir = path.join(getDataDir(), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const line = `${new Date().toISOString()} audit_chain ok=${result.ok} ${result.detail}\n`;
    fs.appendFileSync(path.join(logsDir, 'audit-chain.log'), line);
    if (!result.ok) {
      console.error(`AUDIT CHAIN BROKEN: ${result.detail}`);
    }
  } catch (err) {
    console.error('Could not write audit chain log:', err);
  }
}

export function listAuditPage(
  query: PageQuery & { q?: string; contactId?: number; businessId?: number } = {},
  db: Database.Database = getDb()
): PageResult<AuditEntry> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const whereParams: unknown[] = [];
  const whereParts: string[] = [];
  if (query.contactId != null) {
    // Prefer contact_id; also match legacy rows that only mention the name in text
    const name = (
      db.prepare('SELECT name FROM contacts WHERE id = ?').get(Number(query.contactId)) as
        | { name: string }
        | undefined
    )?.name;
    if (name) {
      whereParts.push(`(contact_id = ? OR (contact_id IS NULL AND instr(text, ?) > 0))`);
      whereParams.push(Number(query.contactId), name);
    } else {
      whereParts.push('contact_id = ?');
      whereParams.push(Number(query.contactId));
    }
  }
  if (query.businessId != null) {
    whereParts.push('business_id = ?');
    whereParams.push(Number(query.businessId));
  }
  if (query.q && String(query.q).trim()) {
    whereParts.push('instr(lower(text), lower(?)) > 0');
    whereParams.push(String(query.q).trim());
  }
  if (cursor && cursor[0] != null) {
    whereParts.push('audit_no < ?');
    whereParams.push(Number(cursor[0]));
  }
  const whereSql = whereParts.length ? ` WHERE ${whereParts.join(' AND ')}` : '';
  const fromSql = `FROM audit_log${whereSql}`;
  const selectSql = `SELECT audit_no, at, business_id, text, contact_id ${fromSql}
             ORDER BY audit_no DESC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as AuditEntry[];
    return offsetPageResult(rows, total, paging.page, limit);
  }

  const rows = db.prepare(`${selectSql} LIMIT ?`).all(...whereParams, limit + 1) as AuditEntry[];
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
  const lines = ['audit_no,at,business_id,text'];
  for (const chunk of iterateAuditRows(query, 500, db)) {
    for (const r of chunk) {
      lines.push(
        [r.audit_no, escapeCsvCell(formatDateTimeAU(r.at)), r.business_id ?? '', escapeCsvCell(r.text)].join(',')
      );
    }
  }
  return lines.join('\n');
}

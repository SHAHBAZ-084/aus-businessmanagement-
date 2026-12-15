import Database from 'better-sqlite3';
import { getDb } from '../db';
import { AuditEntry } from '../../shared/types';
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
  return db
    .prepare('SELECT audit_no, at, business_id, text FROM audit_log ORDER BY audit_no DESC')
    .all() as AuditEntry[];
}

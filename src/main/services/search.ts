import Database from 'better-sqlite3';
import { getDb } from '../db';
import { clampLimit, PageResult } from '../../shared/paging';
import { runReadonlyQuery } from '../workers/runReadonlyQuery';

export interface SearchHit {
  entity_type: 'contact' | 'job' | 'invoice' | 'bill';
  entity_id: number;
  business_id: number;
  label: string;
}

/**
 * FTS5 search across per-entity tables (rowid = entity id).
 * Uses prefix tokens (term*) so short queries still hit the index.
 */
export function searchBusiness(
  businessId: number,
  query: string,
  limit = 50,
  db: Database.Database = getDb()
): PageResult<SearchHit> {
  const q = (query || '').trim();
  if (!q) return { rows: [], nextCursor: null };

  const capped = clampLimit(limit);
  const tokens = q
    .replace(/[^\p{L}\p{N}\s#-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  if (!tokens.length) return { rows: [], nextCursor: null };
  const match = tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');

  const perTable = Math.max(5, Math.ceil(capped / 2));
  const tables: Array<{ type: SearchHit['entity_type']; name: string }> = [
    { type: 'contact', name: 'search_fts_contacts' },
    { type: 'job', name: 'search_fts_jobs' },
    { type: 'invoice', name: 'search_fts_invoices' },
    { type: 'bill', name: 'search_fts_bills' },
  ];

  try {
    const rows: SearchHit[] = [];
    for (const t of tables) {
      const part = db
        .prepare(
          `SELECT rowid AS entity_id, business_id, body AS label
           FROM ${t.name}
           WHERE ${t.name} MATCH ? AND business_id = ?
           LIMIT ?`
        )
        .all(match, businessId, perTable) as Array<{
        entity_id: number | string;
        business_id: number | string;
        label: string;
      }>;
      for (const r of part) {
        rows.push({
          entity_type: t.type,
          entity_id: Number(r.entity_id),
          business_id: Number(r.business_id),
          label: String(r.label).slice(0, 120),
        });
      }
    }
    return { rows: rows.slice(0, capped), nextCursor: null };
  } catch {
    // Tables may not exist mid-migration — fall back to legacy search_fts if present
    try {
      const legacy = db
        .prepare(
          `SELECT entity_type, entity_id, business_id, body AS label
           FROM search_fts
           WHERE search_fts MATCH ? AND business_id = ?
           LIMIT ?`
        )
        .all(match, businessId, capped) as Array<{
        entity_type: SearchHit['entity_type'];
        entity_id: number | string;
        business_id: number | string;
        label: string;
      }>;
      return {
        rows: legacy.map((r) => ({
          entity_type: r.entity_type,
          entity_id: Number(r.entity_id),
          business_id: Number(r.business_id),
          label: String(r.label).slice(0, 120),
        })),
        nextCursor: null,
      };
    } catch {
      return { rows: [], nextCursor: null };
    }
  }
}

/** Off-main-thread FTS via dbWorker (falls back to sync searchBusiness). */
export async function searchBusinessAsync(
  businessId: number,
  query: string,
  limit = 50
): Promise<PageResult<SearchHit>> {
  const q = (query || '').trim();
  if (!q) return { rows: [], nextCursor: null };

  const capped = clampLimit(limit);
  const tokens = q
    .replace(/[^\p{L}\p{N}\s#-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  if (!tokens.length) return { rows: [], nextCursor: null };
  const match = tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');
  const perTable = Math.max(5, Math.ceil(capped / 2));
  const tables: Array<{ type: SearchHit['entity_type']; name: string }> = [
    { type: 'contact', name: 'search_fts_contacts' },
    { type: 'job', name: 'search_fts_jobs' },
    { type: 'invoice', name: 'search_fts_invoices' },
    { type: 'bill', name: 'search_fts_bills' },
  ];

  try {
    const rows: SearchHit[] = [];
    for (const t of tables) {
      const part = (await runReadonlyQuery(
        `SELECT rowid AS entity_id, business_id, body AS label
         FROM ${t.name}
         WHERE ${t.name} MATCH ? AND business_id = ?
         LIMIT ?`,
        [match, businessId, perTable]
      )) as Array<{ entity_id: number | string; business_id: number | string; label: string }>;
      for (const r of part) {
        rows.push({
          entity_type: t.type,
          entity_id: Number(r.entity_id),
          business_id: Number(r.business_id),
          label: String(r.label).slice(0, 120),
        });
      }
    }
    return { rows: rows.slice(0, capped), nextCursor: null };
  } catch {
    return searchBusiness(businessId, query, limit);
  }
}

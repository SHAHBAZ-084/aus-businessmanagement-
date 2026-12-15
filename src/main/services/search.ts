import Database from 'better-sqlite3';
import { getDb } from '../db';
import { clampLimit, PageResult } from '../../shared/paging';

export interface SearchHit {
  entity_type: 'contact' | 'job' | 'invoice' | 'bill';
  entity_id: number;
  business_id: number;
  label: string;
}

/**
 * FTS5 search. Uses prefix tokens (term*) so short queries still hit the index.
 * Hard-capped result limit.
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
  // Build FTS5 MATCH expression: each token becomes token*
  const tokens = q
    .replace(/[^\p{L}\p{N}\s#-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  if (!tokens.length) return { rows: [], nextCursor: null };
  const match = tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');

  try {
    const rows = db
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
      rows: rows.map((r) => ({
        entity_type: r.entity_type,
        entity_id: Number(r.entity_id),
        business_id: Number(r.business_id),
        label: String(r.label).slice(0, 120),
      })),
      nextCursor: null,
    };
  } catch {
    // FTS table may not exist yet on very old DBs mid-migration
    return { rows: [], nextCursor: null };
  }
}

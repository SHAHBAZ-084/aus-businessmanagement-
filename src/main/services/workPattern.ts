import Database from 'better-sqlite3';
import { getDb } from '../db';
import {
  parseWorkPatternJson,
  WorkPatternRow,
  RateHistoryRow,
} from '../../shared/workPattern';

function mapPatternRow(r: {
  id: number;
  contact_id: number;
  effective_from: string;
  cycle_weeks: number;
  is_casual: number;
  pattern_json: string;
}): WorkPatternRow {
  return {
    id: r.id,
    contact_id: r.contact_id,
    effective_from: r.effective_from,
    cycle_weeks: r.cycle_weeks === 2 ? 2 : 1,
    is_casual: Boolean(r.is_casual),
    pattern: parseWorkPatternJson(r.pattern_json),
  };
}

export function listWorkPatterns(contactId: number, db: Database.Database = getDb()): WorkPatternRow[] {
  const rows = db
    .prepare(
      `SELECT id, contact_id, effective_from, cycle_weeks, is_casual, pattern_json
       FROM employee_work_patterns WHERE contact_id = ? ORDER BY effective_from ASC, id ASC`
    )
    .all(contactId) as Array<{
    id: number;
    contact_id: number;
    effective_from: string;
    cycle_weeks: number;
    is_casual: number;
    pattern_json: string;
  }>;
  return rows.map(mapPatternRow);
}

export function workPatternEffectiveOn(
  contactId: number,
  dateISO: string,
  db: Database.Database = getDb()
): WorkPatternRow | null {
  const row = db
    .prepare(
      `SELECT id, contact_id, effective_from, cycle_weeks, is_casual, pattern_json
       FROM employee_work_patterns
       WHERE contact_id = ? AND effective_from <= ?
       ORDER BY effective_from DESC, id DESC LIMIT 1`
    )
    .get(contactId, dateISO) as
    | {
        id: number;
        contact_id: number;
        effective_from: string;
        cycle_weeks: number;
        is_casual: number;
        pattern_json: string;
      }
    | undefined;
  return row ? mapPatternRow(row) : null;
}

export function saveWorkPattern(
  contactId: number,
  input: {
    effective_from: string;
    cycle_weeks: 1 | 2;
    is_casual: boolean;
    pattern: import('../../shared/workPattern').WorkPatternJson;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; row?: WorkPatternRow } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effective_from)) {
    return { ok: false, error: 'Choose a valid start date' };
  }
  db.prepare(
    `INSERT INTO employee_work_patterns (contact_id, effective_from, cycle_weeks, is_casual, pattern_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(contact_id, effective_from) DO UPDATE SET
       cycle_weeks = excluded.cycle_weeks,
       is_casual = excluded.is_casual,
       pattern_json = excluded.pattern_json`
  ).run(
    contactId,
    input.effective_from,
    input.cycle_weeks,
    input.is_casual ? 1 : 0,
    JSON.stringify(input.pattern)
  );
  const list = listWorkPatterns(contactId, db);
  const row = list.find((p) => p.effective_from === input.effective_from);
  return { ok: true, row };
}

export function deleteWorkPattern(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const res = db.prepare('DELETE FROM employee_work_patterns WHERE id = ?').run(id);
  if (!res.changes) return { ok: false, error: 'Pattern not found' };
  return { ok: true };
}

export function listRateHistory(contactId: number, db: Database.Database = getDb()): RateHistoryRow[] {
  return db
    .prepare(
      `SELECT id, contact_id, effective_from, rate_cents
       FROM employee_rate_history WHERE contact_id = ? ORDER BY effective_from ASC`
    )
    .all(contactId) as RateHistoryRow[];
}

export function rateCentsOnDate(
  contactId: number,
  dateISO: string,
  profileRateCents: number,
  db: Database.Database = getDb()
): number {
  const row = db
    .prepare(
      `SELECT rate_cents FROM employee_rate_history
       WHERE contact_id = ? AND effective_from <= ?
       ORDER BY effective_from DESC LIMIT 1`
    )
    .get(contactId, dateISO) as { rate_cents: number } | undefined;
  if (row) return row.rate_cents;
  return profileRateCents;
}

export function saveRateHistoryRow(
  contactId: number,
  input: { effective_from: string; rate_cents: number },
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effective_from)) {
    return { ok: false, error: 'Choose a valid effective date' };
  }
  if (!(input.rate_cents > 0)) return { ok: false, error: 'Rate must be greater than zero' };
  db.prepare(
    `INSERT INTO employee_rate_history (contact_id, effective_from, rate_cents)
     VALUES (?, ?, ?)
     ON CONFLICT(contact_id, effective_from) DO UPDATE SET rate_cents = excluded.rate_cents`
  ).run(contactId, input.effective_from, input.rate_cents);
  return { ok: true };
}

export function deleteRateHistoryRow(id: number, db: Database.Database = getDb()): { ok: boolean } {
  db.prepare('DELETE FROM employee_rate_history WHERE id = ?').run(id);
  return { ok: true };
}
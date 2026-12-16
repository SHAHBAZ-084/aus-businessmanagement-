import Database from 'better-sqlite3';
import { getDb } from '../db';
import { TaxCode, TaxScale, TaxScaleRow } from '../../shared/types';
import { addAudit } from './audit';
import { getSetting } from './settings';

export function listTaxCodes(db: Database.Database = getDb()): TaxCode[] {
  return db.prepare('SELECT * FROM tax_codes ORDER BY id ASC').all() as TaxCode[];
}

export function getEffectiveTaxRate(
  taxCodeId: number | null | undefined,
  db: Database.Database = getDb()
): number {
  const gstPct = Number(getSetting('gst_pct', db) ?? 10);
  if (!taxCodeId) return gstPct;
  const tc = db.prepare('SELECT * FROM tax_codes WHERE id = ?').get(taxCodeId) as
    | TaxCode
    | undefined;
  if (!tc) return gstPct;
  return tc.rate_pct === null || tc.rate_pct === undefined ? gstPct : Number(tc.rate_pct);
}

export function saveTaxCode(
  input: Partial<TaxCode> & { id?: number },
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type a tax code name' };
  const rate =
    input.rate_pct === null || input.rate_pct === undefined || input.rate_pct === ('' as unknown)
      ? null
      : Number(input.rate_pct);
  if (rate !== null && (Number.isNaN(rate) || rate < 0 || rate > 100)) {
    return { ok: false, error: 'Enter a percentage from 0 to 100' };
  }
  if (input.id) {
    db.prepare(
      'UPDATE tax_codes SET name = ?, rate_pct = ?, applies_to = ?, active = ? WHERE id = ?'
    ).run(name, rate, input.applies_to || 'both', input.active ?? 1, input.id);
  } else {
    db.prepare(
      'INSERT INTO tax_codes (name, rate_pct, applies_to, active) VALUES (?, ?, ?, ?)'
    ).run(name, rate, input.applies_to || 'both', input.active ?? 1);
  }
  addAudit(`Admin saved tax code ${name}`, null, db);
  return { ok: true };
}

export function listTaxScales(db: Database.Database = getDb()): TaxScale[] {
  const scales = db
    .prepare('SELECT * FROM tax_scales ORDER BY valid_from DESC, id DESC')
    .all() as TaxScale[];
  const rowsStmt = db.prepare(
    'SELECT * FROM tax_scale_rows WHERE scale_id = ? ORDER BY CASE WHEN less_than IS NULL THEN 1 ELSE 0 END, less_than ASC'
  );
  return scales.map((s) => ({
    ...s,
    rows: rowsStmt.all(s.id) as TaxScaleRow[],
  }));
}

export function saveTaxScale(
  input: {
    id?: number;
    name: string;
    tax_free_threshold: number;
    valid_from: string;
    active?: number;
    rows: TaxScaleRow[];
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; id?: number } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type a scale name' };
  if (!input.valid_from) return { ok: false, error: 'Choose valid from date' };

  const tx = db.transaction(() => {
    let scaleId = input.id;
    if (scaleId) {
      db.prepare(
        'UPDATE tax_scales SET name = ?, tax_free_threshold = ?, valid_from = ?, active = ? WHERE id = ?'
      ).run(name, input.tax_free_threshold ? 1 : 0, input.valid_from, input.active ?? 1, scaleId);
      db.prepare('DELETE FROM tax_scale_rows WHERE scale_id = ?').run(scaleId);
    } else {
      const res = db
        .prepare(
          'INSERT INTO tax_scales (name, tax_free_threshold, valid_from, active) VALUES (?, ?, ?, ?)'
        )
        .run(name, input.tax_free_threshold ? 1 : 0, input.valid_from, input.active ?? 1);
      scaleId = Number(res.lastInsertRowid);
    }

    const insRow = db.prepare(
      'INSERT INTO tax_scale_rows (scale_id, less_than, a, b) VALUES (?, ?, ?, ?)'
    );
    for (const r of input.rows || []) {
      const lt = r.less_than === null || r.less_than === undefined || String(r.less_than) === '' ? null : Number(r.less_than);
      insRow.run(scaleId, lt, Number(r.a || 0), Number(r.b || 0));
    }
    addAudit(`Admin saved PAYG tax scale ${name}`, null, db);
    return scaleId;
  });

  return { ok: true, id: tx() };
}

export function copyTaxScale(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; id?: number } {
  const src = listTaxScales(db).find((s) => s.id === id);
  if (!src) return { ok: false, error: 'Tax scale not found' };
  // Next financial year (AU): 1 July after current valid_from year, or +1 year if already July+
  const [y, m] = (src.valid_from || '2025-07-01').split('-').map(Number);
  const nextFrom =
    m >= 7 ? `${y + 1}-07-01` : `${y}-07-01`;
  return saveTaxScale(
    {
      name: src.name,
      tax_free_threshold: src.tax_free_threshold,
      valid_from: nextFrom,
      active: 1,
      rows: (src.rows || []).map((r) => ({
        less_than: r.less_than,
        a: r.a,
        b: r.b,
      })),
    },
    db
  );
}

export function deleteTaxScale(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const empCount = (
    db
      .prepare('SELECT COUNT(*) AS c FROM employee_profiles WHERE tax_scale_id = ?')
      .get(id) as { c: number }
  ).c;
  const slipCount = (
    db.prepare('SELECT COUNT(*) AS c FROM payslips WHERE scale_id = ?').get(id) as { c: number }
  ).c;
  if (empCount > 0 || slipCount > 0) {
    return {
      ok: false,
      error:
        'This tax scale is used by employees or payslips. Make it inactive or copy the scale instead.',
    };
  }
  db.prepare('DELETE FROM tax_scale_rows WHERE scale_id = ?').run(id);
  db.prepare('DELETE FROM tax_scales WHERE id = ?').run(id);
  addAudit(`Admin deleted PAYG tax scale #${id}`, null, db);
  return { ok: true };
}

export function resolveValidScaleRowsForDate(
  scaleId: number | null | undefined,
  datePaid: string,
  db: Database.Database = getDb()
): { scale: TaxScale | null; rows: TaxScaleRow[] | null } {
  if (!scaleId) return { scale: null, rows: null };
  const selected = db.prepare('SELECT * FROM tax_scales WHERE id = ?').get(scaleId) as
    | TaxScale
    | undefined;
  if (!selected) return { scale: null, rows: null };

  // Find active version with same name and tax_free_threshold whose valid_from <= datePaid
  const validVersion = db
    .prepare(
      `SELECT * FROM tax_scales
       WHERE name = ? AND tax_free_threshold = ? AND active = 1 AND valid_from <= ?
       ORDER BY valid_from DESC, id DESC LIMIT 1`
    )
    .get(selected.name, selected.tax_free_threshold, datePaid) as TaxScale | undefined;

  if (!validVersion) return { scale: null, rows: null };
  const rows = db
    .prepare(
      'SELECT * FROM tax_scale_rows WHERE scale_id = ? ORDER BY CASE WHEN less_than IS NULL THEN 1 ELSE 0 END, less_than ASC'
    )
    .all(validVersion.id) as TaxScaleRow[];
  return { scale: validVersion, rows: rows.length > 0 ? rows : null };
}

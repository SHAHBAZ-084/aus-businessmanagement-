import Database from 'better-sqlite3';
import { getDb, withImmediateTransaction } from '../db';
import { DEFAULT_SETTINGS } from '../../seed/defaults';
import { isNegativeTypedValue } from '../../shared/nonNegative';
import { SettingsMap } from '../../shared/types';
import { readNextEmployeeIdSetting } from '../../shared/employeeId';
import {
  applyInvoiceStartNumber,
  assertInvoiceStartAvailable,
  countersBehindStart,
  getInvoiceStartNumber,
  parseInvoiceStartNumber,
} from './invoiceStart';

const NON_NEGATIVE_SETTING_KEYS = new Set([
  'hours_per_day',
  'standard_hours_per_week',
  'super_pct',
  'payg_fallback_pct',
  'gst_pct',
]);

export function getAllSettings(db: Database.Database = getDb()): SettingsMap {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      out[row.key] = JSON.parse(row.value);
    } catch {
      out[row.key] = row.value;
    }
  }
  out.employee_id_start = readNextEmployeeIdSetting(out.employee_id_start);
  return out as SettingsMap;
}

export function getSetting<K extends keyof SettingsMap>(
  key: K,
  db: Database.Database = getDb()
): SettingsMap[K] {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(String(key)) as
    | { value: string }
    | undefined;
  if (!row) return DEFAULT_SETTINGS[key];
  try {
    const parsed = JSON.parse(row.value) as SettingsMap[K];
    if (key === 'employee_id_start') {
      return readNextEmployeeIdSetting(parsed) as SettingsMap[K];
    }
    return parsed;
  } catch {
    if (key === 'employee_id_start') {
      return readNextEmployeeIdSetting(row.value) as SettingsMap[K];
    }
    return row.value as SettingsMap[K];
  }
}

export function saveSettings(
  partial: Partial<SettingsMap>,
  db: Database.Database = getDb()
): SettingsMap {
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  for (const [k, v] of Object.entries(partial)) {
    if (v === undefined) continue;
    if (NON_NEGATIVE_SETTING_KEYS.has(k) && isNegativeTypedValue(v)) {
      throw new Error(`${k} must be 0 or more`);
    }
    if (k === 'employee_id_start') {
      const text = String(v ?? '').trim();
      if (!/^\d+$/.test(text)) {
        throw new Error('Next Employee ID must be digits only');
      }
    }
  }
  const startProvided = Object.prototype.hasOwnProperty.call(partial, 'invoice_start_number');
  const nextStart = startProvided ? parseInvoiceStartNumber(partial.invoice_start_number) : null;
  const currentStart = getInvoiceStartNumber(db);
  const startChanged = nextStart != null && nextStart !== currentStart;
  const run = () => {
    const behind = nextStart != null && countersBehindStart(nextStart, db);
    if (nextStart != null && (startChanged || behind)) {
      assertInvoiceStartAvailable(nextStart, db);
    }
    for (const [k, v] of Object.entries(partial)) {
      if (v === undefined) continue;
      const value =
        k === 'invoice_start_number' && nextStart != null
          ? nextStart
          : k === 'employee_id_start'
            ? String(v ?? '').trim()
            : v;
      upsert.run(k, JSON.stringify(value));
    }
    if (nextStart != null && startChanged) {
      applyInvoiceStartNumber(nextStart, db);
    } else if (nextStart != null && behind) {
      applyInvoiceStartNumber(nextStart, db, true);
    }
  };
  // If already inside a transaction, nested savepoint is fine
  try {
    db.transaction(run)();
  } catch (err) {
    if (startProvided) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'Invoice number already exists') throw err;
      if (/SQLITE|UNIQUE constraint|constraint failed/i.test(message)) {
        throw new Error('Invoice number already exists');
      }
    }
    throw err;
  }
  return getAllSettings(db);
}

/**
 * Atomically allocate the next counter value.
 * Read + increment happen in one IMMEDIATE transaction (or nested savepoint
 * if the caller already opened a transaction).
 */
export function nextCounter(
  key: 'next_job_no' | 'next_bill_no' | 'next_task_no' | 'next_audit_no',
  db: Database.Database = getDb()
): number {
  const allocate = () => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    let cur = Number(DEFAULT_SETTINGS[key]);
    if (row) {
      try {
        cur = Number(JSON.parse(row.value));
      } catch {
        cur = Number(row.value);
      }
    }
    if (!Number.isFinite(cur) || cur < 1) cur = 1;
    db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, JSON.stringify(cur + 1));
    return cur;
  };

  // When already in a transaction, better-sqlite3 uses a savepoint.
  // When not, use IMMEDIATE so concurrent writers cannot race the counter.
  try {
    return db.transaction(allocate).immediate();
  } catch {
    // Nested transaction: fall back to savepoint (caller holds the lock)
    return db.transaction(allocate)();
  }
}

export { withImmediateTransaction };

import Database from 'better-sqlite3';
import { getDb } from '../db';
import { ListItem } from '../../shared/types';
import {
  PAYROLL_SETTING_KEYS,
  readStoredPayrollSettings,
  StoredPayrollSettings,
} from '../../shared/payrollSettings';
import { validatePayrollConfig } from '../../shared/payrollValidation';
import { PAYG_TAX_SCALE_WORKED_EXAMPLE } from '../../shared/calc';
import { listItemsByKey } from './lists';
import { listPublicHolidays } from './holidays';
import { addAudit } from './audit';

export function loadStoredPayrollSettings(db: Database.Database = getDb()): StoredPayrollSettings {
  const rows = db
    .prepare(
      `SELECT key, value FROM settings WHERE key IN (${PAYROLL_SETTING_KEYS.map(() => '?').join(',')})`
    )
    .all(...PAYROLL_SETTING_KEYS) as Array<{ key: string; value: string }>;
  return readStoredPayrollSettings(rows);
}

export function savePayrollSettings(
  partial: Record<string, unknown>,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  const del = db.prepare('DELETE FROM settings WHERE key = ?');
  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(partial)) {
      if (!PAYROLL_SETTING_KEYS.includes(key as (typeof PAYROLL_SETTING_KEYS)[number])) continue;
      if (value === null || value === undefined || value === '' || value === 'Not set') {
        del.run(key);
        continue;
      }
      upsert.run(key, JSON.stringify(value));
    }
    addAudit('Admin updated payroll and leave settings', null, db);
  });
  tx();
  return { ok: true };
}

export function getPayrollAdminSnapshot(db: Database.Database = getDb()): {
  settings: StoredPayrollSettings;
  pay_types: ListItem[];
  pay_items: ListItem[];
  leave_types: ListItem[];
  holidays: Array<{ date: string; name: string }>;
  warnings: string[];
  payg_tax_scale_example: string;
} {
  const stored = loadStoredPayrollSettings(db);
  const holidays = listPublicHolidays(db);
  const validation = validatePayrollConfig({
    stored,
    holidayCount: holidays.length,
    payTypes: listItemsByKey('pay_types', true, db),
    payItems: listItemsByKey('pay_items', true, db),
    leaveTypes: listItemsByKey('leave_types', true, db),
  });
  return {
    settings: stored,
    pay_types: listItemsByKey('pay_types', true, db),
    pay_items: listItemsByKey('pay_items', true, db),
    leave_types: listItemsByKey('leave_types', true, db),
    holidays,
    warnings: validation.warnings,
    payg_tax_scale_example: PAYG_TAX_SCALE_WORKED_EXAMPLE,
  };
}
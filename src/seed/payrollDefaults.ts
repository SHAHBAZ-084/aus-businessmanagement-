import Database from 'better-sqlite3';
import { getTodayISO } from '../shared/calc';
import { PAYROLL_SETTING_KEYS, StoredPayrollSettings } from '../shared/payrollSettings';

/** Default pay item list names (Admin → Payroll mappings). */
export const PAY_ITEM_ORDINARY = 'Permanent ordinary hours';
export const PAY_ITEM_SATURDAY = 'Saturday (x1.25)';
export const PAY_ITEM_SUNDAY_PH = 'Sunday / public holiday (x2)';
export const PAY_ITEM_PH_NOT_WORKED = 'Public holiday (not worked)';

export const DEFAULT_PAYROLL_SCALAR_SETTINGS: Record<string, unknown> = {
  hours_per_day: 7.6,
  working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  standard_hours_per_week: 38,
  weeks_per_year: 52,
  pay_cycle_days: 14,
  pay_cycle_anchor: '2026-11-24',
  date_paid_offset_days: 4,
  financial_year_start: '07-01',
  super_pct: 12,
  leave_excludes_holidays: true,
  payg_method: 'fallback',
  payg_fallback_pct: 21.46,
};

type PayItemDef = {
  name: string;
  sort: number;
  meta: Record<string, unknown>;
};

const DEFAULT_PAY_ITEMS: PayItemDef[] = [
  {
    name: PAY_ITEM_ORDINARY,
    sort: 1,
    meta: { multiplier: 1, ote: true, leave_accrual: true, show_when_zero: true },
  },
  {
    name: PAY_ITEM_SATURDAY,
    sort: 2,
    meta: { multiplier: 1.25, ote: true, leave_accrual: false, show_when_zero: false },
  },
  {
    name: PAY_ITEM_SUNDAY_PH,
    sort: 3,
    meta: { multiplier: 2, ote: true, leave_accrual: false, show_when_zero: false },
  },
  {
    name: PAY_ITEM_PH_NOT_WORKED,
    sort: 4,
    meta: { multiplier: 1, ote: true, leave_accrual: true, show_when_zero: false },
  },
];

const DEFAULT_PAY_TYPES: Array<[string, Record<string, unknown>]> = [
  ['Hourly', { basis: 'Hourly', loading_pct: 0, leave_entitled: true }],
  ['Salary', { basis: 'Salary', loading_pct: 0, leave_entitled: true }],
  ['Daily', { basis: 'Daily', loading_pct: 0, leave_entitled: true }],
  ['Casual', { basis: 'Casual', loading_pct: 25, leave_entitled: false }],
];

function payItemIdByName(db: Database.Database, name: string): number | null {
  const row = db
    .prepare(
      `SELECT id FROM list_items WHERE list_key = 'pay_items' AND name = ? ORDER BY id LIMIT 1`
    )
    .get(name) as { id: number } | undefined;
  return row?.id ?? null;
}

function ensurePayItem(db: Database.Database, def: PayItemDef): number {
  const existing = payItemIdByName(db, def.name);
  if (existing) return existing;
  const res = db
    .prepare(
      `INSERT INTO list_items (list_key, name, active, sort, meta_json)
       VALUES ('pay_items', ?, 1, ?, ?)`
    )
    .run(def.name, def.sort, JSON.stringify(def.meta));
  return Number(res.lastInsertRowid);
}

function ensureListItem(
  db: Database.Database,
  listKey: string,
  name: string,
  sort: number,
  meta: Record<string, unknown>
): number {
  const row = db
    .prepare(
      `SELECT id FROM list_items WHERE list_key = ? AND name = ? ORDER BY id LIMIT 1`
    )
    .get(listKey, name) as { id: number } | undefined;
  if (row) return row.id;
  const res = db
    .prepare(
      `INSERT INTO list_items (list_key, name, active, sort, meta_json)
       VALUES (?, ?, 1, ?, ?)`
    )
    .run(listKey, name, sort, JSON.stringify(meta));
  return Number(res.lastInsertRowid);
}

function settingRaw(db: Database.Database, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

function upsertSettingIfMissing(db: Database.Database, key: string, value: unknown): void {
  if (settingRaw(db, key) !== undefined) return;
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO NOTHING`
  ).run(key, JSON.stringify(value));
}

/** Idempotent: default pay catalog + payroll settings so Admin does not start empty. */
export function ensurePayrollDefaults(db: Database.Database): void {
  const insSet = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO NOTHING`
  );

  db.transaction(() => {
    for (const [name, meta] of DEFAULT_PAY_TYPES) {
      ensureListItem(db, 'pay_types', name, DEFAULT_PAY_TYPES.findIndex((p) => p[0] === name) + 1, meta);
    }

    const payItemIds: Record<string, number> = {};
    for (const def of DEFAULT_PAY_ITEMS) {
      payItemIds[def.name] = ensurePayItem(db, def);
    }

    const hourlyId = ensureListItem(db, 'pay_types', 'Hourly', 1, DEFAULT_PAY_TYPES[0][1]);
    const leaveExists = db
      .prepare(`SELECT 1 FROM list_items WHERE list_key = 'leave_types' LIMIT 1`)
      .get();
    if (!leaveExists) {
      db.prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('leave_types', 'Annual leave', 1, 1, ?)`
      ).run(
        JSON.stringify({
          paid: true,
          accrual_amount: 4,
          accrual_unit: 'weeks per year',
          has_balance: true,
          show_on_payslip: true,
          accrual_pay_type_ids: [hourlyId],
        })
      );
    }

    for (const [key, value] of Object.entries(DEFAULT_PAYROLL_SCALAR_SETTINGS)) {
      upsertSettingIfMissing(db, key, value);
    }

    const sundayPhId = payItemIds[PAY_ITEM_SUNDAY_PH];
    const linkIfMissing: Array<[keyof StoredPayrollSettings, number]> = [
      ['pay_item_saturday_id', payItemIds[PAY_ITEM_SATURDAY]],
      ['pay_item_sunday_id', sundayPhId],
      ['pay_item_public_holiday_id', sundayPhId],
      ['pay_item_public_holiday_not_worked_id', payItemIds[PAY_ITEM_PH_NOT_WORKED]],
    ];
    for (const [key, id] of linkIfMissing) {
      if (!PAYROLL_SETTING_KEYS.includes(key)) continue;
      if (settingRaw(db, key) === undefined) {
        insSet.run(key, JSON.stringify(id));
      }
    }

    if (settingRaw(db, 'pay_cycle_anchor') === undefined) {
      insSet.run('pay_cycle_anchor', JSON.stringify(getTodayISO()));
    }
  })();
}
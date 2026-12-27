import Database from 'better-sqlite3';

/** Minimal valid payroll admin config for integration tests (does not touch production seed). */
export function seedPayrollConfig(db: Database.Database): {
  payTypeId: number;
  payItemId: number;
} {
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  upsert.run('hours_per_day', JSON.stringify(7.6));
  upsert.run('working_days', JSON.stringify(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']));
  upsert.run('standard_hours_per_week', JSON.stringify(38));
  upsert.run('weeks_per_year', JSON.stringify(52));
  upsert.run('pay_cycle_days', JSON.stringify(14));
  upsert.run('pay_cycle_anchor', JSON.stringify('2026-11-24'));
  upsert.run('date_paid_offset_days', JSON.stringify(4));
  upsert.run('financial_year_start', JSON.stringify('07-01'));
  upsert.run('super_pct', JSON.stringify(12));
  upsert.run('leave_excludes_holidays', JSON.stringify(true));
  upsert.run('payg_method', JSON.stringify('fallback'));
  upsert.run('payg_fallback_pct', JSON.stringify(20));

  const payType = db
    .prepare(
      `INSERT INTO list_items (list_key, name, active, sort, meta_json)
       VALUES ('pay_types', 'Hourly', 1, 1, ?)`
    )
    .run(
      JSON.stringify({ basis: 'Hourly', loading_pct: 0, leave_entitled: true })
    );
  const payTypeId = Number(payType.lastInsertRowid);

  const payItem = db
    .prepare(
      `INSERT INTO list_items (list_key, name, active, sort, meta_json)
       VALUES ('pay_items', 'Ordinary hours', 1, 1, ?)`
    )
    .run(
      JSON.stringify({
        multiplier: 1,
        ote: true,
        leave_accrual: true,
        show_when_zero: true,
      })
    );
  const payItemId = Number(payItem.lastInsertRowid);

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
      accrual_pay_type_ids: [payTypeId],
    })
  );

  return { payTypeId, payItemId };
}
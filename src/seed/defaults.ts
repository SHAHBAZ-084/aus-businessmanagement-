import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { SettingsMap } from '../shared/types';
import { getTodayISO } from '../shared/calc';

export const DEFAULT_SETTINGS: SettingsMap = {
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
  payg_fallback_pct: 20,
  gst_pct: 10,
  default_price_mode: 'inclusive',
  payment_terms_days: 14,
  bill_default_due_days: 14,
  bill_due_window_days: 14,
  notify_soon_days: 7,
  notify_payrun_days: 3,
  doc_expiry_alert_days: 90,
  calendar_first_hour: 8,
  calendar_last_hour: 16,
  default_job_priority: 'Medium',
  default_task_priority: 'Medium',
  arrears_chart_days: 30,
  revenue_chart_months: 6,
  employee_id_start: 14849201,
  next_job_no: 1001,
  next_bill_no: 1001,
  next_task_no: 201,
  invoice_start_number: 1,
  next_audit_no: 1700,
  start_with: 'Last used business',
  last_business_id: 1,
  auto_lock_minutes: 10,
  theme: 'auto',
  show_gst_on_docs: true,
  show_job_no_on_invoices: true,
  working_hours: {
    Mon: { enabled: true, start: '08:00', end: '17:00' },
    Tue: { enabled: true, start: '08:00', end: '17:00' },
    Wed: { enabled: true, start: '08:00', end: '17:00' },
    Thu: { enabled: true, start: '08:00', end: '17:00' },
    Fri: { enabled: true, start: '08:00', end: '17:00' },
    Sat: { enabled: false, start: '09:00', end: '13:00' },
    Sun: { enabled: false, start: '09:00', end: '13:00' },
  },
  payment_instructions: '',
  dashboard_hidden_cards: [],
  backup_folder: '',
  backup_drive_link: '',
  backup_auto: false,
  backup_freq: 'Daily',
  backup_time: '18:00',
  backup_keep: 7,
};

export const DEFAULT_CHART_ACCOUNTS: Array<
  [number, string, 'Income' | 'Expense', string, string, number]
> = [
  [100, 'Management fee', 'Income', 'Inclusive', 'Fees', 1],
  [110, 'Cleaning services', 'Income', 'Inclusive', 'Services', 1],
  [120, 'Garden and lawn', 'Income', 'Inclusive', 'Services', 0],
  [130, 'Repairs and maintenance', 'Income', 'Inclusive', 'Services', 0],
  [400, 'Repairs', 'Expense', 'Inclusive', 'Contractors', 0],
  [410, 'Garden', 'Expense', 'Inclusive', 'Contractors', 0],
  [420, 'Supplies', 'Expense', 'Inclusive', 'Materials', 0],
  [430, 'Fuel', 'Expense', 'Inclusive', 'Vehicles', 0],
  [500, 'Wages', 'Expense', 'Exclusive', 'Payroll', 1],
  [510, 'Superannuation', 'Expense', 'Exclusive', 'Payroll', 1],
];

export const DEFAULT_FEES: Array<[string, string, string, number, string, number]> = [
  ['Standard clean', 'Per hour', 'Manual', 5500, 'Cleaning services', 1],
  ['Garden and lawn', 'Per hour', 'Manual', 6000, 'Garden and lawn', 1],
  ['Repairs', 'Per hour', 'Manual', 8500, 'Repairs and maintenance', 1],
  ['Inspection', 'Per job', 'Manual', 12000, 'Repairs and maintenance', 1],
  ['Management fee', 'Per month', 'Recurring', 90000, 'Management fee', 1],
];

export function seedDefaultTemplates(db: Database.Database, businessId: number): void {
  const today = getTodayISO();
  const ins = db.prepare(
    `INSERT INTO templates (business_id, kind, name, file_name, file_path, updated_on, is_default)
     VALUES (?, ?, ?, ?, NULL, ?, 1)`
  );
  ins.run(businessId, 'invoice', 'Default invoice', 'invoice-template.html', today);
  ins.run(businessId, 'bill', 'Default bill', 'bill-template.html', today);
  ins.run(businessId, 'payslip', 'Standard payslip', 'payslip-template.html', today);
}

export function seedDefaultAccountsForBusiness(db: Database.Database, businessId: number): void {
  const insAcc = db.prepare(
    `INSERT INTO chart_accounts (business_id, number, name, type, tax_mode, category, hidden, system, description)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, '')`
  );
  for (const [num, name, type, taxMode, cat, sys] of DEFAULT_CHART_ACCOUNTS) {
    insAcc.run(businessId, num, name, type, taxMode, cat, sys);
  }
}

export function seedFirstRunDefaults(db: Database.Database): void {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  const tx = db.transaction(() => {
    // 1. Default admin user
    const hash = bcrypt.hashSync('1234', 10);
    db.prepare(
      'INSERT INTO users (username, password_hash, admin_password_hash) VALUES (?, ?, ?)'
    ).run('admin', hash, hash);

    // 2. Settings
    const insSet = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      insSet.run(k, JSON.stringify(v));
    }

    // 3. Tax codes
    const insTc = db.prepare(
      'INSERT INTO tax_codes (name, rate_pct, applies_to, active) VALUES (?, ?, ?, 1)'
    );
    insTc.run('GST', null, 'both');
    insTc.run('GST free', 0, 'both');

    // 4. List items (R.3)
    const insList = db.prepare(
      'INSERT INTO list_items (list_key, name, active, sort, meta_json) VALUES (?, ?, 1, ?, ?)'
    );
    const seedList = (key: string, items: Array<[string, Record<string, unknown>?]>) => {
      items.forEach(([name, meta], idx) => {
        insList.run(key, name, idx + 1, JSON.stringify(meta || {}));
      });
    };

    seedList('roles', [
      ['Cleaner'],
      ['Handyman'],
      ['Gardener'],
      ['Supervisor'],
      ['Office admin'],
      ['Manager'],
    ]);

    seedList('pay_types', [
      ['Hourly', { basis: 'Hourly', loading_pct: 0, leave_entitled: true }],
      ['Salary', { basis: 'Salary', loading_pct: 0, leave_entitled: true }],
      ['Casual', { basis: 'Hourly', loading_pct: 25, leave_entitled: false }],
    ]);

    seedList('pay_items', [
      ['Permanent Ordinary Hours', { multiplier: 1, ote: true, show_when_zero: true }],
      ['Overtime', { multiplier: 1.5, ote: false, show_when_zero: false }],
      ['Saturday', { multiplier: 1.25, ote: true, show_when_zero: false }],
      ['Sunday / public holiday', { multiplier: 2, ote: true, show_when_zero: false }],
    ]);

    seedList('leave_types', [
      [
        'Annual leave',
        {
          paid: true,
          accrual_amount: 4,
          accrual_unit: 'weeks per year',
          has_balance: true,
          show_on_payslip: true,
          payslip_order: 1,
        },
      ],
      [
        'Sick leave',
        {
          paid: true,
          accrual_amount: 10,
          accrual_unit: 'days per year',
          has_balance: true,
          show_on_payslip: false,
          payslip_order: 2,
        },
      ],
      [
        'Long Service Leave',
        {
          paid: true,
          accrual_amount: 8.6667,
          accrual_unit: 'weeks per 10 years',
          has_balance: true,
          show_on_payslip: true,
          payslip_order: 3,
        },
      ],
      [
        'Unpaid leave',
        {
          paid: false,
          accrual_amount: 0,
          accrual_unit: 'none',
          has_balance: false,
          show_on_payslip: false,
          payslip_order: 4,
        },
      ],
    ]);

    seedList('document_types', [
      ['Driver licence', { alert_days: null }],
      ['Police check', { alert_days: null }],
      ['White card', { alert_days: null }],
      ['Working with children card', { alert_days: null }],
      ['Insurance certificate', { alert_days: null }],
    ]);

    seedList('trades', [
      ['Electrician'],
      ['Plumber'],
      ['Landscaping'],
      ['Supplier'],
      ['Painter'],
      ['Locksmith'],
    ]);

    seedList('reported_by', [['Client'], ['Owner'], ['Staff']]);
    seedList('access', [['Client'], ['Key held'], ['Tenant']]);
    seedList('chart_categories', [
      ['Fees'],
      ['Services'],
      ['Contractors'],
      ['Materials'],
      ['Vehicles'],
      ['Payroll'],
    ]);
    seedList('fee_charging', [['Per hour'], ['Per job'], ['Per month']]);

    // 5. Businesses (section 17.1)
    const insBiz = db.prepare(
      `INSERT INTO businesses (name, legal_name, abn, address, licence_no, bank_account_name, bank_name, bsb, account_no, eft_enabled, logo_path, color_name, next_invoice_no, sort)
       VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 1, NULL, ?, ?, ?)`
    );
    const cns = insBiz.run(
      'City Nest Services',
      'City Nest Services Pty Ltd',
      '00 000 000 000',
      'South Brisbane, QLD-4101',
      'City Nest Services Pty Ltd',
      'Your Bank',
      '000-000',
      '00000000',
      'Blue',
      3033,
      1
    );
    const cnsId = Number(cns.lastInsertRowid);
    const rhs = insBiz.run(
      'RHS',
      'RHS',
      '00 000 000 001',
      'Brisbane, QLD',
      'RHS',
      'Your Bank',
      '000-000',
      '00000001',
      'Green',
      1004,
      2
    );
    const rhsId = Number(rhs.lastInsertRowid);

    seedDefaultAccountsForBusiness(db, cnsId);
    seedDefaultAccountsForBusiness(db, rhsId);
    seedDefaultTemplates(db, cnsId);
    seedDefaultTemplates(db, rhsId);

    // Fees for each business (section 17.1)
    for (const bizId of [cnsId, rhsId]) {
      for (const [name, charging, feeType, valueCents, account] of DEFAULT_FEES) {
        db.prepare(
          `INSERT INTO fees (business_id, name, charging, type, value_cents, price_mode, account_name, active)
           VALUES (?, ?, ?, ?, ?, 'inclusive', ?, 1)`
        ).run(bizId, name, charging, feeType, valueCents, account);
      }
    }

    // Public holidays (section 17.1)
    db.prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?)`).run(
      '2026-12-25',
      'Christmas Day'
    );
    db.prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?)`).run(
      '2026-12-28',
      'Boxing Day (observed)'
    );

    // Backup defaults (section 17.1)
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'backup_folder'`).run(
      JSON.stringify('D:\\CityNest Backups')
    );
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'backup_auto'`).run(JSON.stringify(true));
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'backup_freq'`).run(JSON.stringify('Daily'));
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'backup_time'`).run(JSON.stringify('18:00'));
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'backup_keep'`).run(JSON.stringify(7));

    db.prepare(`UPDATE settings SET value = ? WHERE key = 'last_business_id'`).run(
      JSON.stringify(cnsId)
    );
  });

  tx();
}

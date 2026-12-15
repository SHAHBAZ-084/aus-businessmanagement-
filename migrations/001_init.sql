PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS businesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  legal_name TEXT NOT NULL DEFAULT '',
  abn TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  licence_no TEXT NOT NULL DEFAULT '',
  bank_account_name TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  bsb TEXT NOT NULL DEFAULT '',
  account_no TEXT NOT NULL DEFAULT '',
  eft_enabled INTEGER NOT NULL DEFAULT 1,
  logo_path TEXT,
  color_name TEXT NOT NULL DEFAULT 'Blue',
  next_invoice_no INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS list_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_key TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tax_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  rate_pct REAL,
  applies_to TEXT NOT NULL DEFAULT 'both',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tax_scales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  tax_free_threshold INTEGER NOT NULL DEFAULT 1,
  valid_from TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tax_scale_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scale_id INTEGER NOT NULL REFERENCES tax_scales(id) ON DELETE CASCADE,
  less_than REAL,
  a REAL NOT NULL,
  b REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folio_code TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  type TEXT NOT NULL CHECK(type IN ('Client','Contractor','Employee')),
  name TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  salutation TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  mobile TEXT NOT NULL DEFAULT '',
  work_phone TEXT NOT NULL DEFAULT '',
  home_phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  additional_email TEXT NOT NULL DEFAULT '',
  abn TEXT NOT NULL DEFAULT '',
  billing_address TEXT NOT NULL DEFAULT '',
  payment_terms_days INTEGER,
  price_mode_default TEXT,
  gst_registered INTEGER NOT NULL DEFAULT 1,
  website TEXT NOT NULL DEFAULT '',
  trade_item_id INTEGER REFERENCES list_items(id),
  bill_account TEXT NOT NULL DEFAULT '',
  bill_priority TEXT NOT NULL DEFAULT 'Normal',
  label_item_ids TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  payee TEXT NOT NULL DEFAULT '',
  pay_bsb TEXT NOT NULL DEFAULT '',
  pay_account TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contact_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  doc_type_item_id INTEGER NOT NULL REFERENCES list_items(id),
  reference TEXT NOT NULL DEFAULT '',
  issued TEXT NOT NULL DEFAULT '',
  expires TEXT NOT NULL DEFAULT '',
  file_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contact_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS employee_profiles (
  contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  employee_no TEXT NOT NULL UNIQUE,
  role_item_id INTEGER REFERENCES list_items(id),
  pay_type_item_id INTEGER REFERENCES list_items(id),
  rate_cents INTEGER NOT NULL DEFAULT 0,
  default_hours REAL NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL DEFAULT '',
  address1 TEXT NOT NULL DEFAULT '',
  address2 TEXT NOT NULL DEFAULT '',
  tax_free_threshold INTEGER NOT NULL DEFAULT 1,
  tax_scale_id INTEGER REFERENCES tax_scales(id),
  extra_withholding_cents INTEGER NOT NULL DEFAULT 0,
  super_fund TEXT NOT NULL DEFAULT '',
  super_member_no TEXT NOT NULL DEFAULT '',
  opening_date TEXT NOT NULL DEFAULT '',
  opening_ytd_gross_cents INTEGER NOT NULL DEFAULT 0,
  opening_ytd_tax_cents INTEGER NOT NULL DEFAULT 0,
  opening_ytd_super_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leave_openings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  leave_type_item_id INTEGER NOT NULL REFERENCES list_items(id),
  hours REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(employee_id, leave_type_item_id)
);

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  owner_contact_id INTEGER NOT NULL REFERENCES contacts(id),
  address TEXT NOT NULL,
  building_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leave_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  leave_type_item_id INTEGER NOT NULL REFERENCES list_items(id),
  first_day TEXT NOT NULL,
  last_day TEXT NOT NULL,
  working_days INTEGER NOT NULL,
  hours REAL NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
  job_no INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  summary TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  property_id INTEGER NOT NULL REFERENCES properties(id),
  client_id INTEGER NOT NULL REFERENCES contacts(id),
  assigned_contact_id INTEGER REFERENCES contacts(id),
  due_date TEXT,
  priority TEXT NOT NULL DEFAULT 'Medium',
  status INTEGER NOT NULL DEFAULT 0,
  quote_price_mode TEXT NOT NULL DEFAULT 'inclusive',
  quote_net_cents INTEGER NOT NULL DEFAULT 0,
  quote_gst_cents INTEGER NOT NULL DEFAULT 0,
  quote_total_cents INTEGER NOT NULL DEFAULT 0,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  reported_by TEXT NOT NULL DEFAULT 'Client',
  access TEXT NOT NULL DEFAULT 'Client',
  work_order_notes TEXT NOT NULL DEFAULT '',
  completion_report TEXT NOT NULL DEFAULT '',
  template_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS job_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_no INTEGER NOT NULL REFERENCES jobs(job_no) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  task_no INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  summary TEXT NOT NULL,
  property_id INTEGER REFERENCES properties(id),
  contact_id INTEGER REFERENCES contacts(id),
  assignee TEXT NOT NULL DEFAULT 'Admin',
  due_date TEXT,
  due_hour INTEGER,
  status INTEGER NOT NULL DEFAULT 0,
  priority TEXT NOT NULL DEFAULT 'Medium',
  job_no INTEGER REFERENCES jobs(job_no),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS preset_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  kind TEXT NOT NULL CHECK(kind IN ('task','job')),
  name TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  number TEXT NOT NULL,
  client_id INTEGER NOT NULL REFERENCES contacts(id),
  property_id INTEGER REFERENCES properties(id),
  reference TEXT NOT NULL DEFAULT 'General',
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  is_draft INTEGER NOT NULL DEFAULT 0,
  paid_date TEXT,
  job_no INTEGER REFERENCES jobs(job_no),
  price_mode TEXT NOT NULL DEFAULT 'inclusive',
  net_cents INTEGER NOT NULL DEFAULT 0,
  gst_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(business_id, number)
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  tax_code_id INTEGER REFERENCES tax_codes(id),
  rate_used REAL NOT NULL DEFAULT 0,
  net_cents INTEGER NOT NULL DEFAULT 0,
  gst_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bills (
  bill_no INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  supplier_id INTEGER NOT NULL REFERENCES contacts(id),
  property_id INTEGER REFERENCES properties(id),
  reference TEXT NOT NULL DEFAULT '',
  created_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  price_mode TEXT NOT NULL DEFAULT 'inclusive',
  net_cents INTEGER NOT NULL DEFAULT 0,
  gst_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  priority TEXT NOT NULL DEFAULT 'Normal',
  chart_account TEXT NOT NULL DEFAULT '',
  job_no INTEGER REFERENCES jobs(job_no),
  paid_date TEXT,
  processed_by TEXT NOT NULL DEFAULT 'Admin',
  attachment_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bill_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_no INTEGER NOT NULL REFERENCES bills(bill_no) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  tax_code_id INTEGER REFERENCES tax_codes(id),
  rate_used REAL NOT NULL DEFAULT 0,
  net_cents INTEGER NOT NULL DEFAULT 0,
  gst_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  audit_no INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  date TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK(type IN ('Receipt','Payment')),
  contact_id INTEGER REFERENCES contacts(id),
  property_id INTEGER REFERENCES properties(id),
  summary TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id),
  bill_no INTEGER REFERENCES bills(bill_no),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payslips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  employee_id INTEGER NOT NULL REFERENCES contacts(id),
  template_name TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  date_paid TEXT NOT NULL,
  lines_json TEXT NOT NULL,
  gross_cents INTEGER NOT NULL,
  ote_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL,
  tax_method TEXT NOT NULL DEFAULT 'fallback',
  scale_id INTEGER REFERENCES tax_scales(id),
  super_cents INTEGER NOT NULL,
  net_cents INTEGER NOT NULL,
  hours REAL NOT NULL,
  ytd_gross_cents INTEGER NOT NULL,
  ytd_tax_cents INTEGER NOT NULL,
  ytd_super_cents INTEGER NOT NULL,
  leave_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(employee_id, period_start, period_end)
);

CREATE TABLE IF NOT EXISTS pay_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(business_id, period_start, period_end)
);

CREATE TABLE IF NOT EXISTS fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  charging TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'Manual',
  value_cents INTEGER NOT NULL DEFAULT 0,
  price_mode TEXT NOT NULL DEFAULT 'inclusive',
  account_name TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chart_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('Income','Expense')),
  tax_mode TEXT NOT NULL DEFAULT 'Inclusive',
  category TEXT NOT NULL DEFAULT '(none)',
  hidden INTEGER NOT NULL DEFAULT 0,
  system INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  kind TEXT NOT NULL CHECK(kind IN ('invoice','bill','payslip')),
  name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_path TEXT,
  updated_on TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS repeating_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  client_id INTEGER NOT NULL REFERENCES contacts(id),
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  next_date TEXT NOT NULL,
  every TEXT NOT NULL CHECK(every IN ('Weekly','Monthly')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  audit_no INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  business_id INTEGER REFERENCES businesses(id),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  result TEXT NOT NULL CHECK(result IN ('Success','Failed')),
  file_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dismissed_notifications (
  key TEXT NOT NULL,
  business_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(key, business_id)
);

CREATE TABLE IF NOT EXISTS public_holidays (
  date TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS report_saved (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contacts_biz ON contacts(business_id);
CREATE INDEX IF NOT EXISTS idx_properties_biz ON properties(business_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_status ON jobs(business_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_biz ON tasks(business_id);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_paid_due ON invoices(business_id, paid_date, due_date);
CREATE INDEX IF NOT EXISTS idx_bills_biz_paid_due ON bills(business_id, paid_date, due_date);
CREATE INDEX IF NOT EXISTS idx_transactions_biz ON transactions(business_id);
CREATE INDEX IF NOT EXISTS idx_payslips_biz ON payslips(business_id);
CREATE INDEX IF NOT EXISTS idx_fees_biz ON fees(business_id);
CREATE INDEX IF NOT EXISTS idx_chart_accounts_biz ON chart_accounts(business_id);
CREATE INDEX IF NOT EXISTS idx_templates_biz ON templates(business_id);

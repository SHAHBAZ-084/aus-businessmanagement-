export type ThemeSetting = 'light' | 'dark' | 'auto';
export type PriceMode = 'inclusive' | 'exclusive';
export type ContactType = 'Client' | 'Contractor' | 'Employee';
export type TaxMethod = 'table' | 'fallback' | 'override';

export interface Business {
  id: number;
  name: string;
  legal_name: string;
  abn: string;
  address: string;
  phone: string;
  email: string;
  licence_no: string;
  bank_account_name: string;
  bank_name: string;
  bsb: string;
  account_no: string;
  eft_enabled: number;
  logo_path: string | null;
  logo_data_url?: string | null;
  color_name: string;
  next_invoice_no: number;
  sort: number;
  staff_count?: number;
  client_count?: number;
}

export interface SettingsMap {
  hours_per_day: number;
  working_days: string[];
  standard_hours_per_week: number;
  weeks_per_year: number;
  pay_cycle_days: number;
  pay_cycle_anchor: string;
  date_paid_offset_days: number;
  financial_year_start: string;
  super_pct: number;
  leave_excludes_holidays: boolean;
  /** manual | fallback | tax_scale — set in Admin → Payroll and leave */
  payg_method?: 'manual' | 'fallback' | 'tax_scale';
  payg_fallback_pct: number;
  gst_pct: number;
  default_price_mode: PriceMode;
  payment_terms_days: number;
  bill_default_due_days: number;
  bill_due_window_days: number;
  notify_soon_days: number;
  notify_payrun_days: number;
  doc_expiry_alert_days: number;
  calendar_first_hour: number;
  calendar_last_hour: number;
  default_job_priority: string;
  default_task_priority: string;
  arrears_chart_days: number;
  revenue_chart_months: number;
  employee_id_start: string;
  next_job_no: number;
  next_bill_no: number;
  next_task_no: number;
  invoice_start_number: number;
  next_audit_no: number;
  start_with: 'Last used business' | 'Ask me';
  last_business_id: number;
  auto_lock_minutes: number;
  theme: ThemeSetting;
  show_gst_on_docs: boolean;
  show_job_no_on_invoices: boolean;
  working_hours: Record<string, { enabled: boolean; start: string; end: string }>;
  payment_instructions: string;
  dashboard_hidden_cards: string[];
  backup_folder: string;
  backup_drive_link: string;
  backup_auto: boolean;
  backup_freq: 'Daily' | 'Weekly' | 'Every 6 hours';
  backup_time: string;
  backup_keep: number;
  [key: string]: unknown;
}

export interface ListItem {
  id: number;
  list_key: string;
  name: string;
  active: number;
  sort: number;
  meta_json: string;
  meta?: Record<string, unknown>;
}

export interface TaxCode {
  id: number;
  name: string;
  rate_pct: number | null;
  applies_to: string;
  active: number;
}

export interface TaxScaleRow {
  id?: number;
  scale_id?: number;
  less_than: number | null;
  a: number;
  b: number;
}

export interface TaxScale {
  id: number;
  name: string;
  tax_free_threshold: number;
  valid_from: string;
  active: number;
  rows?: TaxScaleRow[];
}

export interface AuditEntry {
  audit_no: number;
  at: string;
  business_id: number | null;
  text: string;
  contact_id?: number | null;
}

export interface PublicHoliday {
  date: string;
  name: string;
}

export interface ContactDocument {
  id?: number;
  contact_id?: number;
  doc_type_item_id: number;
  doc_type_name?: string;
  reference: string;
  issued: string;
  expires: string;
  file_path?: string | null;
}

export interface LeaveOpening {
  leave_type_item_id: number;
  leave_type_name?: string;
  hours: number;
}

export interface Contact {
  id: number;
  folio_code: string;
  business_id: number;
  type: ContactType;
  name: string;
  first_name: string;
  last_name: string;
  salutation: string;
  company: string;
  mobile: string;
  work_phone: string;
  home_phone: string;
  email: string;
  additional_email: string;
  abn: string;
  billing_address: string;
  payment_terms_days: number | null;
  price_mode_default: PriceMode | null;
  gst_registered: number;
  website: string;
  trade_item_id: number | null;
  trade_name?: string;
  bill_account: string;
  bill_priority: string;
  label_item_ids: number[];
  notes: string;
  payee: string;
  pay_bsb: string;
  pay_account: string;
  archived: number;
  balance_cents?: number;
  docs_expiring?: boolean;
  expiring_text?: string;
  expired_count?: number;
  employee?: EmployeeProfile | null;
  documents?: ContactDocument[];
  leave_openings?: LeaveOpening[];
  properties?: Property[];
}

export interface EmployeeProfile {
  contact_id: number;
  employee_no: string;
  role_item_id: number | null;
  role_name?: string;
  pay_type_item_id: number | null;
  pay_type_name?: string;
  pay_type_basis?: 'Hourly' | 'Salary' | 'Daily' | 'Casual';
  rate_for_basis?: string;
  pay_type_loading?: number;
  pay_type_leave_entitled?: boolean;
  rate_cents: number;
  default_hours: number;
  start_date: string;
  end_date: string;
  address1: string;
  address2: string;
  tax_free_threshold: number;
  tax_scale_id: number | null;
  tax_scale_name?: string;
  extra_withholding_cents: number;
  super_fund: string;
  super_member_no: string;
  opening_date: string;
  opening_ytd_gross_cents: number;
  opening_ytd_tax_cents: number;
  opening_ytd_super_cents: number;
}

export interface Property {
  id: number;
  business_id: number;
  owner_contact_id: number;
  owner_name?: string;
  owner_phone?: string;
  address: string;
  building_name: string;
  notes: string;
}

export interface LeaveEntry {
  id: number;
  contact_id: number;
  employee_name?: string;
  employee_no?: string;
  leave_type_item_id: number;
  leave_type_name?: string;
  paid?: boolean;
  first_day: string;
  last_day: string;
  working_days: number;
  hours: number;
  notes: string;
}

export interface Job {
  job_no: number;
  business_id: number;
  summary: string;
  description: string;
  property_id: number | null;
  property_address?: string;
  property_building?: string;
  client_id: number | null;
  client_name?: string;
  assigned_contact_id: number | null;
  assigned_name?: string;
  due_date: string | null;
  due_time?: string;
  priority: string;
  status: number;
  quote_price_mode: PriceMode;
  quote_net_cents: number;
  quote_gst_cents: number;
  quote_total_cents: number;
  cost_cents: number;
  reported_by: string;
  access: string;
  work_order_notes: string;
  completion_report: string;
  template_name: string;
  created_at?: string;
  start_date?: string | null;
  estimated_hours?: number;
  quote_needed?: number;
  template_snapshot_json?: string;
  hold_from_status?: number | null;
  cancel_reason?: string;
  inspection_task_no?: number | null;
  inspection_item_id?: string;
}

export interface Task {
  task_no: number;
  business_id: number;
  summary: string;
  property_id: number | null;
  property_address?: string;
  contact_id: number | null;
  contact_name?: string;
  /** Display name (from assignee contact, or 'Admin' when assignee_contact_id is null). */
  assignee: string;
  assignee_contact_id?: number | null;
  due_date: string | null;
  due_hour: number | null;
  status: number;
  priority: string;
  notes?: string;
  job_no: number | null;
  job_status?: number | null;
  created_at?: string;
  kind?: 'task' | 'inspection';
  template_id?: number | null;
  template_name?: string;
  template_snapshot_json?: string;
  repeat_rule?: string;
  series_id?: number | null;
  next_created?: number;
  due_time?: string;
  cancel_reason?: string;
  series_stopped?: number;
  complete_without_jobs_reason?: string;
}

export type InvoiceLineMode = 'qty' | 'hrs';

export interface DocumentLineInput {
  description: string;
  quantity: number;
  unit_price_cents: number;
  tax_code_id: number | null;
  rate_used: number;
  net_cents: number;
  gst_cents: number;
  total_cents: number;
  tax_code_name?: string;
  line_mode?: InvoiceLineMode;
}

export interface Invoice {
  id: number;
  business_id: number;
  number: string;
  client_id: number;
  client_name?: string;
  client_first_name?: string;
  client_last_name?: string;
  client_company?: string;
  billing_address?: string;
  client_mobile?: string;
  contact_mode?: 'Owner' | 'Company';
  show_client_address?: number;
  show_mobile?: number;
  show_building_name?: number;
  show_property_address?: number;
  property_id: number | null;
  property_address?: string;
  property_building?: string;
  reference: string;
  invoice_ref_code?: string | null;
  chart_account_id?: number | null;
  issue_date: string;
  due_date: string;
  is_draft: number;
  paid_date: string | null;
  amount_paid_cents: number;
  job_no: number | null;
  price_mode: PriceMode;
  net_cents: number;
  gst_cents: number;
  total_cents: number;
  lines?: DocumentLineInput[];
}

export interface Bill {
  bill_no: number;
  business_id: number;
  supplier_id: number;
  supplier_name?: string;
  property_id: number | null;
  property_address?: string;
  owner_name?: string;
  reference: string;
  created_date: string;
  due_date: string;
  details: string;
  price_mode: PriceMode;
  net_cents: number;
  gst_cents: number;
  total_cents: number;
  priority: string;
  /** Display name from chart_accounts join (legacy text kept unused). */
  chart_account: string;
  chart_account_id?: number | null;
  job_no: number | null;
  paid_date: string | null;
  processed_by: string;
  attachment_path: string | null;
  lines?: DocumentLineInput[];
}

export interface Transaction {
  audit_no: number;
  business_id: number;
  date: string;
  ref: string;
  type: 'Receipt' | 'Payment';
  contact_id: number | null;
  contact_name?: string;
  property_id: number | null;
  property_address?: string;
  summary: string;
  amount_cents: number;
  invoice_id: number | null;
  bill_no: number | null;
}

export interface PayslipLine {
  pay_item_id: number;
  name: string;
  hours: number;
  rate_cents: number;
  amount_cents: number;
  ytd_cents: number;
  ote: boolean;
}

export interface PayslipLeaveRow {
  leave_type_item_id: number;
  name: string;
  accrued: number;
  taken: number;
  remaining: number;
  show_on_payslip: boolean;
}

export interface Payslip {
  id: number;
  business_id: number;
  employee_id: number;
  employee_name?: string;
  employee_no?: string;
  template_name: string;
  period_start: string;
  period_end: string;
  date_paid: string;
  lines: PayslipLine[];
  gross_cents: number;
  ote_cents: number;
  tax_cents: number;
  tax_method: TaxMethod;
  scale_id: number | null;
  super_cents: number;
  net_cents: number;
  hours: number;
  base_rate_cents?: number;
  ytd_gross_cents: number;
  ytd_tax_cents: number;
  ytd_super_cents: number;
  leave: PayslipLeaveRow[];
  unpaid_hours?: number;
  can_mutate?: boolean;
  mutate_blocked_reason?: string;
}

export interface Fee {
  id: number;
  business_id: number;
  name: string;
  charging: string;
  type: string;
  value_cents: number;
  price_mode: PriceMode;
  /** Display name from chart_accounts join. */
  account_name: string;
  account_id?: number | null;
  active: number;
}

export interface ChartAccountDescriptionPreset {
  description: string;
  /** GST-exclusive cents; null means no preset unit price. */
  unit_price_cents: number | null;
}

export interface ChartAccount {
  id: number;
  business_id: number;
  number: number;
  name: string;
  type: 'Income' | 'Expense';
  tax_mode: string;
  category: string;
  hidden: number;
  system: number;
  description: string;
  mnemonic?: string | null;
  descriptions?: string[];
  description_presets?: ChartAccountDescriptionPreset[];
}

export interface TemplateRecord {
  id: number;
  business_id: number;
  kind: 'invoice' | 'bill' | 'payslip';
  name: string;
  file_name: string;
  file_path: string | null;
  updated_on: string;
  is_default: number;
}

export interface NotificationItem {
  key: string;
  group: 'Money' | 'Jobs' | 'People' | 'System';
  level: 'Urgent' | 'Soon' | 'Info';
  text: string;
  target: string;
}

export interface BackupStatus {
  status: 'Failed' | 'Off' | 'Overdue' | 'Due' | 'Backed up';
  colour: 'r' | 'n' | 'o' | 'g';
  text: string;
  lastAt: string | null;
  nextText: string;
  driveLinked: boolean;
  driveStatus: 'Not connected' | 'Connected' | 'Pending' | 'Uploaded' | 'Failed';
  driveText: string;
  driveError: string | null;
  driveFolderUrl: string | null;
  driveClientId: string;
  driveHasSecret: boolean;
}

export interface BackupRow {
  id: number;
  at: string;
  size_bytes: number;
  result: 'Success' | 'Failed';
  file_path: string;
}

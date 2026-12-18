-- Soft-delete / void columns, audit hash chain, updated_at stamps.

ALTER TABLE bills ADD COLUMN voided_at TEXT;
ALTER TABLE bills ADD COLUMN voided_reason TEXT;
ALTER TABLE bills ADD COLUMN replaced_by INTEGER REFERENCES bills(bill_no);

ALTER TABLE transactions ADD COLUMN voided_at TEXT;
ALTER TABLE transactions ADD COLUMN voided_reason TEXT;
ALTER TABLE transactions ADD COLUMN replaced_by INTEGER REFERENCES transactions(audit_no);

CREATE INDEX IF NOT EXISTS idx_bills_not_voided
  ON bills(business_id, due_date DESC, bill_no DESC) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_transactions_not_voided
  ON transactions(business_id, date DESC, audit_no DESC) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bills_fk_replaced_by ON bills(replaced_by);
CREATE INDEX IF NOT EXISTS idx_transactions_fk_replaced_by ON transactions(replaced_by);

ALTER TABLE audit_log ADD COLUMN prev_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE audit_log ADD COLUMN row_hash TEXT NOT NULL DEFAULT '';

-- Legacy rows keep empty hashes; new rows (via addAudit) form a chain from the last hashed row.

-- updated_at on core tables
-- ALTER TABLE ADD COLUMN only allows constant defaults on older SQLite (Electron builds);
-- backfill with datetime('now'), then rely on UPDATE triggers below.
ALTER TABLE contacts ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE employee_profiles ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE bills ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE fees ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE chart_accounts ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE templates ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE leave_entries ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE tax_codes ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE tax_scales ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE list_items ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';

UPDATE contacts SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE employee_profiles SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE properties SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE jobs SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE tasks SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE invoices SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE bills SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE fees SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE chart_accounts SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE templates SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE businesses SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE leave_entries SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE tax_codes SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE tax_scales SET updated_at = datetime('now') WHERE updated_at = '';
UPDATE list_items SET updated_at = datetime('now') WHERE updated_at = '';

CREATE TRIGGER IF NOT EXISTS trg_contacts_updated_at AFTER UPDATE ON contacts
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE contacts SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_employee_profiles_updated_at AFTER UPDATE ON employee_profiles
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE employee_profiles SET updated_at = datetime('now') WHERE contact_id = NEW.contact_id; END;
CREATE TRIGGER IF NOT EXISTS trg_properties_updated_at AFTER UPDATE ON properties
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE properties SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_updated_at AFTER UPDATE ON jobs
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE jobs SET updated_at = datetime('now') WHERE job_no = NEW.job_no; END;
CREATE TRIGGER IF NOT EXISTS trg_tasks_updated_at AFTER UPDATE ON tasks
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE tasks SET updated_at = datetime('now') WHERE task_no = NEW.task_no; END;
CREATE TRIGGER IF NOT EXISTS trg_invoices_updated_at AFTER UPDATE ON invoices
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE invoices SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_bills_updated_at AFTER UPDATE ON bills
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE bills SET updated_at = datetime('now') WHERE bill_no = NEW.bill_no; END;
CREATE TRIGGER IF NOT EXISTS trg_fees_updated_at AFTER UPDATE ON fees
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE fees SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_chart_accounts_updated_at AFTER UPDATE ON chart_accounts
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE chart_accounts SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_templates_updated_at AFTER UPDATE ON templates
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE templates SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_businesses_updated_at AFTER UPDATE ON businesses
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE businesses SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_leave_entries_updated_at AFTER UPDATE ON leave_entries
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE leave_entries SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_tax_codes_updated_at AFTER UPDATE ON tax_codes
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE tax_codes SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_tax_scales_updated_at AFTER UPDATE ON tax_scales
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE tax_scales SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS trg_list_items_updated_at AFTER UPDATE ON list_items
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE list_items SET updated_at = datetime('now') WHERE id = NEW.id; END;

-- Tamper-evident audit log (only business_id -> NULL allowed on business delete)
CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_update
BEFORE UPDATE ON audit_log
FOR EACH ROW
WHEN NOT (
  OLD.business_id IS NOT NULL AND NEW.business_id IS NULL
  AND NEW.audit_no = OLD.audit_no AND NEW.at = OLD.at AND NEW.text = OLD.text
  AND IFNULL(NEW.prev_hash,'') = IFNULL(OLD.prev_hash,'')
  AND IFNULL(NEW.row_hash,'') = IFNULL(OLD.row_hash,'')
  AND IFNULL(NEW.contact_id, -1) = IFNULL(OLD.contact_id, -1)
)
BEGIN
  SELECT RAISE(ABORT, 'audit_log is immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log cannot be deleted');
END;

-- Issued invoice immutability (amounts); allow paid_date, draft->issued, business_id move, first snapshot write
CREATE TRIGGER IF NOT EXISTS trg_invoices_issued_immutable
BEFORE UPDATE ON invoices
FOR EACH ROW
WHEN OLD.is_draft = 0
 AND (
   NEW.net_cents != OLD.net_cents OR NEW.gst_cents != OLD.gst_cents OR NEW.total_cents != OLD.total_cents
   OR NEW.number != OLD.number OR NEW.client_id != OLD.client_id OR NEW.price_mode != OLD.price_mode
   OR (OLD.doc_snapshot_json IS NOT NULL AND NEW.doc_snapshot_json IS NOT OLD.doc_snapshot_json)
 )
 AND NEW.paid_date IS OLD.paid_date
 AND NEW.business_id = OLD.business_id
BEGIN
  SELECT RAISE(ABORT, 'issued invoice amounts are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_invoice_lines_issued_immutable
BEFORE UPDATE ON invoice_lines
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM invoices i WHERE i.id = OLD.invoice_id AND i.is_draft = 0)
BEGIN
  SELECT RAISE(ABORT, 'issued invoice lines are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_invoice_lines_issued_no_delete
BEFORE DELETE ON invoice_lines
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM invoices i WHERE i.id = OLD.invoice_id AND i.is_draft = 0)
BEGIN
  SELECT RAISE(ABORT, 'issued invoice lines cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_payslips_immutable
BEFORE UPDATE ON payslips
FOR EACH ROW
WHEN NEW.gross_cents != OLD.gross_cents OR NEW.tax_cents != OLD.tax_cents
  OR NEW.net_cents != OLD.net_cents OR NEW.super_cents != OLD.super_cents
  OR NEW.lines_json != OLD.lines_json
BEGIN
  SELECT RAISE(ABORT, 'payslips are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_payslips_no_delete
BEFORE DELETE ON payslips
BEGIN
  SELECT RAISE(ABORT, 'payslips cannot be deleted');
END;

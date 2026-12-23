-- Jobs workflow schema. Status values 0–5 stay unchanged.
-- 6 = On hold, 7 = Cancelled.
-- The jobs table is rebuilt so the status check can include 6 and 7.
-- Foreign keys must be off before this file runs: DROP TABLE jobs would
-- otherwise cascade-delete job_photos.

PRAGMA foreign_keys = OFF;

CREATE TABLE jobs_new (
  job_no INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  summary TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  property_id INTEGER NOT NULL REFERENCES properties(id),
  client_id INTEGER NOT NULL REFERENCES contacts(id),
  assigned_contact_id INTEGER REFERENCES contacts(id),
  due_date TEXT,
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('Urgent','High','Medium','Low')),
  status INTEGER NOT NULL DEFAULT 0 CHECK(status BETWEEN 0 AND 7),
  quote_price_mode TEXT NOT NULL DEFAULT 'inclusive' CHECK(quote_price_mode IN ('inclusive','exclusive')),
  quote_net_cents INTEGER NOT NULL DEFAULT 0 CHECK(quote_net_cents >= 0),
  quote_gst_cents INTEGER NOT NULL DEFAULT 0 CHECK(quote_gst_cents >= 0),
  quote_total_cents INTEGER NOT NULL DEFAULT 0 CHECK(quote_total_cents >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(cost_cents >= 0),
  reported_by TEXT NOT NULL DEFAULT 'Client',
  access TEXT NOT NULL DEFAULT 'Client',
  work_order_notes TEXT NOT NULL DEFAULT '',
  completion_report TEXT NOT NULL DEFAULT '',
  template_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT '',
  start_date TEXT,
  estimated_hours REAL NOT NULL DEFAULT 0 CHECK(estimated_hours >= 0),
  quote_needed INTEGER NOT NULL DEFAULT 1 CHECK(quote_needed IN (0, 1)),
  template_snapshot_json TEXT NOT NULL DEFAULT '',
  hold_from_status INTEGER,
  cancel_reason TEXT NOT NULL DEFAULT ''
);

INSERT INTO jobs_new (
  job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
  due_date, priority, status, quote_price_mode, quote_net_cents, quote_gst_cents,
  quote_total_cents, cost_cents, reported_by, access, work_order_notes, completion_report,
  template_name, created_at, updated_at, start_date, estimated_hours, quote_needed,
  template_snapshot_json, hold_from_status, cancel_reason
)
SELECT
  job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
  due_date, priority, status, quote_price_mode, quote_net_cents, quote_gst_cents,
  quote_total_cents, cost_cents, reported_by, access, work_order_notes, completion_report,
  template_name, created_at, updated_at, NULL, 0, 1,
  '', NULL, ''
FROM jobs;

-- Other tables have triggers and a view that name jobs. Drop those before the
-- rename, then recreate them, otherwise SQLite rejects the rename.
DROP TRIGGER IF EXISTS trg_tasks_xbiz_ins;
DROP TRIGGER IF EXISTS trg_tasks_xbiz_upd;
DROP TRIGGER IF EXISTS trg_invoices_xbiz_ins;
DROP TRIGGER IF EXISTS trg_invoices_xbiz_upd;
DROP TRIGGER IF EXISTS trg_bills_xbiz_ins;
DROP TRIGGER IF EXISTS trg_bills_xbiz_upd;
DROP VIEW IF EXISTS v_cross_business_refs;
-- These leave triggers refer to NEW.business_id, which leave_entries does not have.
-- SQLite recompiles them during the jobs rename, so they must be replaced first.
DROP TRIGGER IF EXISTS trg_leave_xbiz_ins;
DROP TRIGGER IF EXISTS trg_leave_xbiz_upd;

DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status ON jobs(business_id, status);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_status_no ON jobs(business_id, status, job_no);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_assigned ON jobs(assigned_contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_client ON jobs(client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_property ON jobs(property_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_assigned ON jobs(business_id, assigned_contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_client ON jobs(business_id, client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_property ON jobs(business_id, property_id);

CREATE TRIGGER IF NOT EXISTS trg_jobs_updated_at AFTER UPDATE ON jobs
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE jobs SET updated_at = datetime('now') WHERE job_no = NEW.job_no; END;

DROP TRIGGER IF EXISTS trg_jobs_fts_ai;
DROP TRIGGER IF EXISTS trg_jobs_fts_ad;
DROP TRIGGER IF EXISTS trg_jobs_fts_au;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_ai AFTER INSERT ON jobs BEGIN
  INSERT INTO search_fts_jobs(rowid, body, business_id)
  VALUES (new.job_no, '#' || new.job_no || ' ' || new.summary, new.business_id);
END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_ad AFTER DELETE ON jobs BEGIN
  DELETE FROM search_fts_jobs WHERE rowid = old.job_no;
END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_au AFTER UPDATE OF summary, business_id ON jobs BEGIN
  DELETE FROM search_fts_jobs WHERE rowid = old.job_no;
  INSERT INTO search_fts_jobs(rowid, body, business_id)
  VALUES (new.job_no, '#' || new.job_no || ' ' || new.summary, new.business_id);
END;

CREATE TRIGGER IF NOT EXISTS trg_jobs_xbiz_client
BEFORE INSERT ON jobs
FOR EACH ROW
WHEN NEW.client_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM contacts c WHERE c.id = NEW.client_id AND c.business_id = NEW.business_id
)
BEGIN SELECT RAISE(ABORT, 'cross-business client_id on jobs'); END;

CREATE TRIGGER IF NOT EXISTS trg_jobs_xbiz_client_u
BEFORE UPDATE OF client_id, property_id, assigned_contact_id ON jobs
FOR EACH ROW
WHEN (NEW.client_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.client_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.assigned_contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.assigned_contact_id AND c.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on jobs'); END;

CREATE TRIGGER IF NOT EXISTS trg_jobs_xbiz_ins_prop
BEFORE INSERT ON jobs
FOR EACH ROW
WHEN NEW.property_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id
)
BEGIN SELECT RAISE(ABORT, 'cross-business property_id on jobs'); END;

CREATE TRIGGER IF NOT EXISTS trg_tasks_xbiz_ins
BEFORE INSERT ON tasks
FOR EACH ROW
WHEN (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
  OR (NEW.contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.assignee_contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.assignee_contact_id AND c.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on tasks'); END;

CREATE TRIGGER IF NOT EXISTS trg_tasks_xbiz_upd
BEFORE UPDATE OF job_no, contact_id, property_id, assignee_contact_id ON tasks
FOR EACH ROW
WHEN (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
  OR (NEW.contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.assignee_contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.assignee_contact_id AND c.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on tasks'); END;

CREATE TRIGGER IF NOT EXISTS trg_invoices_xbiz_ins
BEFORE INSERT ON invoices
FOR EACH ROW
WHEN (NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.client_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on invoices'); END;

CREATE TRIGGER IF NOT EXISTS trg_invoices_xbiz_upd
BEFORE UPDATE OF client_id, property_id, job_no ON invoices
FOR EACH ROW
WHEN (NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.client_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on invoices'); END;

CREATE TRIGGER IF NOT EXISTS trg_bills_xbiz_ins
BEFORE INSERT ON bills
FOR EACH ROW
WHEN (NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.supplier_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
  OR (NEW.chart_account_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM chart_accounts ca WHERE ca.id = NEW.chart_account_id AND ca.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on bills'); END;

CREATE TRIGGER IF NOT EXISTS trg_bills_xbiz_upd
BEFORE UPDATE OF supplier_id, property_id, job_no, chart_account_id ON bills
FOR EACH ROW
WHEN (NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.supplier_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
  OR (NEW.chart_account_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM chart_accounts ca WHERE ca.id = NEW.chart_account_id AND ca.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on bills'); END;

CREATE TRIGGER IF NOT EXISTS trg_leave_xbiz_ins
BEFORE INSERT ON leave_entries
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id)
BEGIN SELECT RAISE(ABORT, 'cross-business contact_id on leave_entries'); END;

CREATE TRIGGER IF NOT EXISTS trg_leave_xbiz_upd
BEFORE UPDATE OF contact_id ON leave_entries
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id)
BEGIN SELECT RAISE(ABORT, 'cross-business contact_id on leave_entries'); END;

CREATE VIEW IF NOT EXISTS v_cross_business_refs AS
SELECT 'jobs.client_id' AS ref, j.job_no AS id
FROM jobs j JOIN contacts c ON c.id = j.client_id WHERE c.business_id != j.business_id
UNION ALL
SELECT 'jobs.property_id', j.job_no
FROM jobs j JOIN properties p ON p.id = j.property_id WHERE p.business_id != j.business_id
UNION ALL
SELECT 'invoices.client_id', i.id
FROM invoices i JOIN contacts c ON c.id = i.client_id WHERE c.business_id != i.business_id
UNION ALL
SELECT 'bills.supplier_id', b.bill_no
FROM bills b JOIN contacts c ON c.id = b.supplier_id WHERE c.business_id != b.business_id
UNION ALL
SELECT 'tasks.contact_id', t.task_no
FROM tasks t JOIN contacts c ON c.id = t.contact_id WHERE c.business_id != t.business_id
UNION ALL
SELECT 'payslips.employee_id', p.id
FROM payslips p JOIN contacts c ON c.id = p.employee_id WHERE c.business_id != p.business_id;

ALTER TABLE job_photos ADD COLUMN kind TEXT NOT NULL DEFAULT 'before';

ALTER TABLE preset_templates ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE preset_templates ADD COLUMN job_type TEXT NOT NULL DEFAULT '';
ALTER TABLE preset_templates ADD COLUMN default_priority TEXT NOT NULL DEFAULT 'Medium';
ALTER TABLE preset_templates ADD COLUMN estimated_hours REAL NOT NULL DEFAULT 0;
ALTER TABLE preset_templates ADD COLUMN quote_needed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE preset_templates ADD COLUMN custom_fields_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE preset_templates ADD COLUMN checklist_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE preset_templates ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';

UPDATE preset_templates SET updated_at = datetime('now') WHERE updated_at = '';

CREATE TRIGGER IF NOT EXISTS trg_preset_templates_updated_at AFTER UPDATE ON preset_templates
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE preset_templates SET updated_at = datetime('now') WHERE id = NEW.id; END;

PRAGMA foreign_key_check;

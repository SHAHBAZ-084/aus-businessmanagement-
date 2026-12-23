-- Scheduled inspections reuse the tasks table.
-- Existing simple tasks and job-linked tasks stay as kind = 'task'.
-- Status 4 = Cancelled. Statuses 0–3 are unchanged.
-- Foreign keys must be off before this file runs: DROP TABLE tasks would
-- otherwise fail while triggers and the cross-business view still name tasks.

PRAGMA foreign_keys = OFF;

CREATE TABLE tasks_new (
  task_no INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  summary TEXT NOT NULL,
  property_id INTEGER REFERENCES properties(id),
  contact_id INTEGER REFERENCES contacts(id),
  assignee TEXT NOT NULL DEFAULT 'Admin',
  assignee_contact_id INTEGER REFERENCES contacts(id),
  due_date TEXT,
  due_hour INTEGER,
  status INTEGER NOT NULL DEFAULT 0 CHECK(status BETWEEN 0 AND 4),
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High','Medium','Low')),
  job_no INTEGER REFERENCES jobs(job_no),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'task' CHECK(kind IN ('task','inspection')),
  template_id INTEGER REFERENCES preset_templates(id),
  template_name TEXT NOT NULL DEFAULT '',
  template_snapshot_json TEXT NOT NULL DEFAULT '',
  repeat_rule TEXT NOT NULL DEFAULT 'once' CHECK(repeat_rule IN ('once','weekly','fortnightly','monthly','quarterly','yearly')),
  series_id INTEGER,
  next_created INTEGER NOT NULL DEFAULT 0 CHECK(next_created IN (0, 1)),
  due_time TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT ''
);

INSERT INTO tasks_new (
  task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
  due_date, due_hour, status, priority, job_no, created_at, updated_at,
  kind, template_id, template_name, template_snapshot_json, repeat_rule, series_id,
  next_created, due_time, cancel_reason
)
SELECT
  task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
  due_date, due_hour, status, priority, job_no, created_at, updated_at,
  'task', NULL, '', '', 'once', NULL,
  0,
  CASE WHEN due_hour IS NOT NULL THEN printf('%02d:00', due_hour) ELSE '' END,
  ''
FROM tasks;

DROP TRIGGER IF EXISTS trg_tasks_xbiz_ins;
DROP TRIGGER IF EXISTS trg_tasks_xbiz_upd;
DROP TRIGGER IF EXISTS trg_tasks_updated_at;
DROP TRIGGER IF EXISTS trg_invoices_xbiz_ins;
DROP TRIGGER IF EXISTS trg_invoices_xbiz_upd;
DROP TRIGGER IF EXISTS trg_bills_xbiz_ins;
DROP TRIGGER IF EXISTS trg_bills_xbiz_upd;
DROP TRIGGER IF EXISTS trg_jobs_xbiz_client;
DROP TRIGGER IF EXISTS trg_jobs_xbiz_client_u;
DROP TRIGGER IF EXISTS trg_jobs_xbiz_ins_prop;
DROP TRIGGER IF EXISTS trg_leave_xbiz_ins;
DROP TRIGGER IF EXISTS trg_leave_xbiz_upd;
DROP VIEW IF EXISTS v_cross_business_refs;

DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;

CREATE INDEX IF NOT EXISTS idx_tasks_biz_status_due ON tasks(business_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_job ON tasks(job_no);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_contact ON tasks(contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_property ON tasks(property_id);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_assignee_contact ON tasks(assignee_contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_job ON tasks(business_id, job_no);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_contact ON tasks(business_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_property ON tasks(business_id, property_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_assignee_contact ON tasks(business_id, assignee_contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_kind_status ON tasks(business_id, kind, status);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_template ON tasks(template_id);
CREATE INDEX IF NOT EXISTS idx_tasks_series ON tasks(series_id);

CREATE TRIGGER IF NOT EXISTS trg_tasks_updated_at AFTER UPDATE ON tasks
WHEN NEW.updated_at = OLD.updated_at
BEGIN UPDATE tasks SET updated_at = datetime('now') WHERE task_no = NEW.task_no; END;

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
  OR (NEW.template_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM preset_templates pt WHERE pt.id = NEW.template_id AND pt.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on tasks'); END;

CREATE TRIGGER IF NOT EXISTS trg_tasks_xbiz_upd
BEFORE UPDATE OF job_no, contact_id, property_id, assignee_contact_id, template_id ON tasks
FOR EACH ROW
WHEN (NEW.job_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.job_no = NEW.job_no AND j.business_id = NEW.business_id))
  OR (NEW.contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.assignee_contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.assignee_contact_id AND c.business_id = NEW.business_id))
  OR (NEW.template_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM preset_templates pt WHERE pt.id = NEW.template_id AND pt.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on tasks'); END;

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

ALTER TABLE jobs ADD COLUMN inspection_task_no INTEGER REFERENCES tasks(task_no);
ALTER TABLE jobs ADD COLUMN inspection_item_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_jobs_fk_inspection_task ON jobs(inspection_task_no);

CREATE TABLE IF NOT EXISTS inspection_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_no INTEGER NOT NULL REFERENCES tasks(task_no) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_inspection_photos_task ON inspection_photos(task_no, item_id);

PRAGMA foreign_key_check;

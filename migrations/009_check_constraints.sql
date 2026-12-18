-- Normalise invalid enum/boolean values, then rebuild jobs + tasks with CHECKs.
-- Full matrix documented in docs/DB-CONSTRAINTS.md.

UPDATE jobs SET status = 0 WHERE status NOT BETWEEN 0 AND 5;
UPDATE jobs SET priority = 'Medium' WHERE priority NOT IN ('Urgent','High','Medium','Low');
UPDATE jobs SET quote_price_mode = 'inclusive'
  WHERE quote_price_mode NOT IN ('inclusive','exclusive');

UPDATE tasks SET status = 0 WHERE status NOT BETWEEN 0 AND 3;
UPDATE tasks SET priority = 'Medium' WHERE priority NOT IN ('High','Medium','Low');

UPDATE invoices SET price_mode = 'inclusive' WHERE price_mode NOT IN ('inclusive','exclusive');
UPDATE invoices SET is_draft = 0 WHERE is_draft NOT IN (0,1);
UPDATE invoices SET net_cents = 0 WHERE net_cents < 0;
UPDATE invoices SET gst_cents = 0 WHERE gst_cents < 0;
UPDATE invoices SET total_cents = 0 WHERE total_cents < 0;

UPDATE bills SET price_mode = 'inclusive' WHERE price_mode NOT IN ('inclusive','exclusive');
UPDATE bills SET net_cents = 0 WHERE net_cents < 0;
UPDATE bills SET gst_cents = 0 WHERE gst_cents < 0;
UPDATE bills SET total_cents = 0 WHERE total_cents < 0;

UPDATE fees SET price_mode = 'inclusive' WHERE price_mode NOT IN ('inclusive','exclusive');
UPDATE payslips SET tax_method = 'fallback' WHERE tax_method NOT IN ('table','fallback','override');

UPDATE contacts SET price_mode_default = NULL
WHERE price_mode_default IS NOT NULL AND price_mode_default NOT IN ('inclusive','exclusive');
UPDATE contacts SET archived = 0 WHERE archived NOT IN (0,1);
UPDATE contacts SET gst_registered = 1 WHERE gst_registered NOT IN (0,1);

UPDATE invoice_lines SET quantity = 1 WHERE quantity <= 0;
UPDATE bill_lines SET quantity = 1 WHERE quantity <= 0;

-- Rebuild jobs with CHECKs (FTS triggers recreated after)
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
  status INTEGER NOT NULL DEFAULT 0 CHECK(status BETWEEN 0 AND 5),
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
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO jobs_new SELECT
  job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
  due_date, priority, status, quote_price_mode, quote_net_cents, quote_gst_cents,
  quote_total_cents, cost_cents, reported_by, access, work_order_notes, completion_report,
  template_name, created_at
FROM jobs;

DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status_no ON jobs(business_id, status, job_no);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_assigned ON jobs(assigned_contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_client ON jobs(client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_property ON jobs(property_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_assigned ON jobs(business_id, assigned_contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_client ON jobs(business_id, client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_property ON jobs(business_id, property_id);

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
  status INTEGER NOT NULL DEFAULT 0 CHECK(status BETWEEN 0 AND 3),
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High','Medium','Low')),
  job_no INTEGER REFERENCES jobs(job_no),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO tasks_new SELECT
  task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
  due_date, due_hour, status, priority, job_no, created_at
FROM tasks;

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

-- Recreate FTS job triggers from 003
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

PRAGMA foreign_key_check;
PRAGMA foreign_keys = ON;

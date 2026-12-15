-- Performance / integrity migration (do not edit 001_init.sql).
-- Indexes justified by list/report/WHERE patterns in src/main/services.

-- Child / FK indexes
CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice ON invoice_lines(invoice_id);
CREATE INDEX IF NOT EXISTS idx_bill_lines_bill ON bill_lines(bill_no);
CREATE INDEX IF NOT EXISTS idx_contact_documents_contact ON contact_documents(contact_id);
CREATE INDEX IF NOT EXISTS idx_contact_documents_expires ON contact_documents(expires) WHERE expires != '';
CREATE INDEX IF NOT EXISTS idx_contact_attachments_contact ON contact_attachments(contact_id);
CREATE INDEX IF NOT EXISTS idx_leave_openings_employee ON leave_openings(employee_id);
CREATE INDEX IF NOT EXISTS idx_leave_entries_contact_dates ON leave_entries(contact_id, first_day, last_day);
CREATE INDEX IF NOT EXISTS idx_job_photos_job ON job_photos(job_no);
CREATE INDEX IF NOT EXISTS idx_tax_scale_rows_scale ON tax_scale_rows(scale_id);
CREATE INDEX IF NOT EXISTS idx_properties_owner ON properties(owner_contact_id);
CREATE INDEX IF NOT EXISTS idx_dismissed_notifications_biz ON dismissed_notifications(business_id);

-- List / filter / sort composites (equality, then range/sort)
CREATE INDEX IF NOT EXISTS idx_contacts_biz_type_name ON contacts(business_id, type, name) WHERE archived = 0;
CREATE INDEX IF NOT EXISTS idx_contacts_biz_archived ON contacts(business_id, archived);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_status_due ON tasks(business_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_status_no ON jobs(business_id, status, job_no);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_client ON invoices(business_id, client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_issue_id ON invoices(business_id, issue_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_bills_biz_supplier ON bills(business_id, supplier_id);
CREATE INDEX IF NOT EXISTS idx_bills_biz_due_no ON bills(business_id, due_date DESC, bill_no DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_biz_date_audit ON transactions(business_id, date DESC, audit_no DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_invoice ON transactions(invoice_id);
CREATE INDEX IF NOT EXISTS idx_transactions_bill ON transactions(bill_no);
CREATE INDEX IF NOT EXISTS idx_payslips_employee_paid ON payslips(employee_id, date_paid);
CREATE INDEX IF NOT EXISTS idx_payslips_biz_paid ON payslips(business_id, date_paid DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_biz_at ON audit_log(business_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_list_items_key_active ON list_items(list_key, active, sort);

-- Partial indexes for hot unpaid subsets
CREATE INDEX IF NOT EXISTS idx_invoices_unpaid_issued
  ON invoices(business_id, due_date, id)
  WHERE paid_date IS NULL AND is_draft = 0;
CREATE INDEX IF NOT EXISTS idx_bills_unpaid
  ON bills(business_id, due_date, bill_no)
  WHERE paid_date IS NULL;

-- FTS5 for search (prefix-friendly; kept in sync by triggers)
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  business_id UNINDEXED,
  body,
  tokenize = 'porter unicode61'
);

-- Seed FTS from existing rows (table is empty on first create; migration runs once)
INSERT INTO search_fts(entity_type, entity_id, business_id, body)
SELECT 'contact', id, business_id,
       name || ' ' || folio_code || ' ' || IFNULL(email,'') || ' ' || IFNULL(mobile,'') || ' ' || IFNULL(company,'')
FROM contacts WHERE archived = 0;

INSERT INTO search_fts(entity_type, entity_id, business_id, body)
SELECT 'job', job_no, business_id, '#' || job_no || ' ' || summary
FROM jobs;

INSERT INTO search_fts(entity_type, entity_id, business_id, body)
SELECT 'invoice', id, business_id, number || ' ' || IFNULL(reference,'')
FROM invoices;

INSERT INTO search_fts(entity_type, entity_id, business_id, body)
SELECT 'bill', bill_no, business_id, '#' || bill_no || ' ' || IFNULL(reference,'') || ' ' || IFNULL(details,'')
FROM bills;

-- Contact sync triggers
CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_ai AFTER INSERT ON contacts BEGIN
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('contact', new.id, new.business_id,
    new.name || ' ' || new.folio_code || ' ' || IFNULL(new.email,'') || ' ' || IFNULL(new.mobile,'') || ' ' || IFNULL(new.company,''));
END;
CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_ad AFTER DELETE ON contacts BEGIN
  DELETE FROM search_fts WHERE entity_type = 'contact' AND entity_id = old.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_au AFTER UPDATE ON contacts BEGIN
  DELETE FROM search_fts WHERE entity_type = 'contact' AND entity_id = old.id;
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('contact', new.id, new.business_id,
    new.name || ' ' || new.folio_code || ' ' || IFNULL(new.email,'') || ' ' || IFNULL(new.mobile,'') || ' ' || IFNULL(new.company,''));
END;

-- Job sync triggers
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_ai AFTER INSERT ON jobs BEGIN
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('job', new.job_no, new.business_id, '#' || new.job_no || ' ' || new.summary);
END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_ad AFTER DELETE ON jobs BEGIN
  DELETE FROM search_fts WHERE entity_type = 'job' AND entity_id = old.job_no;
END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_au AFTER UPDATE ON jobs BEGIN
  DELETE FROM search_fts WHERE entity_type = 'job' AND entity_id = old.job_no;
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('job', new.job_no, new.business_id, '#' || new.job_no || ' ' || new.summary);
END;

-- Invoice sync triggers
CREATE TRIGGER IF NOT EXISTS trg_invoices_fts_ai AFTER INSERT ON invoices BEGIN
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('invoice', new.id, new.business_id, new.number || ' ' || IFNULL(new.reference,''));
END;
CREATE TRIGGER IF NOT EXISTS trg_invoices_fts_ad AFTER DELETE ON invoices BEGIN
  DELETE FROM search_fts WHERE entity_type = 'invoice' AND entity_id = old.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_invoices_fts_au AFTER UPDATE ON invoices BEGIN
  DELETE FROM search_fts WHERE entity_type = 'invoice' AND entity_id = old.id;
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('invoice', new.id, new.business_id, new.number || ' ' || IFNULL(new.reference,''));
END;

-- Bill sync triggers
CREATE TRIGGER IF NOT EXISTS trg_bills_fts_ai AFTER INSERT ON bills BEGIN
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('bill', new.bill_no, new.business_id, '#' || new.bill_no || ' ' || IFNULL(new.reference,'') || ' ' || IFNULL(new.details,''));
END;
CREATE TRIGGER IF NOT EXISTS trg_bills_fts_ad AFTER DELETE ON bills BEGIN
  DELETE FROM search_fts WHERE entity_type = 'bill' AND entity_id = old.bill_no;
END;
CREATE TRIGGER IF NOT EXISTS trg_bills_fts_au AFTER UPDATE ON bills BEGIN
  DELETE FROM search_fts WHERE entity_type = 'bill' AND entity_id = old.bill_no;
  INSERT INTO search_fts(entity_type, entity_id, business_id, body)
  VALUES ('bill', new.bill_no, new.business_id, '#' || new.bill_no || ' ' || IFNULL(new.reference,'') || ' ' || IFNULL(new.details,''));
END;

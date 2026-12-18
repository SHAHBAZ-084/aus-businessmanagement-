-- Reject cross-business FK references (INSERT / UPDATE OF ref columns).
-- Updates of business_id itself are intentionally not guarded (spec 8.9 contact move).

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

CREATE TRIGGER IF NOT EXISTS trg_transactions_xbiz_ins
BEFORE INSERT ON transactions
FOR EACH ROW
WHEN (NEW.contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.invoice_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id))
  OR (NEW.bill_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM bills b WHERE b.bill_no = NEW.bill_no AND b.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on transactions'); END;

CREATE TRIGGER IF NOT EXISTS trg_transactions_xbiz_upd
BEFORE UPDATE OF contact_id, property_id, invoice_id, bill_no ON transactions
FOR EACH ROW
WHEN (NEW.contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id))
  OR (NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.business_id = NEW.business_id))
  OR (NEW.invoice_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id))
  OR (NEW.bill_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM bills b WHERE b.bill_no = NEW.bill_no AND b.business_id = NEW.business_id))
BEGIN SELECT RAISE(ABORT, 'cross-business reference on transactions'); END;

CREATE TRIGGER IF NOT EXISTS trg_payslips_xbiz_ins
BEFORE INSERT ON payslips
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.employee_id AND c.business_id = NEW.business_id)
BEGIN SELECT RAISE(ABORT, 'cross-business employee_id on payslips'); END;

CREATE TRIGGER IF NOT EXISTS trg_payslips_xbiz_upd
BEFORE UPDATE OF employee_id ON payslips
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.employee_id AND c.business_id = NEW.business_id)
BEGIN SELECT RAISE(ABORT, 'cross-business employee_id on payslips'); END;

CREATE TRIGGER IF NOT EXISTS trg_leave_xbiz_ins
BEFORE INSERT ON leave_entries
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id)
BEGIN SELECT RAISE(ABORT, 'cross-business contact_id on leave_entries'); END;

CREATE TRIGGER IF NOT EXISTS trg_leave_xbiz_upd
BEFORE UPDATE OF contact_id ON leave_entries
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.business_id = NEW.business_id)
BEGIN SELECT RAISE(ABORT, 'cross-business contact_id on leave_entries'); END;

CREATE TRIGGER IF NOT EXISTS trg_properties_xbiz_ins
BEFORE INSERT ON properties
FOR EACH ROW
WHEN NEW.owner_contact_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM contacts c WHERE c.id = NEW.owner_contact_id AND c.business_id = NEW.business_id
)
BEGIN SELECT RAISE(ABORT, 'cross-business owner_contact_id on properties'); END;

CREATE TRIGGER IF NOT EXISTS trg_properties_xbiz_upd
BEFORE UPDATE OF owner_contact_id ON properties
FOR EACH ROW
WHEN NEW.owner_contact_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM contacts c WHERE c.id = NEW.owner_contact_id AND c.business_id = NEW.business_id
)
BEGIN SELECT RAISE(ABORT, 'cross-business owner_contact_id on properties'); END;

CREATE TRIGGER IF NOT EXISTS trg_fees_xbiz_ins
BEFORE INSERT ON fees
FOR EACH ROW
WHEN NEW.account_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM chart_accounts ca WHERE ca.id = NEW.account_id AND ca.business_id = NEW.business_id
)
BEGIN SELECT RAISE(ABORT, 'cross-business account_id on fees'); END;

CREATE TRIGGER IF NOT EXISTS trg_fees_xbiz_upd
BEFORE UPDATE OF account_id ON fees
FOR EACH ROW
WHEN NEW.account_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM chart_accounts ca WHERE ca.id = NEW.account_id AND ca.business_id = NEW.business_id
)
BEGIN SELECT RAISE(ABORT, 'cross-business account_id on fees'); END;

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

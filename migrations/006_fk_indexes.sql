-- Leading indexes on FK columns (leftmost = FK) plus composites for business-scoped lists.

-- Single-column leading (required for FK coverage)
CREATE INDEX IF NOT EXISTS idx_contacts_trade_item ON contacts(trade_item_id);
CREATE INDEX IF NOT EXISTS idx_contact_documents_doc_type ON contact_documents(doc_type_item_id);
CREATE INDEX IF NOT EXISTS idx_employee_profiles_tax_scale ON employee_profiles(tax_scale_id);
CREATE INDEX IF NOT EXISTS idx_employee_profiles_pay_type ON employee_profiles(pay_type_item_id);
CREATE INDEX IF NOT EXISTS idx_employee_profiles_role ON employee_profiles(role_item_id);
CREATE INDEX IF NOT EXISTS idx_leave_openings_leave_type ON leave_openings(leave_type_item_id);
CREATE INDEX IF NOT EXISTS idx_leave_entries_leave_type ON leave_entries(leave_type_item_id);

CREATE INDEX IF NOT EXISTS idx_jobs_fk_assigned ON jobs(assigned_contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_client ON jobs(client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_fk_property ON jobs(property_id);

CREATE INDEX IF NOT EXISTS idx_tasks_fk_job ON tasks(job_no);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_contact ON tasks(contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_fk_property ON tasks(property_id);

CREATE INDEX IF NOT EXISTS idx_preset_templates_biz ON preset_templates(business_id);

CREATE INDEX IF NOT EXISTS idx_invoices_fk_chart_account ON invoices(chart_account_id);
CREATE INDEX IF NOT EXISTS idx_invoices_fk_job ON invoices(job_no);
CREATE INDEX IF NOT EXISTS idx_invoices_fk_property ON invoices(property_id);
CREATE INDEX IF NOT EXISTS idx_invoices_fk_client ON invoices(client_id);

CREATE INDEX IF NOT EXISTS idx_invoice_lines_tax_code ON invoice_lines(tax_code_id);

CREATE INDEX IF NOT EXISTS idx_bills_fk_job ON bills(job_no);
CREATE INDEX IF NOT EXISTS idx_bills_fk_property ON bills(property_id);
CREATE INDEX IF NOT EXISTS idx_bills_fk_supplier ON bills(supplier_id);

CREATE INDEX IF NOT EXISTS idx_bill_lines_tax_code ON bill_lines(tax_code_id);

CREATE INDEX IF NOT EXISTS idx_transactions_fk_property ON transactions(property_id);
CREATE INDEX IF NOT EXISTS idx_transactions_fk_contact ON transactions(contact_id);

CREATE INDEX IF NOT EXISTS idx_payslips_scale ON payslips(scale_id);

CREATE INDEX IF NOT EXISTS idx_repeating_invoices_fk_client ON repeating_invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_repeating_invoices_biz ON repeating_invoices(business_id);

-- Composites for common business-scoped filters
CREATE INDEX IF NOT EXISTS idx_jobs_biz_assigned ON jobs(business_id, assigned_contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_client ON jobs(business_id, client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_biz_property ON jobs(business_id, property_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_job ON tasks(business_id, job_no);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_contact ON tasks(business_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_property ON tasks(business_id, property_id);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_chart ON invoices(business_id, chart_account_id);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_job ON invoices(business_id, job_no);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_property ON invoices(business_id, property_id);
CREATE INDEX IF NOT EXISTS idx_bills_biz_job ON bills(business_id, job_no);
CREATE INDEX IF NOT EXISTS idx_bills_biz_property ON bills(business_id, property_id);
CREATE INDEX IF NOT EXISTS idx_transactions_biz_contact_date ON transactions(business_id, contact_id, date);
CREATE INDEX IF NOT EXISTS idx_transactions_biz_property ON transactions(business_id, property_id);
CREATE INDEX IF NOT EXISTS idx_repeating_invoices_biz_client ON repeating_invoices(business_id, client_id);

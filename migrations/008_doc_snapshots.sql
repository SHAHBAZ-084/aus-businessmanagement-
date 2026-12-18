-- Immutable print snapshots for issued/saved documents.
ALTER TABLE invoices ADD COLUMN doc_snapshot_json TEXT;
ALTER TABLE bills ADD COLUMN doc_snapshot_json TEXT;
ALTER TABLE payslips ADD COLUMN doc_snapshot_json TEXT;

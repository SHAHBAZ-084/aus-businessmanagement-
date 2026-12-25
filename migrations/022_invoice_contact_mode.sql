-- Remember whether an invoice was addressed to the owner or the company.
ALTER TABLE invoices ADD COLUMN contact_mode TEXT NOT NULL DEFAULT 'Owner'
  CHECK(contact_mode IN ('Owner', 'Company'));

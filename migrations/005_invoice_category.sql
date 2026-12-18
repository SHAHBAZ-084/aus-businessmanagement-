-- Per chart-of-accounts invoice sequences (category codes like 100 → 00001001).
CREATE TABLE IF NOT EXISTS invoice_category_counters (
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  account_number INTEGER NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (business_id, account_number)
);

CREATE INDEX IF NOT EXISTS idx_invoice_cat_biz
  ON invoice_category_counters(business_id, account_number);

ALTER TABLE invoices ADD COLUMN chart_account_id INTEGER REFERENCES chart_accounts(id);

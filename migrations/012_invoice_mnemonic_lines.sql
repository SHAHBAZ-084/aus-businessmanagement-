-- Chart-of-accounts mnemonic, invoice ref code snapshot, invoice line qty/hrs mode.
-- Backfill mnemonic and invoice_ref_code as NULL (do not guess).

ALTER TABLE chart_accounts ADD COLUMN mnemonic TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_chart_accounts_biz_mnemonic
  ON chart_accounts(business_id, mnemonic)
  WHERE mnemonic IS NOT NULL AND mnemonic != '';

ALTER TABLE invoices ADD COLUMN invoice_ref_code TEXT;

ALTER TABLE invoice_lines ADD COLUMN line_mode TEXT NOT NULL DEFAULT 'qty'
  CHECK(line_mode IN ('qty','hrs'));

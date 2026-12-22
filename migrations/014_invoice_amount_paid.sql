-- Track partial invoice receipts. Paid invoices keep their full total as received.

ALTER TABLE invoices ADD COLUMN amount_paid_cents INTEGER NOT NULL DEFAULT 0;

UPDATE invoices
SET amount_paid_cents = total_cents
WHERE paid_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_invoices_open_balance
  ON invoices(business_id, due_date, id)
  WHERE is_draft = 0 AND amount_paid_cents < total_cents;

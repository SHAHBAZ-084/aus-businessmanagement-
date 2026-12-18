-- Replace text links with real FK ids (backfill then leave old text unused).

-- bills.chart_account -> chart_account_id
ALTER TABLE bills ADD COLUMN chart_account_id INTEGER REFERENCES chart_accounts(id);

UPDATE bills
SET chart_account_id = (
  SELECT ca.id FROM chart_accounts ca
  WHERE ca.business_id = bills.business_id
    AND (
      ca.name = bills.chart_account
      OR CAST(ca.number AS TEXT) = bills.chart_account
      OR printf('%d', ca.number) = bills.chart_account
    )
  LIMIT 1
)
WHERE IFNULL(chart_account, '') != '' AND chart_account_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_bills_fk_chart_account_id ON bills(chart_account_id);
CREATE INDEX IF NOT EXISTS idx_bills_biz_chart_account_id ON bills(business_id, chart_account_id);

-- fees.account_name -> account_id
ALTER TABLE fees ADD COLUMN account_id INTEGER REFERENCES chart_accounts(id);

UPDATE fees
SET account_id = (
  SELECT ca.id FROM chart_accounts ca
  WHERE ca.business_id = fees.business_id
    AND ca.name = fees.account_name
  LIMIT 1
)
WHERE IFNULL(account_name, '') != '' AND account_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_fees_fk_account_id ON fees(account_id);
CREATE INDEX IF NOT EXISTS idx_fees_biz_account_id ON fees(business_id, account_id);

-- tasks.assignee -> assignee_contact_id (NULL = Admin)
ALTER TABLE tasks ADD COLUMN assignee_contact_id INTEGER REFERENCES contacts(id);

UPDATE tasks
SET assignee_contact_id = (
  SELECT c.id FROM contacts c
  WHERE c.business_id = tasks.business_id
    AND c.name = tasks.assignee
    AND c.archived = 0
  LIMIT 1
)
WHERE IFNULL(assignee, '') != ''
  AND lower(assignee) != 'admin'
  AND assignee_contact_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_fk_assignee_contact ON tasks(assignee_contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_biz_assignee_contact ON tasks(business_id, assignee_contact_id);

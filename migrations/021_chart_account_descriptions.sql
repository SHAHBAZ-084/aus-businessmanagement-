-- Preset invoice descriptions for each chart account. Existing accounts start with none.
CREATE TABLE IF NOT EXISTS chart_account_descriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  account_id INTEGER NOT NULL REFERENCES chart_accounts(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_chart_account_descriptions_account
  ON chart_account_descriptions(account_id, sort, id);

CREATE INDEX IF NOT EXISTS idx_chart_account_descriptions_business
  ON chart_account_descriptions(business_id);

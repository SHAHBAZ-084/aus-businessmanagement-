-- Optional GST-exclusive preset unit price per invoice description (null = no preset).
ALTER TABLE chart_account_descriptions ADD COLUMN unit_price_cents INTEGER;
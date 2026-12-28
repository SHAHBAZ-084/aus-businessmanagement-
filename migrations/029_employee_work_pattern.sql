ALTER TABLE employee_profiles ADD COLUMN end_date TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS employee_work_patterns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  cycle_weeks INTEGER NOT NULL DEFAULT 1 CHECK (cycle_weeks IN (1, 2)),
  is_casual INTEGER NOT NULL DEFAULT 0,
  pattern_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contact_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_employee_work_patterns_contact_date
  ON employee_work_patterns (contact_id, effective_from);

CREATE TABLE IF NOT EXISTS employee_rate_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  rate_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contact_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_employee_rate_history_contact_date
  ON employee_rate_history (contact_id, effective_from);
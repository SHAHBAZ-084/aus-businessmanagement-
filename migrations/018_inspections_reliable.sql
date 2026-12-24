-- Inspection reliability: series stop, complete-without-jobs reason.
-- Existing inspections, photos, and job links stay as they are.

ALTER TABLE tasks ADD COLUMN series_stopped INTEGER NOT NULL DEFAULT 0 CHECK(series_stopped IN (0, 1));
ALTER TABLE tasks ADD COLUMN complete_without_jobs_reason TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_tasks_inspection_due
  ON tasks(business_id, kind, status, due_date);

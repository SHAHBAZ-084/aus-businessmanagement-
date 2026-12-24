-- Optional job due time. Empty means the job is due at the end of that day.
ALTER TABLE jobs ADD COLUMN due_time TEXT NOT NULL DEFAULT '';

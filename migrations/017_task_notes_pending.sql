-- Simple-task notes, and Pending (status 2) moves to In Progress (status 1).
-- Complete stays 3 and Cancelled stays 4. Inspection Pending is unchanged.

ALTER TABLE tasks ADD COLUMN notes TEXT NOT NULL DEFAULT '';

UPDATE tasks
SET status = 1
WHERE kind = 'task' AND status = 2;

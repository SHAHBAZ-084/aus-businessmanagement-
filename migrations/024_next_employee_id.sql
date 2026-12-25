-- Next Employee ID is text so leading zeros are kept. Default 00001.
-- Existing employee IDs are left unchanged.
UPDATE settings SET value = '"00001"' WHERE key = 'employee_id_start';
INSERT OR IGNORE INTO settings (key, value) VALUES ('employee_id_start', '"00001"');

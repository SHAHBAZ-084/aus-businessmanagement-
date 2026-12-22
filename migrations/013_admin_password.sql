-- Separate admin password. Copy the current user hash so existing sign-in still works.

ALTER TABLE users ADD COLUMN admin_password_hash TEXT NOT NULL DEFAULT '';

UPDATE users
SET admin_password_hash = password_hash
WHERE admin_password_hash IS NULL OR admin_password_hash = '';

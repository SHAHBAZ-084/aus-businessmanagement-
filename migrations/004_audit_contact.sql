-- Link audit rows to contacts so Recent History can page by contact without scanning all audit text.
ALTER TABLE audit_log ADD COLUMN contact_id INTEGER REFERENCES contacts(id);

CREATE INDEX IF NOT EXISTS idx_audit_contact_no
  ON audit_log(contact_id, audit_no DESC);

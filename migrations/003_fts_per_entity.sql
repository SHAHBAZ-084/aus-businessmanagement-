-- Per-entity FTS tables with rowid = entity id for O(1) deletes.
-- Replaces the single search_fts table that required SCAN on every UPDATE/DELETE.

DROP TRIGGER IF EXISTS trg_contacts_fts_ai;
DROP TRIGGER IF EXISTS trg_contacts_fts_ad;
DROP TRIGGER IF EXISTS trg_contacts_fts_au;
DROP TRIGGER IF EXISTS trg_jobs_fts_ai;
DROP TRIGGER IF EXISTS trg_jobs_fts_ad;
DROP TRIGGER IF EXISTS trg_jobs_fts_au;
DROP TRIGGER IF EXISTS trg_invoices_fts_ai;
DROP TRIGGER IF EXISTS trg_invoices_fts_ad;
DROP TRIGGER IF EXISTS trg_invoices_fts_au;
DROP TRIGGER IF EXISTS trg_bills_fts_ai;
DROP TRIGGER IF EXISTS trg_bills_fts_ad;
DROP TRIGGER IF EXISTS trg_bills_fts_au;

DROP TABLE IF EXISTS search_fts;

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts_contacts USING fts5(
  body,
  business_id UNINDEXED,
  tokenize = 'porter unicode61'
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts_jobs USING fts5(
  body,
  business_id UNINDEXED,
  tokenize = 'porter unicode61'
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts_invoices USING fts5(
  body,
  business_id UNINDEXED,
  tokenize = 'porter unicode61'
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts_bills USING fts5(
  body,
  business_id UNINDEXED,
  tokenize = 'porter unicode61'
);

INSERT INTO search_fts_contacts(rowid, body, business_id)
SELECT id,
       name || ' ' || folio_code || ' ' || IFNULL(email,'') || ' ' || IFNULL(mobile,'') || ' ' || IFNULL(company,''),
       business_id
FROM contacts WHERE archived = 0;

INSERT INTO search_fts_jobs(rowid, body, business_id)
SELECT job_no, '#' || job_no || ' ' || summary, business_id FROM jobs;

INSERT INTO search_fts_invoices(rowid, body, business_id)
SELECT id, number || ' ' || IFNULL(reference,''), business_id FROM invoices;

INSERT INTO search_fts_bills(rowid, body, business_id)
SELECT bill_no, '#' || bill_no || ' ' || IFNULL(reference,'') || ' ' || IFNULL(details,''), business_id
FROM bills;

-- Contacts: only refresh FTS when searchable columns change
CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_ai AFTER INSERT ON contacts BEGIN
  INSERT INTO search_fts_contacts(rowid, body, business_id)
  VALUES (new.id, new.name || ' ' || new.folio_code || ' ' || IFNULL(new.email,'') || ' ' || IFNULL(new.mobile,'') || ' ' || IFNULL(new.company,''), new.business_id);
END;
CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_ad AFTER DELETE ON contacts BEGIN
  DELETE FROM search_fts_contacts WHERE rowid = old.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_au AFTER UPDATE OF name, folio_code, email, mobile, company, business_id, archived ON contacts BEGIN
  DELETE FROM search_fts_contacts WHERE rowid = old.id;
  INSERT INTO search_fts_contacts(rowid, body, business_id)
  SELECT new.id,
         new.name || ' ' || new.folio_code || ' ' || IFNULL(new.email,'') || ' ' || IFNULL(new.mobile,'') || ' ' || IFNULL(new.company,''),
         new.business_id
  WHERE new.archived = 0;
END;

-- Jobs: only summary / business_id
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_ai AFTER INSERT ON jobs BEGIN
  INSERT INTO search_fts_jobs(rowid, body, business_id)
  VALUES (new.job_no, '#' || new.job_no || ' ' || new.summary, new.business_id);
END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_ad AFTER DELETE ON jobs BEGIN
  DELETE FROM search_fts_jobs WHERE rowid = old.job_no;
END;
CREATE TRIGGER IF NOT EXISTS trg_jobs_fts_au AFTER UPDATE OF summary, business_id ON jobs BEGIN
  DELETE FROM search_fts_jobs WHERE rowid = old.job_no;
  INSERT INTO search_fts_jobs(rowid, body, business_id)
  VALUES (new.job_no, '#' || new.job_no || ' ' || new.summary, new.business_id);
END;

-- Invoices: only number / reference (not paid_date etc.)
CREATE TRIGGER IF NOT EXISTS trg_invoices_fts_ai AFTER INSERT ON invoices BEGIN
  INSERT INTO search_fts_invoices(rowid, body, business_id)
  VALUES (new.id, new.number || ' ' || IFNULL(new.reference,''), new.business_id);
END;
CREATE TRIGGER IF NOT EXISTS trg_invoices_fts_ad AFTER DELETE ON invoices BEGIN
  DELETE FROM search_fts_invoices WHERE rowid = old.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_invoices_fts_au AFTER UPDATE OF number, reference, business_id ON invoices BEGIN
  DELETE FROM search_fts_invoices WHERE rowid = old.id;
  INSERT INTO search_fts_invoices(rowid, body, business_id)
  VALUES (new.id, new.number || ' ' || IFNULL(new.reference,''), new.business_id);
END;

-- Bills: only reference / details
CREATE TRIGGER IF NOT EXISTS trg_bills_fts_ai AFTER INSERT ON bills BEGIN
  INSERT INTO search_fts_bills(rowid, body, business_id)
  VALUES (new.bill_no, '#' || new.bill_no || ' ' || IFNULL(new.reference,'') || ' ' || IFNULL(new.details,''), new.business_id);
END;
CREATE TRIGGER IF NOT EXISTS trg_bills_fts_ad AFTER DELETE ON bills BEGIN
  DELETE FROM search_fts_bills WHERE rowid = old.bill_no;
END;
CREATE TRIGGER IF NOT EXISTS trg_bills_fts_au AFTER UPDATE OF reference, details, business_id ON bills BEGIN
  DELETE FROM search_fts_bills WHERE rowid = old.bill_no;
  INSERT INTO search_fts_bills(rowid, body, business_id)
  VALUES (new.bill_no, '#' || new.bill_no || ' ' || IFNULL(new.reference,'') || ' ' || IFNULL(new.details,''), new.business_id);
END;

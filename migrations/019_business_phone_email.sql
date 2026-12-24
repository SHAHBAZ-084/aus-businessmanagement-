-- Branch phone and email for printed documents.
ALTER TABLE businesses ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN email TEXT NOT NULL DEFAULT '';

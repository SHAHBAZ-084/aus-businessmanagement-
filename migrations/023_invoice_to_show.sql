-- Remember which To-block lines an invoice prints. Name is always printed.
ALTER TABLE invoices ADD COLUMN show_client_address INTEGER NOT NULL DEFAULT 1
  CHECK(show_client_address IN (0, 1));
ALTER TABLE invoices ADD COLUMN show_mobile INTEGER NOT NULL DEFAULT 1
  CHECK(show_mobile IN (0, 1));
ALTER TABLE invoices ADD COLUMN show_building_name INTEGER NOT NULL DEFAULT 1
  CHECK(show_building_name IN (0, 1));
ALTER TABLE invoices ADD COLUMN show_property_address INTEGER NOT NULL DEFAULT 1
  CHECK(show_property_address IN (0, 1));

-- Already issued invoices keep the other lines on, and leave mobile off.
UPDATE invoices SET show_mobile = 0 WHERE is_draft = 0;

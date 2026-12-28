-- Allow admin payslip replace/delete (application enforces latest slip + open period).

DROP TRIGGER IF EXISTS trg_payslips_immutable;
DROP TRIGGER IF EXISTS trg_payslips_no_delete;
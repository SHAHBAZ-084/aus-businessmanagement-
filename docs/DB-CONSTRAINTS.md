# Database CHECK constraints

Source: migrations `001_init.sql` + `009_check_constraints.sql`.

## Already in 001_init

| Table | Column | CHECK |
|-------|--------|-------|
| contacts | type | IN ('Client','Contractor','Employee') |
| chart_accounts | type | IN ('Income','Expense') |
| preset_templates | kind | IN ('task','job') |
| transactions | type | IN ('Receipt','Payment') |
| templates | kind | IN ('invoice','bill','payslip') |
| repeating_invoices | every | IN ('Weekly','Monthly') |
| backups | result | IN ('Success','Failed') |

## Added / rebuilt in 009

| Table | Column | CHECK |
|-------|--------|-------|
| jobs | status | BETWEEN 0 AND 5 |
| jobs | priority | IN ('Urgent','High','Medium','Low') |
| jobs | quote_price_mode | IN ('inclusive','exclusive') |
| tasks | status | BETWEEN 0 AND 3 |
| tasks | priority | IN ('High','Medium','Low') |
| invoices | price_mode | IN ('inclusive','exclusive') |
| invoices | is_draft | IN (0,1) |
| invoices | net/gst/total_cents | >= 0 |
| bills | price_mode | IN ('inclusive','exclusive') |
| bills | net/gst/total_cents | >= 0 |
| invoice_lines / bill_lines | quantity | > 0 |
| invoice_lines / bill_lines | money cols | >= 0 |
| fees | price_mode | IN ('inclusive','exclusive') |
| payslips | tax_method | IN ('table','fallback','override') |
| contacts | price_mode_default | NULL OR IN ('inclusive','exclusive') |
| contacts | bill_priority | commonly 'Normal' (soft) |
| booleans (archived, active, hidden, system, closed, eft_enabled, gst_registered) | IN (0,1) where rebuilt |

Invalid rows are normalised or rejected during migration 009.

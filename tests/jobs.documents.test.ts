import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { advanceJob, createJob, getJob } from '../src/main/services/jobs';
import { renderJobQuoteHtml, renderJobWorkOrderHtml } from '../src/main/services/documents';

describe('job documents, warnings, and close links', () => {
  const ctx = createTestDb('job-docs');
  let employeeId = 0;
  let contractorId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = '2026-12-23';
    const employee = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9500', 1, 'Employee', 'Leave Staff', 'Leave', 'Staff')`
      )
      .run();
    employeeId = Number(employee.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, rate_cents, default_hours)
         VALUES (?, '9500', 4000, 8)`
      )
      .run(employeeId);
    const contractor = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CON9500', 1, 'Contractor', 'Cover Co', 'Cover', 'Co')`
      )
      .run();
    contractorId = Number(contractor.lastInsertRowid);
    const leaveType = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('leave_types', 'Annual leave', 1, 1, '{}')`
      )
      .run();
    ctx.db
      .prepare(
        `INSERT INTO leave_entries
         (contact_id, leave_type_item_id, first_day, last_day, working_days, hours)
         VALUES (?, ?, '2026-12-23', '2026-12-23', 1, 8)`
      )
      .run(employeeId, Number(leaveType.lastInsertRowid));
    const insurance = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('document_types', 'Insurance certificate', 1, 1, '{}')`
      )
      .run();
    ctx.db
      .prepare(
        `INSERT INTO contact_documents (contact_id, doc_type_item_id, expires)
         VALUES (?, ?, '2026-12-01')`
      )
      .run(contractorId, Number(insurance.lastInsertRowid));
  });

  afterAll(() => ctx.close());

  it('warns about leave and expired insurance without blocking the job', () => {
    const leaveJob = createJob(
      {
        property_id: 1,
        summary: 'Leave day job',
        quote_needed: 0,
        assigned_contact_id: employeeId,
        due_date: '2026-12-23',
      },
      ctx.db
    );
    expect(leaveJob.ok).toBe(true);
    expect(leaveJob.warnings?.join(' ')).toMatch(/on leave/i);

    const coverJob = createJob(
      {
        property_id: 1,
        summary: 'Insurance job',
        quote_needed: 0,
        assigned_contact_id: contractorId,
        due_date: '2026-12-23',
      },
      ctx.db
    );
    expect(coverJob.ok).toBe(true);
    expect(coverJob.warnings?.join(' ')).toMatch(/Insurance certificate expired/i);
  });

  it('prints a quote with prices and a work order with no prices', () => {
    const created = createJob(
      { property_id: 1, summary: 'Quote the roof', quote_needed: 1 },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    expect(
      advanceJob(
        jobNo,
        { quote_amount_cents: 11000, quote_price_mode: 'inclusive' },
        ctx.db
      ).ok
    ).toBe(true);
    const quote = renderJobQuoteHtml(jobNo, ctx.db);
    expect(quote).toContain('QUOTE');
    expect(quote).toContain('$110.00');
    const work = renderJobWorkOrderHtml(jobNo, ctx.db);
    expect(work).toContain('WORK ORDER');
    expect(work).not.toMatch(/\$|110\.00|Quote:|GST/);
  });

  it('links a closed job to its invoice and keeps contractor bills', () => {
    const created = createJob(
      {
        property_id: 1,
        summary: 'Close with bill',
        quote_needed: 0,
        assigned_contact_id: contractorId,
      },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    ctx.db
      .prepare(
        `INSERT INTO bills
         (bill_no, business_id, supplier_id, property_id, created_date, due_date, details, job_no, total_cents)
         VALUES (9501, 1, ?, 1, '2026-12-21', '2026-12-28', 'Roof', ?, 4000)`
      )
      .run(contractorId, jobNo);
    advanceJob(jobNo, { completion_report: 'Done' }, ctx.db);
    const closed = advanceJob(
      jobNo,
      { invoice_amount_cents: 22000, quote_price_mode: 'inclusive' },
      ctx.db
    );
    expect(closed.ok).toBe(true);
    const job = getJob(jobNo, ctx.db);
    expect(job?.linked_invoice?.number).toBe(closed.createdInvoiceNumber);
    expect(job?.linked_bills?.some((bill) => bill.bill_no === 9501)).toBe(true);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import {
  createInvoice,
  getInvoiceByNumber,
  getInvoiceStats,
  markInvoiceIssued,
  receiveInvoicePayment,
  saveBill,
  updateDraftInvoice,
} from '../src/main/services/accounts';
import { getContact, saveContact } from '../src/main/services/contacts';
import { renderInvoiceHtml, renderPayslipHtml } from '../src/main/services/documents';
import { advanceJob, createJob } from '../src/main/services/jobs';
import { buildNotificationsForBusiness } from '../src/main/services/notifications';
import { generatePayslip } from '../src/main/services/payroll';
import {
  generateDueRepeatingInvoices,
  saveRepeatingInvoice,
} from '../src/main/services/repeating';
import { saveSettings } from '../src/main/services/settings';
import { formatDueDate, isOverdueDueDate } from '../src/shared/calc';
import { invoiceReportStatus } from '../src/shared/invoiceReport';

const TODAY = '2026-12-22';

describe('contact forms, payslip tax, and due dates', () => {
  const ctx = createTestDb('forms-tax-due');
  let incomeAccountId = 0;
  let employeeId = 0;
  let contractorId = 0;
  let payItemId = 0;
  let roleId = 0;
  let payTypeId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    const payroll = seedPayrollConfig(ctx.db);
    payTypeId = payroll.payTypeId;
    payItemId = payroll.payItemId;
    ctx.db
      .prepare(
        `INSERT INTO chart_accounts (business_id, number, name, type)
         VALUES (1, 100, 'Fees', 'Income')`
      )
      .run();
    incomeAccountId = (
      ctx.db.prepare(`SELECT id FROM chart_accounts WHERE number = 100`).get() as { id: number }
    ).id;
    const contractor = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CON9300', 1, 'Contractor', 'Due Contractor', 'Due', 'Contractor')`
      )
      .run();
    contractorId = Number(contractor.lastInsertRowid);
    const employee = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9300', 1, 'Employee', 'Tax Staff', 'Tax', 'Staff')`
      )
      .run();
    employeeId = Number(employee.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, rate_cents, default_hours, tax_free_threshold, tax_scale_id,
          extra_withholding_cents, super_fund, super_member_no)
         VALUES (?, '9300', 4000, 10, 0, NULL, 2500, 'Old Fund', 'MEM-1')`
      )
      .run(employeeId);
    const role = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('roles', 'Cleaner', 1, 1, '{}')`
      )
      .run();
    roleId = Number(role.lastInsertRowid);
    ctx.db
      .prepare(
        `UPDATE employee_profiles SET role_item_id = ?, pay_type_item_id = ? WHERE contact_id = ?`
      )
      .run(roleId, payTypeId, employeeId);
    ctx.db
      .prepare(`UPDATE contacts SET payment_terms_days = 21, price_mode_default = 'exclusive' WHERE id = 1`)
      .run();
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  function invoiceInput(extra: Record<string, unknown> = {}) {
    return {
      business_id: 1,
      client_id: 1,
      property_id: 1,
      chart_account_id: incomeAccountId,
      is_draft: true,
      price_mode: 'inclusive' as const,
      issue_date: TODAY,
      lines: [
        {
          description: 'Work',
          quantity: 1,
          unit_price_cents: 11000,
          tax_code_id: 1,
        },
      ],
      ...extra,
    };
  }

  it('keeps old contact tax, super, payment terms, and GST values when saving', () => {
    const client = saveContact(
      {
        id: 1,
        business_id: 1,
        type: 'Client',
        first_name: 'Harbour',
        last_name: 'Realty',
        company: 'Harbour Realty',
      },
      ctx.db
    );
    expect(client.ok).toBe(true);
    const savedClient = getContact(1, ctx.db)!;
    expect(savedClient.payment_terms_days).toBe(21);
    expect(savedClient.price_mode_default).toBe('exclusive');

    const employee = saveContact(
      {
        id: employeeId,
        business_id: 1,
        type: 'Employee',
        first_name: 'Tax',
        last_name: 'Staff',
        employee: {
          employee_no: '9300',
          role_item_id: roleId,
          pay_type_item_id: payTypeId,
          rate_cents: 4000,
          default_hours: 10,
        },
      },
      ctx.db
    );
    expect(employee.ok).toBe(true);
    const savedEmp = getContact(employeeId, ctx.db)!;
    expect(savedEmp.employee?.tax_free_threshold).toBe(0);
    expect(savedEmp.employee?.extra_withholding_cents).toBe(2500);
    expect(savedEmp.employee?.super_fund).toBe('Old Fund');
    expect(savedEmp.employee?.super_member_no).toBe('MEM-1');
  });

  it('allows an invoice due date on the invoice date and rejects earlier dates', () => {
    const missing = createInvoice(invoiceInput(), ctx.db);
    expect(missing.ok).toBe(false);

    const earlier = createInvoice(invoiceInput({ due_date: '2026-12-21' }), ctx.db);
    expect(earlier.ok).toBe(false);
    expect(earlier.error).toBe('Due date cannot be before the invoice date.');

    const sameDay = createInvoice(invoiceInput({ due_date: TODAY }), ctx.db);
    expect(sameDay.ok).toBe(true);
    expect(sameDay.invoice?.due_date).toBe(TODAY);
    expect(isOverdueDueDate(sameDay.invoice?.due_date, TODAY)).toBe(false);
    expect(invoiceReportStatus(sameDay.invoice!, TODAY)).toBe('Draft');

    const issued = markInvoiceIssued(sameDay.invoice!.number, 1, TODAY, ctx.db);
    expect(issued.ok).toBe(true);
    const issuedInv = getInvoiceByNumber(sameDay.invoice!.number, 1, ctx.db)!;
    expect(invoiceReportStatus(issuedInv, TODAY)).toBe('Due');
    expect(isOverdueDueDate(issuedInv.due_date, TODAY)).toBe(false);
    expect(getInvoiceStats(1, ctx.db).overdue).toBe(0);
    expect(
      buildNotificationsForBusiness(1, true, ctx.db).some((n) =>
        n.text.includes(`Invoice ${issuedInv.number}`) && n.text.includes('overdue')
      )
    ).toBe(false);
    expect(isOverdueDueDate(issuedInv.due_date, '2026-12-23')).toBe(true);
    expect(invoiceReportStatus(issuedInv, '2026-12-23')).toBe('Overdue');

    const created = createInvoice(invoiceInput({ due_date: '2026-12-30' }), ctx.db);
    expect(created.ok).toBe(true);
    expect(created.invoice?.due_date).toBe('2026-12-30');

    const moved = updateDraftInvoice(
      created.invoice!.number,
      1,
      {
        client_id: 1,
        property_id: 1,
        chart_account_id: incomeAccountId,
        issue_date: '2026-12-30',
        due_date: '2026-12-30',
        price_mode: 'inclusive',
        lines: invoiceInput().lines,
      },
      ctx.db
    );
    expect(moved.ok).toBe(true);

    const tooEarly = updateDraftInvoice(
      created.invoice!.number,
      1,
      {
        client_id: 1,
        property_id: 1,
        chart_account_id: incomeAccountId,
        issue_date: '2026-12-30',
        due_date: '2026-12-29',
        price_mode: 'inclusive',
        lines: invoiceInput().lines,
      },
      ctx.db
    );
    expect(tooEarly.ok).toBe(false);
    expect(tooEarly.error).toBe('Due date cannot be before the invoice date.');
  });

  it('requires a bill due date strictly after the bill date', () => {
    const missing = saveBill(
      {
        business_id: 1,
        supplier_id: contractorId,
        created_date: TODAY,
        lines: [{ description: 'Paint', quantity: 1, unit_price_cents: 2000 }],
      },
      ctx.db
    );
    expect(missing.ok).toBe(false);

    const sameDay = saveBill(
      {
        business_id: 1,
        supplier_id: contractorId,
        created_date: TODAY,
        due_date: TODAY,
        lines: [{ description: 'Paint', quantity: 1, unit_price_cents: 2000 }],
      },
      ctx.db
    );
    expect(sameDay.ok).toBe(false);

    const saved = saveBill(
      {
        business_id: 1,
        supplier_id: contractorId,
        created_date: TODAY,
        due_date: '2026-12-29',
        lines: [{ description: 'Paint', quantity: 1, unit_price_cents: 2000 }],
      },
      ctx.db
    );
    expect(saved.ok).toBe(true);
    expect(saved.bill?.due_date).toBe('2026-12-29');
  });

  it('creates job and repeating invoices as drafts with an empty due date shown as Not set', () => {
    const job = createJob(
      { property_id: 1, summary: 'Fix tap', assigned_contact_id: employeeId },
      ctx.db
    );
    expect(job.ok).toBe(true);
    const jobNo = job.job!.job_no;
    expect(advanceJob(jobNo, { quote_amount_cents: 11000 }, ctx.db).ok).toBe(true);
    expect(advanceJob(jobNo, {}, ctx.db).ok).toBe(true);
    expect(advanceJob(jobNo, { assigned_contact_id: employeeId }, ctx.db).ok).toBe(true);
    expect(advanceJob(jobNo, { cost_cents: 0 }, ctx.db).ok).toBe(true);
    const invoiced = advanceJob(jobNo, {}, ctx.db);
    expect(invoiced.ok).toBe(true);
    const jobInv = getInvoiceByNumber(invoiced.createdInvoiceNumber!, 1, ctx.db)!;
    expect(jobInv.is_draft).toBe(1);
    expect(jobInv.due_date).toBe('');
    expect(formatDueDate(jobInv.due_date)).toBe('Not set');
    expect(isOverdueDueDate(jobInv.due_date, TODAY)).toBe(false);
    expect(invoiceReportStatus(jobInv, TODAY)).toBe('Draft');
    expect(renderInvoiceHtml(jobInv.number, 1, undefined, ctx.db)).toContain('Not set');

    const blocked = markInvoiceIssued(jobInv.number, 1, ctx.db);
    expect(blocked.ok).toBe(false);

    const issued = markInvoiceIssued(jobInv.number, 1, '2026-12-30', ctx.db);
    expect(issued.ok).toBe(true);
    const again = markInvoiceIssued(jobInv.number, 1, '2026-12-31', ctx.db);
    expect(again.ok).toBe(false);
    expect(again.error).toMatch(/already issued/i);

    const paid = receiveInvoicePayment(jobInv.number, 1, TODAY, ctx.db);
    expect(paid.ok).toBe(true);
    expect(getInvoiceByNumber(jobInv.number, 1, ctx.db)?.paid_date).toBe(TODAY);

    expect(
      saveRepeatingInvoice(
        {
          business_id: 1,
          client_id: 1,
          description: 'Monthly fee',
          amount_cents: 5000,
          next_date: TODAY,
          every: 'Monthly',
        },
        ctx.db
      ).ok
    ).toBe(true);
    const generated = generateDueRepeatingInvoices(1, ctx.db);
    expect(generated.ok).toBe(true);
    expect(generated.created).toBeGreaterThan(0);
    const repeating = ctx.db
      .prepare(
        `SELECT number, due_date, is_draft FROM invoices
         WHERE business_id = 1 AND reference = 'Recurring' ORDER BY id DESC LIMIT 1`
      )
      .get() as { number: string; due_date: string; is_draft: number };
    expect(repeating.is_draft).toBe(1);
    expect(repeating.due_date).toBe('');
    expect(formatDueDate(repeating.due_date)).toBe('Not set');
  });

  it('does not treat an empty due date as overdue', () => {
    ctx.db
      .prepare(
        `INSERT INTO invoices
         (business_id, number, client_id, reference, issue_date, due_date, is_draft, total_cents, amount_paid_cents)
         VALUES (1, 'EMPTYDUE', 1, '', ?, '', 0, 1000, 0)`
      )
      .run(TODAY);
    const stats = getInvoiceStats(1, ctx.db);
    expect(stats.overdue).toBe(0);
    const notes = buildNotificationsForBusiness(1, false, ctx.db);
    expect(notes.some((n) => n.text.includes('EMPTYDUE'))).toBe(false);
    expect(notes.some((n) => /PAYG tax table is not set/i.test(n.text))).toBe(false);
  });

  it('fills payslip tax from Admin 20% and requires tax when Admin % is 0', () => {
    saveSettings({ payg_method: 'fallback', payg_fallback_pct: 20, super_pct: 12 }, ctx.db);
    const estimated = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-01',
        period_end: '2026-12-07',
        date_paid: '2026-12-11',
        hours_by_pay_item_id: { [payItemId]: 10 },
      },
      ctx.db
    );
    expect(estimated.ok).toBe(true);
    expect(estimated.payslip?.gross_cents).toBe(40_000);
    expect(estimated.payslip?.tax_cents).toBe(10_500);
    expect(estimated.payslip?.tax_method).toBe('fallback');
    expect(estimated.payslip?.super_cents).toBe(4_800);

    const html = renderPayslipHtml(estimated.payslip!, undefined, ctx.db);
    expect(html).toContain('Old Fund');
    expect(html).toContain('MEM-1');

    saveSettings({ payg_method: 'fallback', payg_fallback_pct: 0 }, ctx.db);
    const blank = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-08',
        period_end: '2026-12-14',
        date_paid: '2026-12-18',
        hours_by_pay_item_id: { [payItemId]: 10 },
      },
      ctx.db
    );
    expect(blank.ok).toBe(false);
    expect(blank.error).toMatch(/Enter PAYG tax/i);

    const manualTax = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-08',
        period_end: '2026-12-14',
        date_paid: '2026-12-18',
        hours_by_pay_item_id: { [payItemId]: 10 },
        payg_override_dollars: 50,
      },
      ctx.db
    );
    expect(manualTax.ok).toBe(true);
    expect(manualTax.payslip?.tax_cents).toBe(7_500);
    expect(manualTax.payslip?.tax_method).toBe('override');

    saveSettings({ payg_method: 'manual' }, ctx.db);
    const zero = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-22',
        period_end: '2026-12-28',
        date_paid: '2026-12-29',
        hours_by_pay_item_id: { [payItemId]: 10 },
        payg_override_dollars: 0,
      },
      ctx.db
    );
    expect(zero.ok).toBe(true);
    expect(zero.payslip?.tax_cents).toBe(2_500);
  });

  it('hides empty super lines on new payslips and leaves old snapshots unchanged', () => {
    ctx.db
      .prepare(`UPDATE employee_profiles SET super_fund = '', super_member_no = '' WHERE contact_id = ?`)
      .run(employeeId);
    saveSettings({ payg_method: 'fallback', payg_fallback_pct: 20 }, ctx.db);
    const fresh = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-15',
        period_end: '2026-12-21',
        date_paid: TODAY,
        hours_by_pay_item_id: { [payItemId]: 10 },
      },
      ctx.db
    );
    expect(fresh.ok).toBe(true);
    const freshHtml = renderPayslipHtml(fresh.payslip!, undefined, ctx.db);
    expect(freshHtml).not.toContain('NO FUND SUPPLIED');

    const oldId = fresh.payslip!.id;
    ctx.db
      .prepare(`UPDATE payslips SET doc_snapshot_json = ? WHERE id = ?`)
      .run(
        JSON.stringify({
          party: { super_fund: '', member_number: '' },
          captured_at: '2026-01-01T00:00:00.000Z',
        }),
        oldId
      );
    const oldHtml = renderPayslipHtml(fresh.payslip!, undefined, ctx.db);
    expect(oldHtml).toContain('NO FUND SUPPLIED');
  });
});

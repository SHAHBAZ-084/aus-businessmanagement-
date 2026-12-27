import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { seedPayrollConfig } from './helpers/seedPayrollConfig';
import { renderPayslipHtml } from '../src/main/services/documents';
import { generatePayslip } from '../src/main/services/payroll';
import { formatMoney } from '../src/shared/calc';
import { isBuiltInPayslipHtml, wrapPrintHtml } from '../src/shared/printHtml';

describe('built-in payslip layout', () => {
  const ctx = createTestDb('payslip-layout');
  let employeeId = 0;
  let payItemId = 0;
  let payTypeId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = '2026-12-27';
    const seeded = seedPayrollConfig(ctx.db);
    payTypeId = seeded.payTypeId;
    ctx.db
      .prepare(`UPDATE businesses SET abn = '123', address = '1 Test St' WHERE id = 1`)
      .run();
    const emp = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9401', 1, 'Employee', 'Jane Citizen', 'Jane', 'Citizen')`
      )
      .run();
    employeeId = Number(emp.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours, address1, address2)
         VALUES (?, '00001', ?, 3500, 10, '10 Main St', '')`
      )
      .run(employeeId, payTypeId);
    const item = ctx.db
      .prepare(
        `SELECT id FROM list_items WHERE list_key = 'pay_items' AND active = 1 ORDER BY sort LIMIT 1`
      )
      .get() as { id: number };
    payItemId = Number(item.id);
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    ctx.close();
  });

  it('renders the compact built-in payslip and wraps it in the shared A4 print document', () => {
    const generated = generatePayslip(
      employeeId,
      {
        period_start: '2026-12-01',
        period_end: '2026-12-07',
        date_paid: '2026-12-11',
        hours_by_pay_item_id: { [payItemId]: 10 },
        payg_override_dollars: 20,
      },
      ctx.db
    );
    expect(generated.ok).toBe(true);
    const html = renderPayslipHtml(generated.payslip!, undefined, ctx.db);

    expect(isBuiltInPayslipHtml(html)).toBe(true);
    expect(html).toContain('<style>');
    expect(html).toContain('.pp.ps .logo{display:block;height:130px;width:auto;max-width:260px;object-fit:contain;object-position:left top;margin:0 0 0 6px}');
    expect(html).toContain('.pp.ps .emp{margin:80px 0 0 40px;line-height:2;font-weight:400}');
    expect(html).toContain('.pp.ps .left:not(:has(.logo)) .emp{margin-top:120px}');
    expect(html).toContain('class="top"');
    expect(html).toContain('class="emp">JANE CITIZEN<br>10 Main St</div>');
    expect(html).not.toContain('10 Main St<br><br>');
    expect(html).not.toContain('doc-head');
    expect(html).not.toContain('PAYSLIP');
    expect(html).not.toContain('Generated');
    expect(html).toContain('Pay Slip Components');
    expect(html).toContain(formatMoney(generated.payslip!.gross_cents));
    expect(html).toContain(formatMoney(generated.payslip!.net_cents));
    expect(html).toContain(`${formatMoney(generated.payslip!.lines[0].rate_cents)} Per Hour`);
    expect(html).toContain(`>${formatMoney(generated.payslip!.lines[0].rate_cents)}</td>`);

    const wrapped = wrapPrintHtml(html);
    expect(wrapped).toContain('width: 210mm');
    expect(wrapped).toContain(html);
    expect(wrapped).not.toContain('.pp.ps .ps-top');
    expect(wrapPrintHtml('<div class="pp">Invoice</div>')).not.toContain('width: 210mm; min-height: 297mm');
  });

  it('saves salary as Per Annum and keeps old payslips on the saved hourly rate', () => {
    const salaryType = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json)
         VALUES ('pay_types', 'Salary', 1, 2, '{"basis":"Salary","loading_pct":0,"leave_entitled":true}')`
      )
      .run();
    const salaryEmp = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9402', 1, 'Employee', 'Sam Salary', 'Sam', 'Salary')`
      )
      .run();
    const salaryId = Number(salaryEmp.lastInsertRowid);
    const salaryTypeId = Number(salaryType.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, pay_type_item_id, rate_cents, default_hours, address1, address2)
         VALUES (?, '00002', ?, 8700000, 10, '2 High St', 'Brisbane QLD 4000')`
      )
      .run(salaryId, salaryTypeId);
    const leaveTypeRow = ctx.db
      .prepare(`SELECT id FROM list_items WHERE list_key = 'leave_types' LIMIT 1`)
      .get() as { id: number };
    ctx.db
      .prepare(`UPDATE list_items SET meta_json = ? WHERE id = ?`)
      .run(
        JSON.stringify({
          paid: true,
          accrual_amount: 4,
          accrual_unit: 'weeks per year',
          has_balance: true,
          show_on_payslip: true,
          accrual_pay_type_ids: [payTypeId, salaryTypeId],
        }),
        leaveTypeRow.id
      );

    const generated = generatePayslip(
      salaryId,
      {
        period_start: '2026-12-01',
        period_end: '2026-12-07',
        date_paid: '2026-12-11',
        hours_by_pay_item_id: { [payItemId]: 10 },
        payg_override_dollars: 20,
      },
      ctx.db
    );
    expect(generated.ok).toBe(true);
    const html = renderPayslipHtml(generated.payslip!, undefined, ctx.db);
    expect(html).toContain('$87,000.00 Per Annum');
    expect(html).toContain(`>${formatMoney(generated.payslip!.lines[0].rate_cents)}</td>`);
    expect(html).not.toContain(`${formatMoney(generated.payslip!.lines[0].rate_cents)} Per Annum`);

    ctx.db.prepare(`UPDATE employee_profiles SET rate_cents = 9100000 WHERE contact_id = ?`).run(salaryId);
    const saved = renderPayslipHtml(generated.payslip!, undefined, ctx.db);
    expect(saved).toContain('$87,000.00 Per Annum');
    expect(saved).not.toContain('$91,000.00 Per Annum');

    ctx.db
      .prepare(`UPDATE payslips SET doc_snapshot_json = ? WHERE id = ?`)
      .run(
        JSON.stringify({
          party: { super_fund: '', member_number: '' },
          captured_at: '2026-01-01T00:00:00.000Z',
        }),
        generated.payslip!.id
      );
    const oldHtml = renderPayslipHtml(generated.payslip!, undefined, ctx.db);
    expect(oldHtml).toContain(`${formatMoney(generated.payslip!.lines[0].rate_cents)} Per Hour`);
    expect(oldHtml).not.toContain('Per Annum');
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { saveBill, listBillsPage } from '../src/main/services/accounts';
import { saveFee, listFees, saveChartAccount } from '../src/main/services/portfolio';
import { saveTask, listTasksPage } from '../src/main/services/jobs';

describe('text→id rename everywhere (R.2)', () => {
  const ctx = createTestDb('rename-ids');

  afterAll(() => ctx.close());

  it('renaming a chart account updates bill and fee display names', () => {
    const { db } = ctx;
    const saved = saveChartAccount(
      {
        business_id: 1,
        number: 400,
        name: 'Repairs Old',
        type: 'Expense',
      },
      db
    );
    expect(saved.ok).toBe(true);
    const accId = saved.account!.id;

    const bill = saveBill(
      {
        business_id: 1,
        supplier_id: 1,
        chart_account_id: accId,
        due_date: '2099-01-15',
        lines: [{ description: 'Fix', quantity: 1, unit_price_cents: 1000, tax_code_id: 1 }],
      },
      db
    );
    expect(bill.ok).toBe(true);

    const fee = saveFee(
      {
        business_id: 1,
        name: 'Call-out',
        charging: 'Per hour',
        account_id: accId,
        value_cents: 5000,
      },
      db
    );
    expect(fee.ok).toBe(true);

    db.prepare(`UPDATE chart_accounts SET name = 'Repairs New' WHERE id = ?`).run(accId);

    const bills = listBillsPage(1, { limit: 10 }, db);
    const row = bills.rows.find((b) => b.bill_no === bill.bill!.bill_no);
    expect(row?.chart_account).toBe('Repairs New');

    const fees = listFees(1, db);
    expect(fees.find((f) => f.id === fee.fee!.id)?.account_name).toBe('Repairs New');
  });

  it('renaming an employee updates task assignee display', () => {
    const { db } = ctx;
    const emp = db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP0099', 1, 'Employee', 'Sam Old', 'Sam', 'Old')`
      )
      .run();
    const empId = Number(emp.lastInsertRowid);

    const task = saveTask(
      {
        business_id: 1,
        summary: 'Follow up',
        assignee_contact_id: empId,
        status: 0,
        priority: 'Medium',
      },
      db
    );
    expect(task.ok).toBe(true);

    db.prepare(`UPDATE contacts SET name = 'Sam New' WHERE id = ?`).run(empId);

    const page = listTasksPage(1, { limit: 50 }, db);
    const row = page.rows.find((t) => t.task_no === task.task!.task_no);
    expect(row?.assignee).toBe('Sam New');
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  hideManagedItem,
  listItemsByKey,
  removeManagedItem,
  restoreManagedItem,
  saveManagedItem,
} from '../src/main/services/lists';
import { getContact, saveContact } from '../src/main/services/contacts';
import { listPresetTemplates, saveJobTemplate } from '../src/main/services/jobs';
import {
  listChartAccounts,
  removeChartAccounts,
  saveChartAccount,
} from '../src/main/services/portfolio';
import { getBill, saveBill } from '../src/main/services/accounts';
import {
  assertChannelAllowed,
  markAdminElevated,
  markSessionUnlocked,
  resetSessionGateForTests,
} from '../src/main/sessionGate';

describe('roles and trades', () => {
  const ctx = createTestDb('roles-trades');
  afterAll(() => ctx.close());

  it('requires a unique name and keeps meta_json when renaming', () => {
    const { db } = ctx;
    expect(saveManagedItem({ list_key: 'roles', name: '   ' }, db).ok).toBe(false);
    const added = saveManagedItem({ list_key: 'roles', name: '  Night   Cleaner ' }, db);
    expect(added.ok).toBe(true);
    expect(added.item?.name).toBe('Night Cleaner');
    expect(saveManagedItem({ list_key: 'roles', name: 'night cleaner' }, db).ok).toBe(false);

    db.prepare(`UPDATE list_items SET meta_json = ? WHERE id = ?`).run(
      '{"keep":true}',
      added.item!.id
    );
    const renamed = saveManagedItem(
      { id: added.item!.id, list_key: 'roles', name: 'Night Supervisor' },
      db
    );
    expect(renamed.ok).toBe(true);
    const row = db.prepare('SELECT name, meta_json FROM list_items WHERE id = ?').get(added.item!.id) as {
      name: string;
      meta_json: string;
    };
    expect(row.name).toBe('Night Supervisor');
    expect(row.meta_json).toBe('{"keep":true}');
  });

  it('renames the role on contacts and job templates, and hides an entry that is in use', () => {
    const { db } = ctx;
    const role = saveManagedItem({ list_key: 'roles', name: 'Window Cleaner' }, db).item!;
    const payType = db
      .prepare(`SELECT id FROM list_items WHERE list_key = 'pay_types' LIMIT 1`)
      .get() as { id: number } | undefined;
    if (!payType) {
      db.prepare(
        `INSERT INTO list_items (list_key, name, active, sort, meta_json) VALUES ('pay_types', 'Hourly', 1, 1, '{}')`
      ).run();
    }
    const payTypeId = (
      db.prepare(`SELECT id FROM list_items WHERE list_key = 'pay_types' LIMIT 1`).get() as {
        id: number;
      }
    ).id;

    const saved = saveContact(
      {
        business_id: 1,
        type: 'Employee',
        first_name: 'Alex',
        last_name: 'Role',
        employee: {
          employee_no: '1888001',
          role_item_id: role.id,
          pay_type_item_id: payTypeId,
          rate_cents: 2500,
        },
      },
      db
    );
    expect(saved.ok, saved.error).toBe(true);
    const contactId = saved.contact!.id;

    const template = saveJobTemplate(
      {
        business_id: 1,
        name: 'Window job',
        payload: { summary: 'Window Cleaner', role: 'Window Cleaner' },
      },
      db
    );
    expect(template.ok).toBe(true);

    const renamed = saveManagedItem(
      { id: role.id, list_key: 'roles', name: 'Glass Cleaner' },
      db
    );
    expect(renamed.ok).toBe(true);
    expect(getContact(contactId, db)?.employee?.role_name).toBe('Glass Cleaner');
    const stored = listPresetTemplates(1, 'job', db).find((row) => row.id === template.id);
    expect(stored?.payload.role).toBe('Glass Cleaner');

    const removed = removeManagedItem(role.id, db);
    expect(removed.ok).toBe(false);
    expect(removed.inUse).toBe(true);
    expect(hideManagedItem(role.id, db).ok).toBe(true);
    expect(listItemsByKey('roles', false, db).some((item) => item.id === role.id)).toBe(false);
    expect(getContact(contactId, db)?.employee?.role_item_id).toBe(role.id);
    expect(restoreManagedItem(role.id, db).ok).toBe(true);
    expect(listItemsByKey('roles', false, db).some((item) => item.id === role.id)).toBe(true);
  });

  it('deletes a trade that no contact uses', () => {
    const { db } = ctx;
    const trade = saveManagedItem({ list_key: 'trades', name: 'Tiler' }, db).item!;
    expect(removeManagedItem(trade.id, db).ok).toBe(true);
    expect(listItemsByKey('trades', true, db).some((item) => item.id === trade.id)).toBe(false);
  });
});

describe('chart of accounts bill names', () => {
  const ctx = createTestDb('coa-bill');
  afterAll(() => ctx.close());

  it('shows a new expense account, updates renamed bill accounts, and keeps in-use accounts', () => {
    const { db } = ctx;
    const added = saveChartAccount(
      { business_id: 1, number: 610, name: 'Glass Repairs', type: 'Expense' },
      db
    );
    expect(added.ok).toBe(true);
    expect(
      listChartAccounts(1, db)
        .filter((account) => account.type === 'Expense')
        .some((account) => account.name === 'Glass Repairs')
    ).toBe(true);

    db.prepare(
      `UPDATE contacts SET type = 'Contractor', bill_account = 'Glass Repairs' WHERE id = 1`
    ).run();
    const bill = saveBill(
      {
        business_id: 1,
        supplier_id: 1,
        chart_account_id: added.account!.id,
        due_date: '2099-01-15',
        lines: [{ description: 'Glass', quantity: 1, unit_price_cents: 1000, tax_code_id: 1 }],
      },
      db
    );
    expect(bill.ok).toBe(true);

    const renamed = saveChartAccount(
      {
        id: added.account!.id,
        business_id: 1,
        number: 610,
        name: 'Window Repairs',
        type: 'Expense',
      },
      db
    );
    expect(renamed.ok).toBe(true);
    expect(getContact(1, db)?.bill_account).toBe('Window Repairs');
    expect(getBill(bill.bill!.bill_no, db)?.chart_account).toBe('Window Repairs');
    expect(
      listChartAccounts(1, db).some((account) => account.name === 'Window Repairs')
    ).toBe(true);

    const removed = removeChartAccounts([added.account!.id], 1, db);
    expect(removed.ok).toBe(false);
    expect(getContact(1, db)?.bill_account).toBe('Window Repairs');
    expect(getBill(bill.bill!.bill_no, db)?.chart_account_id).toBe(added.account!.id);
  });
});

describe('roles and trades admin gate', () => {
  it('requires admin sign-in for manage channels', () => {
    resetSessionGateForTests();
    markSessionUnlocked();
    expect(() => assertChannelAllowed('lists:save')).toThrow(/Admin sign in/);
    expect(() => assertChannelAllowed('lists:adminList')).toThrow(/Admin sign in/);
    markAdminElevated();
    expect(() => assertChannelAllowed('lists:save')).not.toThrow();
    resetSessionGateForTests();
  });
});

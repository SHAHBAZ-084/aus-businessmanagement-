import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { payBills } from '../src/main/services/accounts';

describe('payBills voided bills', () => {
  const ctx = createTestDb('payvoid');
  afterAll(() => ctx.close());

  it('rejects voided bills and still pays an open bill', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, created_date, due_date, total_cents, paid_date, voided_at)
       VALUES (3001, 1, 1, '2026-12-01', '2026-12-15', 2500, NULL, datetime('now'))`
    ).run();
    db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, created_date, due_date, total_cents, paid_date, voided_at)
       VALUES (3002, 1, 1, '2026-12-01', '2026-12-15', 1800, NULL, NULL)`
    ).run();

    const voidedOnly = payBills([3001], '2026-12-22', db);
    expect(voidedOnly.ok).toBe(false);
    expect(voidedOnly.count).toBe(0);
    expect(
      (db.prepare('SELECT paid_date FROM bills WHERE bill_no = 3001').get() as { paid_date: string | null })
        .paid_date
    ).toBeNull();
    expect(
      (db.prepare('SELECT COUNT(*) AS c FROM transactions WHERE bill_no = 3001').get() as { c: number }).c
    ).toBe(0);

    const mixed = payBills([3001, 3002], '2026-12-22', db);
    expect(mixed.ok).toBe(true);
    expect(mixed.count).toBe(1);
    expect(
      (db.prepare('SELECT paid_date FROM bills WHERE bill_no = 3001').get() as { paid_date: string | null })
        .paid_date
    ).toBeNull();
    expect(
      (db.prepare('SELECT paid_date FROM bills WHERE bill_no = 3002').get() as { paid_date: string | null })
        .paid_date
    ).toBe('2026-12-22');
  });
});

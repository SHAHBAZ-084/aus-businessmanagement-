import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { deleteBusiness } from '../src/main/services/businesses';

describe('deleteBusiness', () => {
  const ctx = createTestDb('delbiz');
  afterAll(() => ctx.close());

  it('nulls audit_log.business_id then deletes an empty business (spec test 22)', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (2, 'Empty Biz', 'Empty Biz Pty', 1, 'Green', 1)`
    ).run();
    db.prepare(
      `INSERT INTO audit_log (audit_no, at, business_id, text)
       VALUES (9001, datetime('now'), 2, 'seed audit for empty biz')`
    ).run();

    const res = deleteBusiness(2, db);
    expect(res.ok).toBe(true);
    expect(db.prepare('SELECT id FROM businesses WHERE id = 2').get()).toBeUndefined();
    const audit = db.prepare('SELECT business_id FROM audit_log WHERE audit_no = 9001').get() as {
      business_id: number | null;
    };
    expect(audit.business_id).toBeNull();
  });
});

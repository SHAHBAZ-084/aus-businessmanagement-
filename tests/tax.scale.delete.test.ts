import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { deleteTaxScale } from '../src/main/services/tax';

describe('deleteTaxScale', () => {
  const ctx = createTestDb('delscale');
  afterAll(() => ctx.close());

  it('refuses when an employee uses the scale', () => {
    const { db } = ctx;
    const scaleId = Number(
      db
        .prepare(
          `INSERT INTO tax_scales (name, tax_free_threshold, valid_from, active)
           VALUES ('Scale A', 1, '2025-07-01', 1)`
        )
        .run().lastInsertRowid
    );
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('EMP0001', 1, 'Employee', 'Sam Staff', 'Sam', 'Staff')`
    ).run();
    const contactId = (
      db.prepare(`SELECT id FROM contacts WHERE folio_code = 'EMP0001'`).get() as { id: number }
    ).id;
    db.prepare(
      `INSERT INTO employee_profiles (contact_id, employee_no, tax_scale_id, rate_cents)
       VALUES (?, 'E1', ?, 3250)`
    ).run(contactId, scaleId);

    const res = deleteTaxScale(scaleId, db);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Make it inactive or copy the scale/i);
    expect(db.prepare('SELECT id FROM tax_scales WHERE id = ?').get(scaleId)).toBeTruthy();
  });

  it('deletes when unused', () => {
    const { db } = ctx;
    const scaleId = Number(
      db
        .prepare(
          `INSERT INTO tax_scales (name, tax_free_threshold, valid_from, active)
           VALUES ('Scale B', 0, '2025-07-01', 1)`
        )
        .run().lastInsertRowid
    );
    db.prepare(
      `INSERT INTO tax_scale_rows (scale_id, less_than, a, b) VALUES (?, 1000, 0.19, 0.19)`
    ).run(scaleId);

    const res = deleteTaxScale(scaleId, db);
    expect(res.ok).toBe(true);
    expect(db.prepare('SELECT id FROM tax_scales WHERE id = ?').get(scaleId)).toBeUndefined();
    expect(
      db.prepare('SELECT id FROM tax_scale_rows WHERE scale_id = ?').get(scaleId)
    ).toBeUndefined();
  });
});

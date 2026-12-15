import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';

describe('paginated list performance (keyset)', () => {
  const ctx = createTestDb('bench');

  afterAll(() => ctx.close());

  it('seeds and pages invoices under 50ms per page (warm)', () => {
    const { db } = ctx;
    const ins = db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, reference, issue_date, due_date,
        is_draft, paid_date, price_mode, net_cents, gst_cents, total_cents)
       VALUES (1, ?, 1, 1, 'General', ?, ?, 0, NULL, 'inclusive', 10000, 909, 10000)`
    );
    db.transaction(() => {
      for (let i = 1; i <= 5000; i++) {
        const d = `2025-${String(((i % 12) + 1)).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`;
        ins.run(String(2000000 + i).padStart(7, '0'), d, d);
      }
    })();

    const pageSql = `SELECT i.id, i.issue_date FROM invoices i
                     WHERE i.business_id = ?
                     ORDER BY i.issue_date DESC, i.id DESC LIMIT 51`;
    // Warm-up
    db.prepare(pageSql).all(1);

    const t0 = performance.now();
    const rows = db.prepare(pageSql).all(1) as Array<{ id: number; issue_date: string }>;
    const ms = performance.now() - t0;
    expect(rows.length).toBe(51);
    expect(ms).toBeLessThan(50);

    // Second page with keyset
    const last = rows[49];
    const page2Sql = `SELECT i.id FROM invoices i
                      WHERE i.business_id = ?
                        AND (i.issue_date < ? OR (i.issue_date = ? AND i.id < ?))
                      ORDER BY i.issue_date DESC, i.id DESC LIMIT 51`;
    const t1 = performance.now();
    db.prepare(page2Sql).all(1, last.issue_date, last.issue_date, last.id);
    expect(performance.now() - t1).toBeLessThan(50);
  });

  it('foreign_key_check is clean', () => {
    const rows = ctx.db.pragma('foreign_key_check') as unknown[];
    expect(rows).toEqual([]);
  });
});

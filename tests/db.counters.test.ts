import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';

describe('atomic counters — no duplicate numbers under rapid calls', () => {
  const ctx = createTestDb('counters');
  afterAll(() => ctx.close());

  it('next_audit_no never duplicates under nested/rapid allocation', () => {
    const { db } = ctx;
    const allocate = () => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('next_audit_no') as {
        value: string;
      };
      const cur = Number(JSON.parse(row.value));
      db.prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).run('next_audit_no', JSON.stringify(cur + 1));
      return cur;
    };

    const seen = new Set<number>();
    db.transaction(() => {
      for (let i = 0; i < 200; i++) {
        const n = db.transaction(allocate).immediate();
        expect(seen.has(n)).toBe(false);
        seen.add(n);
        db.prepare(
          'INSERT INTO audit_log (audit_no, at, business_id, text) VALUES (?, ?, NULL, ?)'
        ).run(n, new Date().toISOString(), `row ${n}`);
      }
    }).immediate();

    expect(seen.size).toBe(200);
  });

  it('invoice UNIQUE(business_id, number) rejects duplicates', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, reference, issue_date, due_date,
        is_draft, price_mode, net_cents, gst_cents, total_cents)
       VALUES (1, '0009999', 1, 'General', '2026-01-01', '2026-01-15', 0, 'inclusive', 100, 9, 100)`
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO invoices
           (business_id, number, client_id, reference, issue_date, due_date,
            is_draft, price_mode, net_cents, gst_cents, total_cents)
           VALUES (1, '0009999', 1, 'General', '2026-01-01', '2026-01-15', 0, 'inclusive', 100, 9, 100)`
        )
        .run()
    ).toThrow(/UNIQUE/i);
  });
});

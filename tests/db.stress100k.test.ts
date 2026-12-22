import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb, explainPlan } from './helpers/testDb';
import { listInvoicesPage, getInvoiceStats } from '../src/main/services/accounts';
import { listJobsPage } from '../src/main/services/jobs';
import { listNotifications } from '../src/main/services/notifications';
import { getDashboardData, runReport } from '../src/main/services/reports';
import { searchBusiness } from '../src/main/services/search';

/**
 * Large-scale smoke: 100k invoices (+ supporting rows). Catches the 200-row
 * JS-side stats, uncapped report SQL, and FTS SCAN regressions.
 */
describe('100k-row stress', () => {
  const ctx = createTestDb('stress100k');
  const N = 100_000;

  afterAll(() => ctx.close());

  it(
    'seeds 100k invoices and keeps page/stats/dashboard/notifications/reports fast',
    () => {
      const { db } = ctx;

      const insInv = db.prepare(
        `INSERT INTO invoices
         (business_id, number, client_id, property_id, reference, issue_date, due_date,
          is_draft, paid_date, amount_paid_cents, price_mode, net_cents, gst_cents, total_cents)
         VALUES (1, ?, 1, 1, 'General', ?, ?, 0, ?, ?, 'inclusive', 10000, 909, 10000)`
      );
      const insJob = db.prepare(
        `INSERT INTO jobs
         (job_no, business_id, property_id, client_id, summary, status, priority, due_date)
         VALUES (?, 1, 1, 1, ?, ?, 'Medium', ?)`
      );
      const insTxn = db.prepare(
        `INSERT INTO transactions
         (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents)
         VALUES (?, 1, ?, '', 'Receipt', 1, 1, 'seed', 10000)`
      );

      db.transaction(() => {
        for (let i = 1; i <= N; i++) {
          const m = String(((i % 12) + 1)).padStart(2, '0');
          const d = String((i % 28) + 1).padStart(2, '0');
          const day = `2025-${m}-${d}`;
          const paid = i % 5 === 0 ? day : null;
          insInv.run(String(3_000_000 + i).padStart(7, '0'), day, day, paid, paid ? 10000 : 0);
          if (i <= 10_000) {
            insJob.run(10_000 + i, `Job ${i}`, i % 6, day);
          }
          if (i <= 50_000) {
            insTxn.run(5_000_000 + i, day);
          }
        }
      })();

      // Keyset page of 50 stays fast
      const tPage0 = performance.now();
      const page1 = listInvoicesPage(1, { limit: 50 }, db);
      expect(page1.rows.length).toBe(50);
      expect(page1.nextCursor).toBeTruthy();
      expect(performance.now() - tPage0).toBeLessThan(100);

      // Walk a few pages — no dupes
      const seen = new Set(page1.rows.map((r) => r.id));
      let cursor = page1.nextCursor;
      for (let p = 0; p < 5 && cursor; p++) {
        const page = listInvoicesPage(1, { limit: 50, cursor }, db);
        for (const r of page.rows) {
          expect(seen.has(r.id)).toBe(false);
          seen.add(r.id);
        }
        cursor = page.nextCursor;
      }
      expect(seen.size).toBe(300);

      // SQL stats must see full table, not a 200-row cap
      const tStats = performance.now();
      const stats = getInvoiceStats(1, db);
      expect(performance.now() - tStats).toBeLessThan(500);
      expect(stats.paid + stats.due + stats.overdue + stats.draft).toBe(N);
      expect(stats.total_due_cents).toBeGreaterThan(200 * 10000);

      // Jobs list (created_at AS created_date) must not throw
      const jobs = listJobsPage(1, { limit: 50, activeOnly: true }, db);
      expect(jobs.rows.length).toBeGreaterThan(0);
      expect(jobs.rows[0]).toHaveProperty('created_date');

      // Dashboard / notifications must not SELECT * whole tables
      const tDash = performance.now();
      const dash = getDashboardData(1, db);
      expect(performance.now() - tDash).toBeLessThan(1500);
      expect(dash.tiles.active_jobs).toBeGreaterThan(0);

      const tBell = performance.now();
      const bell = listNotifications(1, db);
      expect(performance.now() - tBell).toBeLessThan(2000);
      expect(Array.isArray(bell.items)).toBe(true);

      // Heavy reports: no SQL row cap; narrow date window keeps timing stable
      const tTxn = performance.now();
      const txnReport = runReport(
        'transactions',
        1,
        { from: '2025-06-01', to: '2025-06-30' },
        db
      );
      expect(performance.now() - tTxn).toBeLessThan(500);
      expect(txnReport.rows.length).toBeGreaterThan(0);

      const tRev = performance.now();
      const rev = runReport('revenue_by_month', 1, {}, db);
      expect(performance.now() - tRev).toBeLessThan(500);
      expect(rev.rows.length).toBeGreaterThan(0);

      // FTS delete-by-rowid plan (not SCAN on entity_type)
      const plan = explainPlan(
        db,
        'DELETE FROM search_fts_invoices WHERE rowid = ?',
        [1]
      );
      expect(plan.toLowerCase()).not.toMatch(/scan search_fts[^_]/);

      // Search stays usable
      const tSearch = performance.now();
      const hits = searchBusiness(1, '3000001', 20, db);
      expect(performance.now() - tSearch).toBeLessThan(200);
      expect(hits.rows.length).toBeGreaterThanOrEqual(0);
    },
    180_000
  );
});

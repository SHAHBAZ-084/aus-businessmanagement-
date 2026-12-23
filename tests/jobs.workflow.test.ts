import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createTestDb } from './helpers/testDb';
import {
  addJobPhotos,
  advanceJob,
  archiveJobTemplate,
  cancelJob,
  copyJobTemplate,
  createJob,
  getJob,
  holdJob,
  listJobsPage,
  listPresetTemplates,
  listTasksPage,
  openJobPhoto,
  resumeJob,
  saveJobTemplate,
  savePresetTemplate,
  updateJob,
} from '../src/main/services/jobs';
import { getDashboardData, runCustomReport, runReport } from '../src/main/services/reports';
import { buildNotificationsForBusiness } from '../src/main/services/notifications';
import { searchBusiness } from '../src/main/services/search';
import { isActiveJobStatus } from '../src/shared/constants';

const TODAY = '2026-12-23';

describe('jobs workflow services', () => {
  const ctx = createTestDb('jobs-workflow');
  let workerId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    const worker = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9400', 1, 'Employee', 'Site Worker', 'Site', 'Worker')`
      )
      .run();
    workerId = Number(worker.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, rate_cents, default_hours, tax_free_threshold)
         VALUES (?, '9400', 4000, 8, 1)`
      )
      .run(workerId);
  });

  afterAll(() => ctx.close());

  it('keeps a quote-needed job at Reported', () => {
    const created = createJob(
      { property_id: 1, summary: 'Quote tap', quote_needed: 1 },
      ctx.db
    );
    expect(created.ok).toBe(true);
    expect(created.job?.status).toBe(0);
    expect(Number(created.job?.quote_needed)).toBe(1);
  });

  it('sends a no-quote job to Assigned only when a person is chosen', () => {
    const assigned = createJob(
      {
        property_id: 1,
        summary: 'No quote assigned',
        quote_needed: 0,
        assigned_contact_id: workerId,
        due_date: '2026-12-20',
      },
      ctx.db
    );
    expect(assigned.ok).toBe(true);
    expect(assigned.job?.status).toBe(3);
    const tasks = listTasksPage(1, { q: 'No quote assigned' }, ctx.db).rows;
    expect(tasks).toHaveLength(1);
    expect(tasks[0].job_status).toBe(3);

    const waiting = createJob(
      { property_id: 1, summary: 'No quote unassigned', quote_needed: 0 },
      ctx.db
    );
    expect(waiting.ok).toBe(true);
    expect(waiting.job?.status).toBe(2);
    expect(waiting.job?.assigned_contact_id).toBeNull();
    expect(listTasksPage(1, { q: 'No quote unassigned' }, ctx.db).rows).toHaveLength(0);
  });

  it('closes a no-quote job with No charge and creates no invoice', () => {
    const created = createJob(
      {
        property_id: 1,
        summary: 'No charge clean',
        quote_needed: 0,
        assigned_contact_id: workerId,
      },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    expect(advanceJob(jobNo, { completion_report: 'Done' }, ctx.db).ok).toBe(true);
    const closed = advanceJob(jobNo, { no_charge: true }, ctx.db);
    expect(closed.ok).toBe(true);
    expect(closed.job?.status).toBe(5);
    const invoices = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM invoices WHERE job_no = ?')
      .get(jobNo) as { n: number };
    expect(invoices.n).toBe(0);
  });

  it('asks for an invoice amount on a no-quote close', () => {
    const created = createJob(
      {
        property_id: 1,
        summary: 'Charge later',
        quote_needed: 0,
        assigned_contact_id: workerId,
      },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    advanceJob(jobNo, { completion_report: 'Done' }, ctx.db);
    const missing = advanceJob(jobNo, {}, ctx.db);
    expect(missing.ok).toBe(false);
    const closed = advanceJob(
      jobNo,
      { invoice_amount_cents: 11000, quote_price_mode: 'inclusive' },
      ctx.db
    );
    expect(closed.ok).toBe(true);
    expect(closed.job?.status).toBe(5);
    expect(closed.createdInvoiceNumber).toBeTruthy();
    const invoice = ctx.db
      .prepare('SELECT total_cents, is_draft FROM invoices WHERE job_no = ?')
      .get(jobNo) as { total_cents: number; is_draft: number };
    expect(invoice.total_cents).toBe(11000);
    expect(invoice.is_draft).toBe(1);
  });

  it('does not count on-hold or cancelled jobs as active, and resume restores the task due state', () => {
    const created = createJob(
      {
        property_id: 1,
        summary: 'Hold the paint',
        quote_needed: 0,
        assigned_contact_id: workerId,
        due_date: '2026-12-20',
      },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    const before = getDashboardData(1, ctx.db);
    expect(before.tiles.active_jobs).toBeGreaterThan(0);
    expect(before.tasks_breakdown.overdue).toBeGreaterThan(0);
    const activeBefore = before.tiles.active_jobs;
    const overdueBefore = before.tasks_breakdown.overdue;

    const held = holdJob(jobNo, ctx.db);
    expect(held.ok).toBe(true);
    expect(held.job?.status).toBe(6);
    expect(isActiveJobStatus(6)).toBe(false);
    expect(listJobsPage(1, { activeOnly: true, q: 'Hold the paint' }, ctx.db).rows).toHaveLength(0);
    expect(listJobsPage(1, { status: 6, q: 'Hold the paint' }, ctx.db).rows).toHaveLength(1);

    const heldDash = getDashboardData(1, ctx.db);
    expect(heldDash.tiles.active_jobs).toBe(activeBefore - 1);
    expect(heldDash.tasks_breakdown.overdue).toBe(overdueBefore - 1);
    expect(heldDash.jobs_on_hold).toBeGreaterThan(0);
    const heldNotes = buildNotificationsForBusiness(1, false, ctx.db);
    expect(heldNotes.some((n) => n.text.includes('Hold the paint'))).toBe(false);
    const heldTask = listTasksPage(1, { q: 'Hold the paint' }, ctx.db).rows[0];
    expect(heldTask.job_status).toBe(6);
    expect(heldTask.status).toBeLessThan(3);

    const resumed = resumeJob(jobNo, ctx.db);
    expect(resumed.ok).toBe(true);
    expect(resumed.job?.status).toBe(3);
    expect(getDashboardData(1, ctx.db).tasks_breakdown.overdue).toBe(overdueBefore);

    const cancelledMissing = cancelJob(jobNo, '  ', ctx.db);
    expect(cancelledMissing.ok).toBe(false);

    ctx.db
      .prepare(
        `INSERT INTO bills
         (bill_no, business_id, supplier_id, property_id, created_date, due_date, details, job_no, total_cents)
         VALUES (9401, 1, ?, 1, '2026-12-21', '2026-12-28', 'Paint', ?, 5000)`
      )
      .run(workerId, jobNo);
    const cancelled = cancelJob(jobNo, 'Client stopped the work', ctx.db);
    expect(cancelled.ok).toBe(true);
    expect(cancelled.warning).toMatch(/linked bills/i);
    expect(cancelled.job?.status).toBe(7);
    expect(listJobsPage(1, { activeOnly: true, q: 'Hold the paint' }, ctx.db).rows).toHaveLength(0);
    const bills = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM bills WHERE job_no = ?')
      .get(jobNo) as { n: number };
    expect(bills.n).toBe(1);
    const task = ctx.db
      .prepare('SELECT status FROM tasks WHERE job_no = ?')
      .get(jobNo) as { status: number };
    expect(task.status).toBe(3);
    expect(getDashboardData(1, ctx.db).jobs_cancelled).toBeGreaterThan(0);
    const profit = runReport('profit_per_job', 1, {}, ctx.db);
    expect(profit.rows.some((row) => String(row.cells[1]) === 'Hold the paint')).toBe(false);
  });

  it('updates a job and its linked task, and still opens an existing job', () => {
    const created = createJob(
      {
        property_id: 1,
        summary: 'Edit me',
        quote_needed: 0,
        assigned_contact_id: workerId,
        due_date: '2026-12-24',
      },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    const updated = updateJob(
      jobNo,
      { summary: 'Edited job', due_date: '2026-12-26', assigned_contact_id: workerId },
      ctx.db
    );
    expect(updated.ok).toBe(true);
    expect(updated.job?.summary).toBe('Edited job');
    const task = listTasksPage(1, { q: 'Edited job' }, ctx.db).rows[0];
    expect(task.summary).toContain('Edited job');
    expect(task.due_date).toBe('2026-12-26');
    expect(getJob(jobNo, ctx.db)?.property_address).toBeTruthy();
  });

  it('saves templates without property or person, copies, archives, and still loads an old preset', () => {
    const saved = saveJobTemplate(
      {
        business_id: 1,
        name: 'Garden tidy',
        job_type: 'Gardening',
        default_priority: 'High',
        estimated_hours: 2,
        quote_needed: 0,
        custom_fields: [{ id: 'area', label: 'Area', type: 'text', required: true }],
        checklist: [{ id: '1', text: 'Mow lawn' }],
        payload: {
          summary: 'Garden tidy',
          property_id: 1,
          assigned_contact_id: workerId,
          due_date: TODAY,
          priority: 'High',
        },
      },
      ctx.db
    );
    expect(saved.ok).toBe(true);
    const listed = listPresetTemplates(1, 'job', ctx.db).find((row) => row.id === saved.id);
    expect(listed?.job_type).toBe('Gardening');
    expect(listed?.quote_needed).toBe(0);
    expect(listed?.payload.property_id).toBeUndefined();
    expect(listed?.payload.assigned_contact_id).toBeUndefined();
    expect(listed?.payload.due_date).toBeUndefined();

    const copied = copyJobTemplate(saved.id!, ctx.db);
    expect(copied.ok).toBe(true);
    expect(listPresetTemplates(1, 'job', ctx.db).some((row) => row.id === copied.id)).toBe(true);

    archiveJobTemplate(saved.id!, ctx.db);
    expect(listPresetTemplates(1, 'job', ctx.db).some((row) => row.id === saved.id)).toBe(false);

    savePresetTemplate(
      1,
      'job',
      'Old preset',
      { summary: 'Old preset job', property_id: 1, priority: 'Low' },
      ctx.db
    );
    const old = listPresetTemplates(1, 'job', ctx.db).find((row) => row.name === 'Old preset');
    expect(old?.payload.summary).toBe('Old preset job');
    expect(old?.payload.property_id).toBeUndefined();

    ctx.db
      .prepare(
        `INSERT INTO preset_templates (business_id, kind, name, payload_json)
         VALUES (1, 'job', 'Legacy saved', ?)`
      )
      .run(JSON.stringify({ summary: 'Legacy job', property_id: 1, priority: 'Medium' }));
    const legacy = listPresetTemplates(1, 'job', ctx.db).find((row) => row.name === 'Legacy saved');
    expect(legacy?.payload.summary).toBe('Legacy job');
    expect(legacy?.payload.property_id).toBe(1);
  });

  it('opens only safe photo types and still finds jobs in search and reports', () => {
    const created = createJob(
      { property_id: 1, summary: 'Searchable photo job', quote_needed: 1 },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    const photoPath = path.join(ctx.dir, 'before.jpg');
    fs.writeFileSync(photoPath, 'photo');
    const badPath = path.join(ctx.dir, 'notes.exe');
    fs.writeFileSync(badPath, 'nope');
    const photo = ctx.db
      .prepare('INSERT INTO job_photos (job_no, file_path, kind) VALUES (?, ?, ?)')
      .run(jobNo, photoPath, 'before');
    const bad = ctx.db
      .prepare('INSERT INTO job_photos (job_no, file_path, kind) VALUES (?, ?, ?)')
      .run(jobNo, badPath, 'after');
    expect(openJobPhoto(Number(photo.lastInsertRowid), ctx.db).ok).toBe(true);
    expect(openJobPhoto(Number(bad.lastInsertRowid), ctx.db).ok).toBe(false);
    expect(getJob(jobNo, ctx.db)?.photo_rows).toHaveLength(2);

    const hits = searchBusiness(1, 'Searchable', 20, ctx.db);
    expect(hits.rows.some((row) => row.entity_type === 'job' && row.entity_id === jobNo)).toBe(true);

    const report = runReport('jobs_by_property', 1, {}, ctx.db);
    expect(report.rows.some((row) => Number(row.cells[0]) === jobNo)).toBe(true);
    const custom = runCustomReport(
      { dataset: 'Jobs', columns: ['Job #', 'Status'] },
      1,
      ctx.db
    );
    expect(custom.rows.some((row) => Number(row.cells[0]) === jobNo)).toBe(true);
  });

  it('rejects unsafe photos, stores before and after photos, and saves checklist ticks', () => {
    const previous = process.env.PBM_DATA_DIR;
    process.env.PBM_DATA_DIR = ctx.dir;
    try {
      const blocked = createJob(
        {
          property_id: 1,
          summary: 'Unsafe photo',
          photos: [{ fileName: 'notes.exe', fileBytes: new Uint8Array([1, 2, 3]) }],
        },
        ctx.db
      );
      expect(blocked.ok).toBe(false);

      const created = createJob(
        {
          property_id: 1,
          summary: 'Photo proof',
          template_snapshot_json: JSON.stringify({
            name: 'Clean',
            custom_fields: [],
            values: {},
            checklist: [{ id: '1', text: 'Wipe benches', done: false }],
          }),
          photos: [
            { fileName: 'before.jpg', fileBytes: new Uint8Array([1, 2, 3]), kind: 'before' },
          ],
        },
        ctx.db
      );
      expect(created.ok).toBe(true);
      const jobNo = created.job!.job_no;
      const added = addJobPhotos(
        jobNo,
        [{ fileName: 'after.png', fileBytes: new Uint8Array([4, 5, 6]), kind: 'after' }],
        ctx.db
      );
      expect(added.ok).toBe(true);
      const rows = getJob(jobNo, ctx.db)?.photo_rows || [];
      expect(rows.map((row) => row.kind).sort()).toEqual(['after', 'before']);
      expect(openJobPhoto(rows[0].id, ctx.db).ok).toBe(true);

      const ticked = updateJob(
        jobNo,
        {
          template_snapshot_json: JSON.stringify({
            name: 'Clean',
            custom_fields: [],
            values: {},
            checklist: [{ id: '1', text: 'Wipe benches', done: true }],
          }),
        },
        ctx.db
      );
      expect(ticked.ok).toBe(true);
      expect(ticked.job?.template_snapshot_json).toContain('"done":true');
    } finally {
      if (previous == null) delete process.env.PBM_DATA_DIR;
      else process.env.PBM_DATA_DIR = previous;
    }
  });
});

import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { saveJobTemplate, getJob, listTasksPage } from '../src/main/services/jobs';
import {
  addInspectionPhoto,
  cancelInspection,
  completeInspection,
  createJobFromFailedItem,
  getInspection,
  removeInspectionPhoto,
  saveInspection,
  saveInspectionChecklist,
} from '../src/main/services/inspections';
import { getDashboardData } from '../src/main/services/reports';
import {
  renderInspectionChecklistHtml,
  renderInspectionReportHtml,
} from '../src/main/services/documents';
import { parseInspectionSnapshot } from '../src/shared/inspections';

const TODAY = '2026-12-24';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

describe('inspection reliability', () => {
  const ctx = createTestDb('insp-reliable');
  let inspectorId = 0;
  let templateId = 0;
  const previousDataDir = process.env.PBM_DATA_DIR;
  const previousToday = process.env.CN_TODAY;

  beforeAll(() => {
    process.env.PBM_DATA_DIR = ctx.dir;
    process.env.CN_TODAY = TODAY;
    const inspector = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9500', 1, 'Employee', 'Pat Inspector', 'Pat', 'Inspector')`
      )
      .run();
    inspectorId = Number(inspector.lastInsertRowid);
    ctx.db
      .prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, rate_cents, default_hours, tax_free_threshold)
         VALUES (?, '9500', 3000, 8, 1)`
      )
      .run(inspectorId);
    const saved = saveJobTemplate(
      {
        business_id: 1,
        name: 'House check',
        checklist: [
          { id: 'c1', text: 'Smoke alarm' },
          { id: 'c2', text: 'Windows' },
        ],
      },
      ctx.db
    );
    expect(saved.ok).toBe(true);
    templateId = saved.id!;
  });

  afterAll(() => {
    process.env.PBM_DATA_DIR = previousDataDir;
    process.env.CN_TODAY = previousToday;
    ctx.close();
  });

  function schedule(dueDate: string, repeat = 'once') {
    const saved = saveInspection(
      {
        business_id: 1,
        template_id: templateId,
        property_id: 1,
        inspector_contact_id: inspectorId,
        due_date: dueDate,
        due_time: '09:00',
        repeat_rule: repeat,
      },
      ctx.db
    );
    expect(saved.ok, saved.error).toBe(true);
    return saved.task!.task_no;
  }

  function markAll(
    taskNo: number,
    results: Record<string, { result: 'Pass' | 'Fail' | 'N/A'; note?: string }>
  ) {
    const inspection = getInspection(taskNo, ctx.db)!;
    const snapshot = inspection.snapshot;
    snapshot.checklist = snapshot.checklist.map((item) => ({
      ...item,
      result: results[item.id]?.result || 'Pass',
      note: results[item.id]?.note || '',
    }));
    expect(saveInspectionChecklist(taskNo, snapshot, ctx.db).ok).toBe(true);
    return snapshot;
  }

  function addPhoto(taskNo: number, itemId: string, name = 'fail.png') {
    const added = addInspectionPhoto(taskNo, itemId, name, new Uint8Array(PNG), ctx.db);
    expect(added.ok, added.error).toBe(true);
    return added.photo_id!;
  }

  it('keeps an existing inspection and its photo readable', () => {
    const taskNo = schedule(TODAY);
    addPhoto(taskNo, 'c1', 'old.png');
    const loaded = getInspection(taskNo, ctx.db);
    expect(loaded?.photos).toHaveLength(1);
    expect(loaded?.snapshot.checklist[0].photo_id).toBe(loaded?.photos[0].id);
  });

  it('blocks complete until a failed item has a note and a photo', () => {
    const taskNo = schedule(TODAY);
    const snapshot = markAll(taskNo, { c1: { result: 'Fail' } });
    const blocked = completeInspection(taskNo, snapshot, undefined, ctx.db);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/note/i);

    const withNote = markAll(taskNo, { c1: { result: 'Fail', note: 'Chirping' } });
    const noPhoto = completeInspection(taskNo, withNote, undefined, ctx.db);
    expect(noPhoto.ok).toBe(false);
    expect(noPhoto.error).toMatch(/photo/i);
  });

  it('allows several photos, shows the date added, and removes only while open', () => {
    const taskNo = schedule(TODAY);
    const first = addPhoto(taskNo, 'c1', 'one.png');
    const second = addPhoto(taskNo, 'c1', 'two.png');
    const loaded = getInspection(taskNo, ctx.db)!;
    expect(loaded.photos.filter((photo) => photo.item_id === 'c1')).toHaveLength(2);
    expect(loaded.photos[0].created_at).toBeTruthy();
    expect(removeInspectionPhoto(first, ctx.db).ok).toBe(true);
    expect(getInspection(taskNo, ctx.db)?.photos.map((photo) => photo.id)).toEqual([second]);

    const snapshot = markAll(taskNo, {
      c1: { result: 'Fail', note: 'Cracked' },
    });
    addPhoto(taskNo, 'c1', 'proof.png');
    expect(completeInspection(taskNo, snapshot, { skipJobsReason: 'Owner fixing' }, ctx.db).ok).toBe(
      true
    );
    expect(removeInspectionPhoto(second, ctx.db).ok).toBe(false);
  });

  it('asks before completing failed items with no job, and requires a reason to skip', () => {
    const taskNo = schedule(TODAY);
    const snapshot = markAll(taskNo, { c1: { result: 'Fail', note: 'Broken' } });
    addPhoto(taskNo, 'c1');
    const asked = completeInspection(taskNo, snapshot, undefined, ctx.db);
    expect(asked.ok).toBe(false);
    expect(asked.needs_job_decision).toBe(true);
    expect(asked.failed_without_jobs?.[0].text).toBe('Smoke alarm');

    const skipped = completeInspection(taskNo, snapshot, { skipJobsReason: '' }, ctx.db);
    expect(skipped.needs_job_decision).toBe(true);

    const done = completeInspection(
      taskNo,
      snapshot,
      { skipJobsReason: 'Quoted separately' },
      ctx.db
    );
    expect(done.ok, done.error).toBe(true);
    expect(getInspection(taskNo, ctx.db)?.complete_without_jobs_reason).toBe('Quoted separately');
  });

  it('creates jobs from failed items with the note, photo copies, no past due date, and links both ways', () => {
    const taskNo = schedule('2026-12-01');
    const snapshot = markAll(taskNo, { c2: { result: 'Fail', note: 'Sash stuck' } });
    addPhoto(taskNo, 'c2', 'window.png');
    const created = createJobFromFailedItem(taskNo, 'c2', ctx.db);
    expect(created.ok, created.error).toBe(true);
    const job = getJob(created.job_no!, ctx.db)!;
    expect(job.work_order_notes).toBe('Sash stuck');
    expect(job.description).toContain('Sash stuck');
    expect(job.due_date).toBe(TODAY);
    expect(job.inspection_task_no).toBe(taskNo);
    expect(job.inspection_item_id).toBe('c2');
    expect(job.photo_rows.length).toBeGreaterThan(0);
    expect(fs.existsSync(job.photo_rows[0].file_path)).toBe(true);
    const linked = parseInspectionSnapshot(
      getInspection(taskNo, ctx.db)?.template_snapshot_json
    ).checklist.find((item) => item.id === 'c2');
    expect(linked?.job_no).toBe(created.job_no);

    const completed = completeInspection(taskNo, getInspection(taskNo, ctx.db)!.snapshot, undefined, ctx.db);
    expect(completed.ok, completed.error).toBe(true);
  });

  it('creates jobs when completing with Create jobs', () => {
    const taskNo = schedule(TODAY);
    const snapshot = markAll(taskNo, { c1: { result: 'Fail', note: 'Silent' } });
    addPhoto(taskNo, 'c1');
    const done = completeInspection(taskNo, snapshot, { createJobs: true }, ctx.db);
    expect(done.ok, done.error).toBe(true);
    const item = getInspection(taskNo, ctx.db)!.snapshot.checklist.find((row) => row.id === 'c1');
    expect(item?.job_no).toBeTruthy();
    expect(getJob(item!.job_no!, ctx.db)?.inspection_task_no).toBe(taskNo);
  });

  it('keeps a late repeating series and never creates two next inspections', () => {
    const taskNo = schedule('2026-12-01', 'monthly');
    const snapshot = markAll(taskNo, {});
    const first = completeInspection(taskNo, snapshot, undefined, ctx.db);
    expect(first.ok, first.error).toBe(true);
    expect(first.next_task_no).toBeTruthy();
    const next = getInspection(first.next_task_no!, ctx.db)!;
    expect(next.due_date).toBe('2027-01-01');
    expect(next.series_id).toBe(taskNo);
    expect(next.repeat_rule).toBe('monthly');

    const again = completeInspection(taskNo, snapshot, undefined, ctx.db);
    expect(again.ok).toBe(false);
    const open = listTasksPage(1, { kind: 'inspection', activeOnly: true, limit: 50 }, ctx.db).rows.filter(
      (row) => row.series_id === taskNo
    );
    expect(open).toHaveLength(1);
  });

  it('cancels this one only or stops the series', () => {
    const keepNo = schedule(TODAY, 'weekly');
    const kept = cancelInspection(keepNo, 'Weather', false, ctx.db);
    expect(kept.ok, kept.error).toBe(true);
    expect(kept.next_task_no).toBeTruthy();
    expect(getInspection(kept.next_task_no!, ctx.db)?.due_date).toBe('2026-12-31');

    const stopNo = schedule(TODAY, 'weekly');
    const stopped = cancelInspection(stopNo, 'Sold', true, ctx.db);
    expect(stopped.ok, stopped.error).toBe(true);
    expect(stopped.next_task_no).toBeUndefined();
    const later = listTasksPage(1, { kind: 'inspection', activeOnly: true, limit: 50 }, ctx.db).rows.filter(
      (row) => row.series_id === stopNo
    );
    expect(later).toHaveLength(0);
  });

  it('counts overdue, due today and due in 7 days, and prints photos or a missing-file note', () => {
    const overdueNo = schedule('2026-12-20');
    const todayNo = schedule(TODAY);
    const weekNo = schedule('2026-12-28');
    const dash = getDashboardData(1, ctx.db);
    expect(dash.inspections_breakdown.overdue).toBeGreaterThanOrEqual(1);
    expect(dash.inspections_breakdown.due_today).toBeGreaterThanOrEqual(1);
    expect(dash.inspections_breakdown.due_week).toBeGreaterThanOrEqual(1);

    addPhoto(todayNo, 'c1', 'report.png');
    const html = renderInspectionReportHtml(todayNo, ctx.db);
    expect(html).toContain('<img ');
    expect(html).toContain('Smoke alarm');

    const missing = getInspection(todayNo, ctx.db)!.photos[0];
    fs.unlinkSync(missing.file_path);
    const missingHtml = renderInspectionReportHtml(todayNo, ctx.db);
    expect(missingHtml).toContain('Photo file missing');

    const sheet = renderInspectionChecklistHtml(weekNo, ctx.db);
    expect(sheet).toContain('INSPECTION CHECKLIST');
    expect(sheet).toContain('☐ Pass');
    expect(sheet).toContain('Windows');
    expect(sheet).not.toContain('Fail</td><td>Broken');

    const overdueRows = listTasksPage(
      1,
      { kind: 'inspection', due: 'overdue', activeOnly: true, limit: 50 },
      ctx.db
    ).rows;
    expect(overdueRows.some((row) => row.task_no === overdueNo)).toBe(true);
  });
});

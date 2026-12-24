import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createJob, listTasksPage, updateJob } from '../src/main/services/jobs';
import { getWorkloadCounts, listHistory } from '../src/main/services/history';
import { formatJobDue, isJobOverdue } from '../src/shared/calc';

const TODAY = '2026-12-24';

describe('job due time', () => {
  const ctx = createTestDb('job-due-time');
  let workerId = 0;

  beforeAll(() => {
    process.env.CN_TODAY = TODAY;
    process.env.CN_NOW = '10:00';
    const worker = ctx.db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('EMP9700', 1, 'Employee', 'Due Worker', 'Due', 'Worker')`
      )
      .run();
    workerId = Number(worker.lastInsertRowid);
  });

  afterAll(() => {
    delete process.env.CN_TODAY;
    delete process.env.CN_NOW;
    ctx.close();
  });

  it('needs a due date, copies the time to the linked task, and treats a missing time as end of day', () => {
    expect(isJobOverdue(TODAY, '', TODAY, '10:00')).toBe(false);
    expect(isJobOverdue(TODAY, '09:00', TODAY, '10:00')).toBe(true);
    expect(isJobOverdue(TODAY, '11:00', TODAY, '10:00')).toBe(false);
    expect(isJobOverdue('2026-12-23', '', TODAY, '10:00')).toBe(true);
    expect(formatJobDue(TODAY, '09:30')).toBe('24/12/26 09:30');
    expect(formatJobDue(TODAY, '')).toBe('24/12/26');

    const noDate = createJob(
      { property_id: 1, summary: 'Time without date', due_time: '09:00' },
      ctx.db
    );
    expect(noDate.ok).toBe(false);

    const created = createJob(
      {
        property_id: 1,
        summary: 'Timed job',
        quote_needed: 0,
        assigned_contact_id: workerId,
        due_date: TODAY,
        due_time: '09:00',
      },
      ctx.db
    );
    expect(created.ok).toBe(true);
    expect(created.job?.due_time).toBe('09:00');

    const tasks = listTasksPage(1, { q: 'Timed job' }, ctx.db).rows;
    expect(tasks).toHaveLength(1);
    expect(tasks[0].due_hour).toBe(9);
    expect(tasks[0].due_time).toBe('09:00');

    const history = listHistory(1, { type: 'job' }, ctx.db);
    expect(history.rows.some((row) => row.no === created.job?.job_no && row.due_time === '09:00')).toBe(
      true
    );

    const counts = getWorkloadCounts(1, ctx.db, TODAY, '10:00');
    expect(counts.overdue).toBeGreaterThan(0);

    const updated = updateJob(
      created.job!.job_no,
      { due_date: TODAY, due_time: '15:00' },
      ctx.db
    );
    expect(updated.ok).toBe(true);
    expect(updated.job?.due_time).toBe('15:00');
    const synced = listTasksPage(1, { q: 'Timed job' }, ctx.db).rows[0];
    expect(synced.due_hour).toBe(15);
    expect(synced.due_time).toBe('15:00');
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createJob, listJobsPage, listTasksPage, updateJob } from '../src/main/services/jobs';
import { runCustomReport, runReport } from '../src/main/services/reports';
import { searchBusiness } from '../src/main/services/search';
import { listHistory } from '../src/main/services/history';

describe('optional job summary', () => {
  const ctx = createTestDb('job-summary');

  afterAll(() => ctx.close());

  it('saves, lists, searches, and reports a job with an empty summary', () => {
    const { db } = ctx;
    const summaryCol = (
      db.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: string; notnull: number }>
    ).find((col) => col.name === 'summary');
    expect(summaryCol).toBeTruthy();

    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('EMP9500', 1, 'Employee', 'Site Worker', 'Site', 'Worker')`
    ).run();
    const workerId = (
      db.prepare(`SELECT id FROM contacts WHERE folio_code = 'EMP9500'`).get() as { id: number }
    ).id;

    const created = createJob(
      {
        property_id: 1,
        summary: '   ',
        quote_needed: 0,
        assigned_contact_id: workerId,
        due_date: '2026-12-28',
      },
      db
    );
    expect(created.ok).toBe(true);
    expect(created.job?.summary).toBe('');
    const jobNo = created.job!.job_no;

    const listed = listJobsPage(1, { q: String(jobNo), limit: 20 }, db).rows.find(
      (row) => row.job_no === jobNo
    );
    expect(listed?.summary).toBe('');

    const task = listTasksPage(1, { q: `Job #${jobNo}`, limit: 20 }, db).rows.find(
      (row) => row.job_no === jobNo
    );
    expect(task?.summary).toBe(`Job #${jobNo}: `);
    expect(String(task?.summary)).not.toMatch(/null|undefined/);

    const hits = searchBusiness(1, String(jobNo), 20, db).rows.filter(
      (row) => row.entity_type === 'job' && row.entity_id === jobNo
    );
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].label).not.toMatch(/null|undefined/);

    const byProperty = runReport('jobs_by_property', 1, {}, db);
    const reportRow = byProperty.rows.find((row) => Number(row.cells[0]) === jobNo);
    expect(reportRow?.cells[2]).toBe('–');

    const custom = runCustomReport(
      { dataset: 'Jobs', columns: ['Job #', 'Summary'] },
      1,
      db
    );
    const customRow = custom.rows.find((row) => Number(row.cells[0]) === jobNo);
    expect(customRow?.cells[1]).toBe('–');

    const history = listHistory(1, { exportAll: true }, db).rows.find(
      (row) => row.kind === 'job' && row.no === jobNo
    );
    expect(history?.summary).toBe('');

    const cleared = updateJob(jobNo, { summary: 'Was filled' }, db);
    expect(cleared.ok).toBe(true);
    const emptied = updateJob(jobNo, { summary: '' }, db);
    expect(emptied.ok).toBe(true);
    expect(emptied.job?.summary).toBe('');
    const linked = listTasksPage(1, { q: `Job #${jobNo}`, limit: 20 }, db).rows.find(
      (row) => row.job_no === jobNo
    );
    expect(linked?.summary).toBe(`Job #${jobNo}: `);
  });
});

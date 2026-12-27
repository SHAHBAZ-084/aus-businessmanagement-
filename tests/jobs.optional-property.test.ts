import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { advanceJob, createJob, listJobsPage, updateJob } from '../src/main/services/jobs';
import { runCustomReport, runReport } from '../src/main/services/reports';
import { searchBusiness } from '../src/main/services/search';
import {
  JOB_DROPDOWN_OTHER,
  jobDropdownSave,
  normalizeJobDropdownStored,
} from '../src/shared/jobFormAccess';

describe('optional job property and access fields', () => {
  const ctx = createTestDb('job-optional-prop');

  afterAll(() => ctx.close());

  it('saves a completely empty job and shows en-dash in reports', () => {
    const { db } = ctx;
    const propCol = (
      db.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: string; notnull: number }>
    ).find((c) => c.name === 'property_id');
    const clientCol = (
      db.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: string; notnull: number }>
    ).find((c) => c.name === 'client_id');
    expect(propCol?.notnull).toBe(0);
    expect(clientCol?.notnull).toBe(0);

    const created = createJob({ business_id: 1, summary: '', quote_needed: 1 }, db);
    expect(created.ok).toBe(true);
    expect(created.job?.property_id).toBeNull();
    expect(created.job?.client_id).toBeNull();
    expect(created.job?.access).toBe('');
    expect(created.job?.reported_by).toBe('');

    const jobNo = created.job!.job_no;
    const listed = listJobsPage(1, { q: String(jobNo), limit: 20 }, db).rows[0];
    expect(listed.property_address).toBeNull();
    expect(listed.client_name).toBeNull();

    const report = runReport('jobs_by_property', 1, {}, db);
    const row = report.rows.find((r) => Number(r.cells[0]) === jobNo);
    expect(row?.cells[1]).toBe('–');

    const custom = runCustomReport(
      { dataset: 'Jobs', columns: ['Job #', 'Property', 'Client'] },
      1,
      db
    );
    const customRow = custom.rows.find((r) => Number(r.cells[0]) === jobNo);
    expect(customRow?.cells[1]).toBe('–');
    expect(customRow?.cells[2]).toBe('–');

    const hits = searchBusiness(1, String(jobNo), 20, db).rows.filter(
      (r) => r.entity_type === 'job' && r.entity_id === jobNo
    );
    expect(hits.length).toBeGreaterThan(0);
  });

  it('stores Other dropdown values and rejects bad due time', () => {
    const { db } = ctx;
    const access = jobDropdownSave(JOB_DROPDOWN_OTHER, '  Site supervisor  ', []);
    const reported = jobDropdownSave(JOB_DROPDOWN_OTHER, '', []);
    expect(access).toBe('Site supervisor');
    expect(reported).toBe(JOB_DROPDOWN_OTHER);

    const created = createJob(
      {
        business_id: 1,
        property_id: 1,
        summary: 'Other fields',
        access,
        reported_by: reported,
        quote_needed: 1,
      },
      db
    );
    expect(created.ok).toBe(true);
    expect(created.job?.access).toBe('Site supervisor');
    expect(created.job?.reported_by).toBe(JOB_DROPDOWN_OTHER);

    const long = 'x'.repeat(120);
    expect(normalizeJobDropdownStored(long).length).toBe(100);

    const badTime = updateJob(
      created.job!.job_no,
      { due_date: '2026-01-01', due_time: '99:99' },
      db
    );
    expect(badTime.ok).toBe(false);
  });

  it('blocks invoice advance without property on the job', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name)
       VALUES ('EMP9510', 1, 'Employee', 'Worker')`
    ).run();
    const workerId = (
      db.prepare(`SELECT id FROM contacts WHERE folio_code = 'EMP9510'`).get() as { id: number }
    ).id;

    const created = createJob(
      {
        business_id: 1,
        summary: 'No prop invoice',
        quote_needed: 1,
        assigned_contact_id: workerId,
      },
      db
    );
    expect(created.ok).toBe(true);
    const jobNo = created.job!.job_no;

    expect(advanceJob(jobNo, { quote_amount_cents: 10000 }, db).ok).toBe(true);
    expect(advanceJob(jobNo, {}, db).ok).toBe(true);
    expect(
      advanceJob(
        jobNo,
        { assigned_contact_id: workerId, due_date: '2026-12-30', due_time: '' },
        db
      ).ok
    ).toBe(true);
    expect(advanceJob(jobNo, { completion_report: 'Done' }, db).ok).toBe(true);

    const inv = advanceJob(jobNo, {}, db);
    expect(inv.ok).toBe(false);
    expect(inv.error).toMatch(/property/i);
  });
});
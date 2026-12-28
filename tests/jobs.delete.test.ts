import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  assessJobDelete,
  createJob,
  deleteJob,
  getJob,
  updateJob,
} from '../src/main/services/jobs';
import {
  ADMIN_ELEVATED_CHANNELS,
  assertChannelAllowed,
  markSessionUnlocked,
  resetSessionGateForTests,
} from '../src/main/sessionGate';
describe('job delete', () => {
  const ctx = createTestDb('jobs-delete');
  let bareJobNo = 0;

  beforeAll(() => {
    const created = createJob({ property_id: 1, summary: 'Deletable job', quote_needed: 1 }, ctx.db);
    expect(created.ok).toBe(true);
    bareJobNo = created.job!.job_no;
  });

  afterAll(() => ctx.close());

  it('accepts confirmation with a leading hash', () => {
    const created = createJob({ property_id: 1, summary: 'Hash confirm job' }, ctx.db);
    expect(created.ok).toBe(true);
    const jobNo = created.job!.job_no;
    const res = deleteJob(jobNo, `#${jobNo}`, ctx.db);
    expect(res.ok).toBe(true);
  });

  it('allows delete when nothing is linked', () => {
    const check = assessJobDelete(bareJobNo, ctx.db);
    expect(check.can_delete).toBe(true);
    const res = deleteJob(bareJobNo, String(bareJobNo), ctx.db);
    expect(res.ok).toBe(true);
    expect(getJob(bareJobNo, ctx.db)).toBeNull();
    expect(
      ctx.db.prepare('SELECT 1 AS x FROM retired_job_numbers WHERE job_no = ?').get(bareJobNo)
    ).toBeTruthy();
  });

  it('blocks delete when an invoice is linked', () => {
    const created = createJob({ property_id: 1, summary: 'Invoiced job' }, ctx.db);
    const jobNo = created.job!.job_no;
    ctx.db
      .prepare(
        `INSERT INTO invoices
         (business_id, number, client_id, property_id, reference, issue_date, due_date, is_draft, job_no, price_mode, net_cents, gst_cents, total_cents)
         VALUES (1, 'DELINV', 1, 1, '', '2026-12-01', '', 1, ?, 'inclusive', 0, 0, 0)`
      )
      .run(jobNo);
    const check = assessJobDelete(jobNo, ctx.db);
    expect(check.can_delete).toBe(false);
    expect(check.links.some((l) => l.includes('DELINV'))).toBe(true);
    const res = deleteJob(jobNo, String(jobNo), ctx.db);
    expect(res.ok).toBe(false);
    expect(res.suggest_cancel).toBe(true);
    expect(getJob(jobNo, ctx.db)).not.toBeNull();
  });

  it('blocks delete when a workflow task is linked', () => {
    const created = createJob(
      {
        property_id: 1,
        summary: 'Tasked job',
        quote_needed: 0,
        assigned_contact_id: 1,
        due_date: '2026-12-20',
      },
      ctx.db
    );
    const jobNo = created.job!.job_no;
    const check = assessJobDelete(jobNo, ctx.db);
    expect(check.can_delete).toBe(false);
    expect(check.links.some((l) => /Task #/i.test(l))).toBe(true);
  });

  it('never reuses a retired job number', () => {
    const oldNo = bareJobNo;
    const next = createJob({ property_id: 1, summary: 'Next job' }, ctx.db);
    expect(next.ok).toBe(true);
    expect(next.job!.job_no).not.toBe(oldNo);
  });

  it('allows job delete without admin elevation on IPC channel', () => {
    resetSessionGateForTests();
    markSessionUnlocked();
    expect(() => assertChannelAllowed('jobs:delete')).not.toThrow();
    expect(ADMIN_ELEVATED_CHANNELS.has('jobs:delete')).toBe(false);
  });

  it('updateJob keeps the same job number', () => {
    const created = createJob({ property_id: 1, summary: 'Edit me' }, ctx.db);
    const jobNo = created.job!.job_no;
    const res = updateJob(jobNo, { summary: 'Edited title', description: 'x' }, ctx.db);
    expect(res.ok).toBe(true);
    expect(res.job?.job_no).toBe(jobNo);
    expect(res.job?.summary).toBe('Edited title');
  });
});
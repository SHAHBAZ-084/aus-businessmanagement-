import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { createJob, getJob, listPresetTemplates, saveJobTemplate } from '../src/main/services/jobs';
import {
  buildJobSnapshot,
  emptyFieldValues,
  missingRequiredFields,
  normalizeChecklist,
  normalizeCustomFields,
  templateFieldsWereTyped,
} from '../src/shared/jobTemplates';

describe('job templates', () => {
  const ctx = createTestDb('job-templates');

  afterAll(() => ctx.close());

  it('normalises custom fields, warns only after typing, and keeps a job copy', () => {
    const fields = normalizeCustomFields([
      { id: 'area', label: 'Area', type: 'text', required: true },
      { id: 'rooms', label: 'Rooms', type: 'number' },
      { id: 'pets', label: 'Pets', type: 'yesno' },
      { id: 'when', label: 'When', type: 'date' },
      { id: 'finish', label: 'Finish', type: 'dropdown', options: ['Basic', 'Deep'] },
    ]);
    expect(fields).toHaveLength(5);
    const values = emptyFieldValues(fields);
    const checklist = normalizeChecklist([{ id: '1', text: 'Mow lawn' }]);
    expect(templateFieldsWereTyped(values, checklist)).toBe(false);
    expect(missingRequiredFields(fields, values)).toBe('Fill in Area');
    values.area = 'Front';
    expect(templateFieldsWereTyped(values, checklist)).toBe(true);
    expect(missingRequiredFields(fields, values)).toBeNull();

    const saved = saveJobTemplate(
      {
        business_id: 1,
        name: 'Inspection',
        job_type: 'Inspection',
        default_priority: 'High',
        estimated_hours: 1.5,
        quote_needed: 1,
        custom_fields: fields,
        checklist,
        payload: { summary: 'Inspection', property_id: 1, due_date: '2026-12-23' },
      },
      ctx.db
    );
    expect(saved.ok).toBe(true);
    const listed = listPresetTemplates(1, 'job', ctx.db).find((row) => row.id === saved.id);
    expect(listed?.payload.property_id).toBeUndefined();
    expect(listed?.payload.due_date).toBeUndefined();

    const snapshot = buildJobSnapshot(
      {
        id: saved.id,
        name: 'Inspection',
        job_type: 'Inspection',
        custom_fields: fields,
        checklist,
      },
      values,
      checklist
    );
    const created = createJob(
      {
        property_id: 1,
        summary: 'Inspection',
        template_id: saved.id,
        template_snapshot_json: JSON.stringify(snapshot),
      },
      ctx.db
    );
    expect(created.ok).toBe(true);
    const job = getJob(created.job!.job_no, ctx.db);
    const stored = JSON.parse(job?.template_snapshot_json || '{}') as {
      values: Record<string, string>;
      custom_fields: unknown[];
      checklist: Array<{ text: string }>;
    };
    expect(stored.values.area).toBe('Front');
    expect(stored.custom_fields).toHaveLength(5);
    expect(stored.checklist[0].text).toBe('Mow lawn');

    saveJobTemplate(
      {
        id: saved.id,
        business_id: 1,
        name: 'Inspection',
        custom_fields: [{ id: 'area', label: 'Changed', type: 'text' }],
        checklist: [{ id: '1', text: 'Changed item' }],
      },
      ctx.db
    );
    const after = JSON.parse(getJob(created.job!.job_no, ctx.db)?.template_snapshot_json || '{}') as {
      custom_fields: Array<{ label: string }>;
    };
    expect(after.custom_fields[0].label).toBe('Area');
  });
});

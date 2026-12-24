import React, { useState } from 'react';
import { PRIORITIES_JOB } from '../../shared/constants';
import {
  JobChecklistItem,
  JobCustomField,
  JobFieldType,
  normalizeChecklist,
  normalizeCustomFields,
} from '../../shared/jobTemplates';
import { FieldRow, Modal, Segmented } from './UI';
import { NonNegativeInput } from './NonNegativeInput';

export type JobTemplateRow = {
  id: number;
  name: string;
  payload: Record<string, unknown>;
  job_type?: string;
  default_priority?: string;
  estimated_hours?: number;
  quote_needed?: number;
  custom_fields?: unknown[];
  checklist?: unknown[];
};

const STARTER_TYPES = ['Cleaning', 'Maintenance', 'Gardening', 'Inspection'];
const FIELD_TYPES: Array<{ id: JobFieldType; label: string }> = [
  { id: 'text', label: 'Text' },
  { id: 'number', label: 'Number' },
  { id: 'yesno', label: 'Yes/No' },
  { id: 'date', label: 'Date' },
  { id: 'dropdown', label: 'Dropdown' },
];

const emptyDraft = () => ({
  id: 0,
  name: '',
  job_type: '',
  default_priority: 'Medium',
  estimated_hours: '',
  quote_needed: true,
  custom_fields: [] as JobCustomField[],
  checklist: [] as JobChecklistItem[],
});

export function JobTemplatesModal({
  businessId,
  templates,
  onClose,
  onChanged,
  showToast,
  listTitle = 'Job templates',
}: {
  businessId: number;
  templates: JobTemplateRow[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  showToast: (msg: string) => void;
  listTitle?: string;
}) {
  const [draft, setDraft] = useState<ReturnType<typeof emptyDraft> | null>(null);

  const startEdit = (row?: JobTemplateRow) => {
    if (!row) {
      setDraft(emptyDraft());
      return;
    }
    setDraft({
      id: row.id,
      name: row.name,
      job_type: row.job_type || String(row.payload.job_type || ''),
      default_priority: row.default_priority || String(row.payload.priority || 'Medium'),
      estimated_hours: row.estimated_hours ? String(row.estimated_hours) : '',
      quote_needed: row.quote_needed == null ? true : Number(row.quote_needed) === 1,
      custom_fields: normalizeCustomFields(row.custom_fields),
      checklist: normalizeChecklist(row.checklist),
    });
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      showToast('Type a template name');
      return;
    }
    const res = await window.api.jobs.saveTemplate({
      id: draft.id || undefined,
      business_id: businessId,
      name: draft.name.trim(),
      job_type: draft.job_type.trim(),
      default_priority: draft.default_priority,
      estimated_hours: Number(draft.estimated_hours || 0),
      quote_needed: draft.quote_needed ? 1 : 0,
      custom_fields: draft.custom_fields,
      checklist: draft.checklist.map((item) => ({ id: item.id, text: item.text })),
      payload: {
        summary: draft.name.trim(),
        description: '',
        priority: draft.default_priority,
      },
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save template');
      return;
    }
    setDraft(null);
    await onChanged();
    showToast('Template saved');
  };

  return (
    <Modal
      title={draft ? (draft.id ? 'Edit template' : 'New template') : listTitle}
      onClose={onClose}
      width={720}
      footer={
        draft ? (
          <>
            <button type="button" className="b ol" onClick={() => setDraft(null)}>
              Back
            </button>
            <button type="button" className="b bl" onClick={() => void save()}>
              Save
            </button>
          </>
        ) : (
          <>
            <button type="button" className="b ol" onClick={onClose}>
              Close
            </button>
            <button type="button" className="b bl" onClick={() => startEdit()}>
              New template
            </button>
          </>
        )
      }
    >
      {draft ? (
        <>
          <FieldRow label="Name *">
            <input
              className="in"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Type">
            <input
              className="in"
              list="job-template-types"
              value={draft.job_type}
              onChange={(e) => setDraft({ ...draft, job_type: e.target.value })}
            />
            <datalist id="job-template-types">
              {STARTER_TYPES.map((type) => (
                <option key={type} value={type} />
              ))}
            </datalist>
          </FieldRow>
          <b>Default priority</b>
          <Segmented
            options={[...PRIORITIES_JOB]}
            value={draft.default_priority}
            onChange={(v) => setDraft({ ...draft, default_priority: v })}
          />
          <FieldRow label="Estimated hours">
            <NonNegativeInput
              ariaLabel="Estimated hours"
              step="0.25"
              value={draft.estimated_hours}
              onValue={(estimated_hours) => setDraft({ ...draft, estimated_hours })}
            />
          </FieldRow>
          <p>
            <label>
              <input
                type="checkbox"
                checked={draft.quote_needed}
                onChange={(e) => setDraft({ ...draft, quote_needed: e.target.checked })}
              />{' '}
              Quote needed
            </label>
          </p>
          <h2 className="sc">Custom fields</h2>
          {draft.custom_fields.map((field, index) => (
            <div key={field.id} className="row" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <input
                className="in"
                placeholder="Field name"
                value={field.label}
                onChange={(e) => {
                  const custom_fields = draft.custom_fields.slice();
                  custom_fields[index] = { ...field, label: e.target.value };
                  setDraft({ ...draft, custom_fields });
                }}
              />
              <select
                className="in"
                value={field.type}
                onChange={(e) => {
                  const custom_fields = draft.custom_fields.slice();
                  custom_fields[index] = {
                    ...field,
                    type: e.target.value as JobFieldType,
                    options: e.target.value === 'dropdown' ? field.options || [] : [],
                  };
                  setDraft({ ...draft, custom_fields });
                }}
              >
                {FIELD_TYPES.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.label}
                  </option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(field.required)}
                  onChange={(e) => {
                    const custom_fields = draft.custom_fields.slice();
                    custom_fields[index] = { ...field, required: e.target.checked };
                    setDraft({ ...draft, custom_fields });
                  }}
                />{' '}
                Required
              </label>
              {field.type === 'dropdown' ? (
                <input
                  className="in"
                  placeholder="Options, comma separated"
                  value={(field.options || []).join(', ')}
                  onChange={(e) => {
                    const custom_fields = draft.custom_fields.slice();
                    custom_fields[index] = {
                      ...field,
                      options: e.target.value.split(',').map((opt) => opt.trim()),
                    };
                    setDraft({ ...draft, custom_fields });
                  }}
                />
              ) : null}
              <button
                type="button"
                className="b ol"
                onClick={() =>
                  setDraft({
                    ...draft,
                    custom_fields: draft.custom_fields.filter((row) => row.id !== field.id),
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="b ol"
            onClick={() =>
              setDraft({
                ...draft,
                custom_fields: [
                  ...draft.custom_fields,
                  {
                    id: `f${Date.now()}`,
                    label: '',
                    type: 'text',
                    required: false,
                    options: [],
                  },
                ],
              })
            }
          >
            Add field
          </button>
          <h2 className="sc">Checklist</h2>
          {draft.checklist.map((item, index) => (
            <div key={item.id} className="row" style={{ marginBottom: 8 }}>
              <input
                className="in"
                style={{ flex: 1 }}
                value={item.text}
                onChange={(e) => {
                  const checklist = draft.checklist.slice();
                  checklist[index] = { ...item, text: e.target.value };
                  setDraft({ ...draft, checklist });
                }}
              />
              <button
                type="button"
                className="b ol"
                onClick={() =>
                  setDraft({
                    ...draft,
                    checklist: draft.checklist.filter((row) => row.id !== item.id),
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="b ol"
            onClick={() =>
              setDraft({
                ...draft,
                checklist: [...draft.checklist, { id: `c${Date.now()}`, text: '' }],
              })
            }
          >
            Add checklist item
          </button>
        </>
      ) : templates.length ? (
        templates.map((row) => (
          <div className="row" key={row.id} style={{ marginBottom: 8 }}>
            <div>
              <b>{row.name}</b>
              <div className="mu" style={{ fontSize: 12 }}>
                {row.job_type || 'No type'} · {row.default_priority || 'Medium'} ·{' '}
                {Number(row.quote_needed ?? 1) === 1 ? 'Quote needed' : 'No quote'}
              </div>
            </div>
            <span className="sp" />
            <button type="button" className="b ol" onClick={() => startEdit(row)}>
              Edit
            </button>
            <button
              type="button"
              className="b ol"
              onClick={async () => {
                const res = await window.api.jobs.copyTemplate(row.id);
                if (!res.ok) {
                  showToast(res.error || 'Could not copy template');
                  return;
                }
                await onChanged();
                showToast('Template copied');
              }}
            >
              Copy
            </button>
            <button
              type="button"
              className="b ol"
              onClick={async () => {
                await window.api.jobs.archiveTemplate(row.id);
                await onChanged();
                showToast('Template archived');
              }}
            >
              Archive
            </button>
          </div>
        ))
      ) : (
        <p className="mu">No saved templates yet. Create one here, or save one from New Job.</p>
      )}
    </Modal>
  );
}

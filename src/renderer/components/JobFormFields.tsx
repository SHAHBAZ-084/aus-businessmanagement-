import React from 'react';
import { PRIORITIES_JOB } from '../../shared/constants';
import { JobChecklistItem, JobCustomField } from '../../shared/jobTemplates';
import { Property } from '../../shared/types';
import { AsyncSelect } from './AsyncSelect';
import { FieldRow, Segmented } from './UI';
import { DateField } from './DateField';
import { NonNegativeInput } from './NonNegativeInput';

export const SAFE_JOB_PHOTO_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.bmp,image/png,image/jpeg,image/gif,image/webp,image/bmp';

export type JobFormState = {
  property_id: number;
  assigned_contact_id: number | null;
  start_date: string;
  due_date: string;
  due_time: string;
  estimated_hours: string;
  priority: string;
  summary: string;
  description: string;
  reported_by: string;
  access: string;
  work_order_notes: string;
  quote_needed: boolean;
};

export function isSafeJobPhotoFile(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
}

export function JobFormFields({
  form,
  setForm,
  properties,
  formAssignLabel,
  setFormAssignLabel,
  loadAssignees,
  customFields,
  fieldValues,
  setFieldValues,
  checklist,
  setChecklist,
  templateSelect,
}: {
  form: JobFormState;
  setForm: (next: JobFormState) => void;
  properties: Property[];
  formAssignLabel: string;
  setFormAssignLabel: (label: string) => void;
  loadAssignees: React.ComponentProps<typeof AsyncSelect>['loadPage'];
  customFields: JobCustomField[];
  fieldValues: Record<string, string>;
  setFieldValues: (next: Record<string, string>) => void;
  checklist: JobChecklistItem[];
  setChecklist: (next: JobChecklistItem[]) => void;
  templateSelect?: React.ReactNode;
}) {
  return (
    <>
      <h2 className="sc">What</h2>
      {templateSelect}
      <FieldRow label="Summary *">
        <input
          className="in"
          value={form.summary}
          onChange={(e) => setForm({ ...form, summary: e.target.value })}
        />
      </FieldRow>
      <textarea
        className="in"
        placeholder="Description"
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
      />
      <b>Priority *</b>
      <Segmented
        options={[...PRIORITIES_JOB]}
        value={form.priority}
        onChange={(v) => setForm({ ...form, priority: v })}
      />
      <FieldRow label="Quote needed">
        <label>
          <input
            type="checkbox"
            checked={form.quote_needed}
            onChange={(e) => setForm({ ...form, quote_needed: e.target.checked })}
          />{' '}
          Ask for a quote before assigning
        </label>
      </FieldRow>

      <h2 className="sc">Where</h2>
      <FieldRow label="Property *">
        <select
          className="in"
          value={form.property_id || ''}
          onChange={(e) => setForm({ ...form, property_id: Number(e.target.value) })}
        >
          <option value="">Select or search...</option>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.address}
            </option>
          ))}
        </select>
      </FieldRow>
      {form.property_id ? (
        (() => {
          const property = properties.find((p) => p.id === form.property_id);
          return property ? (
            <div className="mu" style={{ marginBottom: 10 }}>
              <div>Address: {property.address}</div>
              <div>Owner: {property.owner_name || '–'}</div>
              <div>Phone: {property.owner_phone || '–'}</div>
            </div>
          ) : null;
        })()
      ) : null}
      <FieldRow label="Access *">
        <select
          className="in"
          value={form.access}
          onChange={(e) => setForm({ ...form, access: e.target.value })}
        >
          <option value="">Select...</option>
          <option>Client</option>
          <option>Key held</option>
          <option>Tenant</option>
        </select>
      </FieldRow>
      <FieldRow label="Reported by *">
        <select
          className="in"
          value={form.reported_by}
          onChange={(e) => setForm({ ...form, reported_by: e.target.value })}
        >
          <option value="">Select...</option>
          <option>Client</option>
          <option>Owner</option>
          <option>Staff</option>
        </select>
      </FieldRow>

      <h2 className="sc">Who</h2>
      <FieldRow label="Employee or contractor">
        <AsyncSelect
          value={form.assigned_contact_id}
          label={formAssignLabel}
          placeholder="Unassigned"
          loadPage={loadAssignees}
          onChange={(id, item) => {
            setForm({
              ...form,
              assigned_contact_id: id != null ? Number(id) : null,
            });
            setFormAssignLabel(item?.label || '');
          }}
        />
      </FieldRow>
      <FieldRow label="Start date">
        <DateField
          ariaLabel="Start date"
          value={form.start_date}
          onChange={(start_date) => setForm({ ...form, start_date })}
        />
      </FieldRow>
      <FieldRow label="Due date">
        <DateField
          ariaLabel="Due date"
          value={form.due_date}
          onChange={(due_date) => setForm({ ...form, due_date, due_time: due_date ? form.due_time : '' })}
        />
      </FieldRow>
      <FieldRow label="Due time">
        <input
          className="in"
          type="time"
          aria-label="Due time"
          disabled={!form.due_date}
          value={form.due_time}
          onChange={(e) => setForm({ ...form, due_time: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="Estimated hours">
        <NonNegativeInput
          ariaLabel="Estimated hours"
          step="0.25"
          value={form.estimated_hours}
          onValue={(estimated_hours) => setForm({ ...form, estimated_hours })}
        />
      </FieldRow>
      <b>Job notes</b>
      <textarea
        className="in"
        placeholder="Contractor instructions"
        value={form.work_order_notes}
        onChange={(e) => setForm({ ...form, work_order_notes: e.target.value })}
      />

      {customFields.length ? (
        <>
          <h2 className="sc">Template fields</h2>
          {customFields.map((field) => (
            <FieldRow key={field.id} label={`${field.label}${field.required ? ' *' : ''}`}>
              {field.type === 'yesno' ? (
                <select
                  className="in"
                  value={fieldValues[field.id] || ''}
                  onChange={(e) => setFieldValues({ ...fieldValues, [field.id]: e.target.value })}
                >
                  <option value="">Select</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              ) : field.type === 'dropdown' ? (
                <select
                  className="in"
                  value={fieldValues[field.id] || ''}
                  onChange={(e) => setFieldValues({ ...fieldValues, [field.id]: e.target.value })}
                >
                  <option value="">Select</option>
                  {(field.options || []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.type === 'number' ? (
                <NonNegativeInput
                  ariaLabel={field.label}
                  value={fieldValues[field.id] || ''}
                  onValue={(value) => setFieldValues({ ...fieldValues, [field.id]: value })}
                />
              ) : field.type === 'date' ? (
                <DateField
                  ariaLabel={field.label}
                  value={fieldValues[field.id] || ''}
                  onChange={(value) => setFieldValues({ ...fieldValues, [field.id]: value })}
                />
              ) : (
                <input
                  className="in"
                  type="text"
                  value={fieldValues[field.id] || ''}
                  onChange={(e) => setFieldValues({ ...fieldValues, [field.id]: e.target.value })}
                />
              )}
            </FieldRow>
          ))}
        </>
      ) : null}

      {checklist.length ? (
        <>
          <h2 className="sc">Checklist</h2>
          {checklist.map((item) => (
            <p key={item.id}>
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(item.done)}
                  onChange={(e) =>
                    setChecklist(
                      checklist.map((row) =>
                        row.id === item.id ? { ...row, done: e.target.checked } : row
                      )
                    )
                  }
                />{' '}
                {item.text}
              </label>
            </p>
          ))}
        </>
      ) : null}
    </>
  );
}

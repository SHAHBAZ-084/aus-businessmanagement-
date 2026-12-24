import React, { useMemo } from 'react';
import { formatDateAU } from '../../shared/calc';
import { DateField } from './DateField';
import {
  INSPECTION_REPEAT_LABELS,
  INSPECTION_REPEATS,
  INSPECTION_RESULTS,
  InspectionRepeat,
  InspectionSnapshot,
  parseInspectionSnapshot,
} from '../../shared/inspections';
import { Property, Task } from '../../shared/types';
import { makeContactLoadPage } from '../utils/asyncPickers';
import { AsyncSelect } from './AsyncSelect';
import { SAFE_JOB_PHOTO_ACCEPT, isSafeJobPhotoFile } from './JobFormFields';
import { JobTemplateRow } from './JobTemplatesModal';
import { FieldRow, Modal, Segmented } from './UI';
import { NonNegativeInput } from './NonNegativeInput';

export type InspectionFormState = {
  template_id: number;
  property_id: number;
  inspector_contact_id: number | null;
  due_date: string;
  due_time: string;
  repeat_rule: InspectionRepeat;
};

export const emptyInspectionForm = (today: string): InspectionFormState => ({
  template_id: 0,
  property_id: 0,
  inspector_contact_id: null,
  due_date: today,
  due_time: '09:00',
  repeat_rule: 'once',
});

export function InspectionFormModal({
  title,
  businessId,
  properties,
  templates,
  form,
  setForm,
  inspectorLabel,
  setInspectorLabel,
  onClose,
  onSave,
}: {
  title: string;
  businessId: number;
  properties: Property[];
  templates: JobTemplateRow[];
  form: InspectionFormState;
  setForm: (next: InspectionFormState) => void;
  inspectorLabel: string;
  setInspectorLabel: (label: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const loadInspectors = useMemo(
    () => makeContactLoadPage(businessId, { types: ['Employee', 'Contractor'] }),
    [businessId]
  );
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="b ol" onClick={onClose}>
            Don’t Save
          </button>
          <button type="button" className="b bl" onClick={onSave}>
            Save
          </button>
        </>
      }
    >
      <FieldRow label="Template *">
        <select
          className="in"
          value={form.template_id || ''}
          onChange={(e) => setForm({ ...form, template_id: Number(e.target.value) })}
        >
          <option value="">Select...</option>
          {templates.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </FieldRow>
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
      <FieldRow label="Inspector *">
        <AsyncSelect
          value={form.inspector_contact_id}
          label={inspectorLabel}
          placeholder="Select or search…"
          loadPage={loadInspectors}
          onChange={(id, item) => {
            setForm({
              ...form,
              inspector_contact_id: id != null ? Number(id) : null,
            });
            setInspectorLabel(item?.label || '');
          }}
        />
      </FieldRow>
      <FieldRow label="Date *">
        <DateField
          ariaLabel="Inspection date"
          value={form.due_date}
          onChange={(due_date) => setForm({ ...form, due_date })}
        />
      </FieldRow>
      <FieldRow label="Time *">
        <input
          className="in"
          type="time"
          value={form.due_time}
          onChange={(e) => setForm({ ...form, due_time: e.target.value })}
        />
      </FieldRow>
      <b>Repeat *</b>
      <Segmented
        options={INSPECTION_REPEATS.map((rule) => INSPECTION_REPEAT_LABELS[rule])}
        value={INSPECTION_REPEAT_LABELS[form.repeat_rule]}
        onChange={(label) => {
          const rule = INSPECTION_REPEATS.find((item) => INSPECTION_REPEAT_LABELS[item] === label);
          if (rule) setForm({ ...form, repeat_rule: rule });
        }}
      />
    </Modal>
  );
}

export type InspectionPhotoView = {
  id: number;
  item_id: string;
  created_at?: string;
  missing?: boolean;
  thumb_data_url?: string;
};

export function InspectionViewModal({
  inspection,
  snapshot,
  photos,
  setSnapshot,
  onClose,
  onSave,
  onComplete,
  onEdit,
  onReschedule,
  onCancel,
  onReport,
  onPrintChecklist,
  onCreateJob,
  onOpenJob,
  onPhoto,
  onOpenPhoto,
  onRemovePhoto,
  showToast,
}: {
  inspection: Task;
  snapshot: InspectionSnapshot;
  photos: InspectionPhotoView[];
  setSnapshot: (next: InspectionSnapshot) => void;
  onClose: () => void;
  onSave: () => void;
  onComplete: () => void;
  onEdit: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onReport: () => void;
  onPrintChecklist: () => void;
  onCreateJob: (itemId: string) => void;
  onOpenJob: (jobNo: number) => void;
  onPhoto: (itemId: string, file: File) => void | Promise<void>;
  onOpenPhoto: (photoId: number) => void;
  onRemovePhoto: (photoId: number) => void;
  showToast: (msg: string) => void;
}) {
  const open = inspection.status < 3;
  const repeat = INSPECTION_REPEATS.includes(inspection.repeat_rule as InspectionRepeat)
    ? INSPECTION_REPEAT_LABELS[inspection.repeat_rule as InspectionRepeat]
    : 'Once';
  return (
    <Modal
      title={`Inspection #${inspection.task_no}`}
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="b ol" onClick={onClose}>
            Close
          </button>
          <button type="button" className="b ol" onClick={onReport}>
            Report PDF
          </button>
          <button type="button" className="b ol" onClick={onPrintChecklist}>
            Print checklist
          </button>
          {open ? (
            <>
              <button type="button" className="b ol" onClick={onEdit}>
                Edit
              </button>
              <button type="button" className="b ol" onClick={onReschedule}>
                Reschedule
              </button>
              <button type="button" className="b ol" onClick={onCancel}>
                Cancel
              </button>
              <button type="button" className="b ol" onClick={onSave}>
                Save
              </button>
              <button type="button" className="b bl" onClick={onComplete}>
                Complete
              </button>
            </>
          ) : null}
        </>
      }
    >
      <p>
        <b>{inspection.template_name || inspection.summary}</b>
      </p>
      <p className="mu">
        {inspection.property_address || 'No property'} · {inspection.assignee} ·{' '}
        {formatDateAU(inspection.due_date)}
        {inspection.due_time ? ` ${inspection.due_time}` : ''} · {repeat}
        {inspection.status === 3 ? ' · Complete' : ''}
        {inspection.status === 4 ? ' · Cancelled' : ''}
      </p>
      {inspection.cancel_reason ? <p className="mu">{inspection.cancel_reason}</p> : null}
      {inspection.complete_without_jobs_reason ? (
        <p className="mu">Completed without jobs: {inspection.complete_without_jobs_reason}</p>
      ) : null}

      {snapshot.custom_fields.length ? (
        <>
          <h2 className="sc">Fields</h2>
          {snapshot.custom_fields.map((field) => (
            <FieldRow key={field.id} label={`${field.label}${field.required ? ' *' : ''}`}>
              {field.type === 'yesno' ? (
                <select
                  className="in"
                  disabled={!open}
                  value={snapshot.values[field.id] || ''}
                  onChange={(e) =>
                    setSnapshot({
                      ...snapshot,
                      values: { ...snapshot.values, [field.id]: e.target.value },
                    })
                  }
                >
                  <option value="">Select</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              ) : field.type === 'dropdown' ? (
                <select
                  className="in"
                  disabled={!open}
                  value={snapshot.values[field.id] || ''}
                  onChange={(e) =>
                    setSnapshot({
                      ...snapshot,
                      values: { ...snapshot.values, [field.id]: e.target.value },
                    })
                  }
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
                  disabled={!open}
                  value={snapshot.values[field.id] || ''}
                  onValue={(value) =>
                    setSnapshot({
                      ...snapshot,
                      values: { ...snapshot.values, [field.id]: value },
                    })
                  }
                />
              ) : field.type === 'date' ? (
                <DateField
                  ariaLabel={field.label}
                  disabled={!open}
                  value={snapshot.values[field.id] || ''}
                  onChange={(value) =>
                    setSnapshot({
                      ...snapshot,
                      values: { ...snapshot.values, [field.id]: value },
                    })
                  }
                />
              ) : (
                <input
                  className="in"
                  disabled={!open}
                  type="text"
                  value={snapshot.values[field.id] || ''}
                  onChange={(e) =>
                    setSnapshot({
                      ...snapshot,
                      values: { ...snapshot.values, [field.id]: e.target.value },
                    })
                  }
                />
              )}
            </FieldRow>
          ))}
        </>
      ) : null}

      <h2 className="sc">Checklist</h2>
      {snapshot.checklist.length ? (
        snapshot.checklist.map((item) => (
          <div key={item.id} style={{ marginBottom: 14 }}>
            <b>{item.text}</b>
            <Segmented
              options={[...INSPECTION_RESULTS]}
              value={item.result}
              onChange={(value) => {
                if (!open) return;
                setSnapshot({
                  ...snapshot,
                  checklist: snapshot.checklist.map((row) =>
                    row.id === item.id
                      ? { ...row, result: value as InspectionSnapshot['checklist'][number]['result'] }
                      : row
                  ),
                });
              }}
            />
            <textarea
              className="in"
              placeholder="Note"
              disabled={!open}
              value={item.note}
              onChange={(e) =>
                setSnapshot({
                  ...snapshot,
                  checklist: snapshot.checklist.map((row) =>
                    row.id === item.id ? { ...row, note: e.target.value } : row
                  ),
                })
              }
            />
            <div className="row">
              {open ? (
                <input
                  type="file"
                  accept={SAFE_JOB_PHOTO_ACCEPT}
                  multiple
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    void (async () => {
                      for (const file of files) {
                        if (!isSafeJobPhotoFile(file.name)) {
                          showToast('Only photo files can be attached');
                          continue;
                        }
                        await onPhoto(item.id, file);
                      }
                    })();
                  }}
                />
              ) : null}
              {item.result === 'Fail' ? (
                item.job_no ? (
                  <button type="button" className="b ol" onClick={() => onOpenJob(item.job_no!)}>
                    Job #{item.job_no}
                  </button>
                ) : open || inspection.status === 3 ? (
                  <button type="button" className="b ol" onClick={() => onCreateJob(item.id)}>
                    Create job
                  </button>
                ) : null
              ) : null}
            </div>
            {photos.filter((photo) => photo.item_id === item.id).length ? (
              <div className="row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                {photos
                  .filter((photo) => photo.item_id === item.id)
                  .map((photo) => (
                    <div key={photo.id} style={{ width: 110, marginRight: 8, marginBottom: 8 }}>
                      {photo.thumb_data_url ? (
                        <img
                          src={photo.thumb_data_url}
                          alt=""
                          style={{ width: 96, height: 72, objectFit: 'cover', display: 'block' }}
                        />
                      ) : (
                        <span className="mu">{photo.missing ? 'Photo missing' : 'Photo'}</span>
                      )}
                      <div className="mu">{formatDateAU((photo.created_at || '').slice(0, 10))}</div>
                      <button type="button" className="b ol" onClick={() => onOpenPhoto(photo.id)}>
                        Open
                      </button>{' '}
                      {open ? (
                        <button type="button" className="b ol" onClick={() => onRemovePhoto(photo.id)}>
                          Remove
                        </button>
                      ) : null}
                    </div>
                  ))}
              </div>
            ) : (
              <p className="mu">No photo</p>
            )}
          </div>
        ))
      ) : (
        <p className="mu">This template has no checklist items.</p>
      )}
    </Modal>
  );
}

export function snapshotFromInspection(task: Task & { snapshot?: InspectionSnapshot }): InspectionSnapshot {
  if (task.snapshot) return task.snapshot;
  return parseInspectionSnapshot(task.template_snapshot_json);
}

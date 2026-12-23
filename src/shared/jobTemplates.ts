export type JobFieldType = 'text' | 'number' | 'yesno' | 'date' | 'dropdown';

export interface JobCustomField {
  id: string;
  label: string;
  type: JobFieldType;
  required?: boolean;
  options?: string[];
}

export interface JobChecklistItem {
  id: string;
  text: string;
  done?: boolean;
}

export interface JobTemplateFields {
  id?: number;
  name: string;
  job_type?: string;
  default_priority?: string;
  estimated_hours?: number;
  quote_needed?: number;
  custom_fields?: unknown[];
  checklist?: unknown[];
  payload?: Record<string, unknown>;
}

const FIELD_TYPES = new Set<JobFieldType>(['text', 'number', 'yesno', 'date', 'dropdown']);

export function normalizeCustomFields(raw: unknown): JobCustomField[] {
  if (!Array.isArray(raw)) return [];
  const fields: JobCustomField[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const row = item as Record<string, unknown>;
    const type = FIELD_TYPES.has(row.type as JobFieldType) ? (row.type as JobFieldType) : 'text';
    const label = String(row.label || '').trim();
    if (!label) return;
    const options = Array.isArray(row.options)
      ? row.options.map((opt) => String(opt).trim()).filter(Boolean)
      : String(row.options || '')
          .split(',')
          .map((opt) => opt.trim())
          .filter(Boolean);
    fields.push({
      id: String(row.id || `f${index + 1}`),
      label,
      type,
      required: Boolean(row.required),
      options: type === 'dropdown' ? options : [],
    });
  });
  return fields;
}

export function normalizeChecklist(raw: unknown): JobChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const items: JobChecklistItem[] = [];
  raw.forEach((item, index) => {
    if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>;
      const text = String(row.text || row.label || '').trim();
      if (!text) return;
      items.push({ id: String(row.id || `c${index + 1}`), text, done: Boolean(row.done) });
      return;
    }
    const text = String(item || '').trim();
    if (!text) return;
    items.push({ id: `c${index + 1}`, text, done: false });
  });
  return items;
}

export function emptyFieldValues(fields: JobCustomField[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) values[field.id] = field.type === 'yesno' ? '' : '';
  return values;
}

export function templateFieldsWereTyped(
  values: Record<string, string>,
  checklist: JobChecklistItem[]
): boolean {
  if (Object.values(values).some((value) => String(value || '').trim())) return true;
  return checklist.some((item) => item.done);
}

export function buildJobSnapshot(
  template: JobTemplateFields,
  values: Record<string, string>,
  checklist: JobChecklistItem[]
): Record<string, unknown> {
  const fields = normalizeCustomFields(template.custom_fields);
  return {
    template_id: template.id || null,
    name: template.name,
    job_type: template.job_type || '',
    custom_fields: fields,
    values,
    checklist: checklist.map((item) => ({
      id: item.id,
      text: item.text,
      done: Boolean(item.done),
    })),
  };
}

export function parseJobSnapshot(raw: string | null | undefined): {
  name: string;
  job_type: string;
  custom_fields: JobCustomField[];
  values: Record<string, string>;
  checklist: JobChecklistItem[];
} {
  try {
    const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;
    const custom_fields = normalizeCustomFields(parsed.custom_fields);
    const values =
      parsed.values && typeof parsed.values === 'object'
        ? Object.fromEntries(
            Object.entries(parsed.values as Record<string, unknown>).map(([key, value]) => [
              key,
              String(value ?? ''),
            ])
          )
        : emptyFieldValues(custom_fields);
    return {
      name: String(parsed.name || ''),
      job_type: String(parsed.job_type || ''),
      custom_fields,
      values,
      checklist: normalizeChecklist(parsed.checklist),
    };
  } catch {
    return { name: '', job_type: '', custom_fields: [], values: {}, checklist: [] };
  }
}

export function missingRequiredFields(
  fields: JobCustomField[],
  values: Record<string, string>
): string | null {
  for (const field of fields) {
    if (!field.required) continue;
    if (!String(values[field.id] || '').trim()) return `Fill in ${field.label}`;
  }
  return null;
}

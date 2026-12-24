import {
  JobChecklistItem,
  JobCustomField,
  emptyFieldValues,
  normalizeChecklist,
  normalizeCustomFields,
} from './jobTemplates';
import { addDaysISO } from './calc';

export const INSPECTION_REPEATS = [
  'once',
  'weekly',
  'fortnightly',
  'monthly',
  'quarterly',
  'yearly',
] as const;

export type InspectionRepeat = (typeof INSPECTION_REPEATS)[number];
export type InspectionResult = '' | 'Pass' | 'Fail' | 'N/A';

export const INSPECTION_RESULTS: InspectionResult[] = ['Pass', 'Fail', 'N/A'];

export const INSPECTION_REPEAT_LABELS: Record<InspectionRepeat, string> = {
  once: 'Once',
  weekly: 'Weekly',
  fortnightly: 'Fortnightly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

export interface InspectionChecklistItem {
  id: string;
  text: string;
  result: InspectionResult;
  note: string;
  photo_id: number | null;
  job_no: number | null;
}

export interface InspectionSnapshot {
  template_id: number | null;
  name: string;
  job_type: string;
  custom_fields: JobCustomField[];
  values: Record<string, string>;
  checklist: InspectionChecklistItem[];
}

export function isInspectionRepeat(value: unknown): value is InspectionRepeat {
  return INSPECTION_REPEATS.includes(value as InspectionRepeat);
}

export function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  const yy = first.getUTCFullYear();
  const mm = String(first.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function nextInspectionDate(iso: string, repeat: InspectionRepeat): string | null {
  if (!iso || repeat === 'once') return null;
  if (repeat === 'weekly') return addDaysISO(iso, 7);
  if (repeat === 'fortnightly') return addDaysISO(iso, 14);
  if (repeat === 'monthly') return addMonthsISO(iso, 1);
  if (repeat === 'quarterly') return addMonthsISO(iso, 3);
  return addMonthsISO(iso, 12);
}

function asResult(value: unknown): InspectionResult {
  return value === 'Pass' || value === 'Fail' || value === 'N/A' ? value : '';
}

export function blankInspectionChecklist(items: JobChecklistItem[]): InspectionChecklistItem[] {
  return items.map((item) => ({
    id: item.id,
    text: item.text,
    result: '',
    note: '',
    photo_id: null,
    job_no: null,
  }));
}

export function buildInspectionSnapshot(template: {
  id?: number | null;
  name: string;
  job_type?: string;
  custom_fields?: unknown;
  checklist?: unknown;
}): InspectionSnapshot {
  const custom_fields = normalizeCustomFields(template.custom_fields);
  return {
    template_id: template.id || null,
    name: template.name,
    job_type: template.job_type || '',
    custom_fields,
    values: emptyFieldValues(custom_fields),
    checklist: blankInspectionChecklist(normalizeChecklist(template.checklist)),
  };
}

export function parseInspectionSnapshot(raw: string | null | undefined): InspectionSnapshot {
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
    const checklistRaw = Array.isArray(parsed.checklist) ? parsed.checklist : [];
    const checklist: InspectionChecklistItem[] = [];
    checklistRaw.forEach((item, index) => {
      if (!item || typeof item !== 'object') {
        const text = String(item || '').trim();
        if (!text) return;
        checklist.push({
          id: `c${index + 1}`,
          text,
          result: '',
          note: '',
          photo_id: null,
          job_no: null,
        });
        return;
      }
      const row = item as Record<string, unknown>;
      const text = String(row.text || row.label || '').trim();
      if (!text) return;
      checklist.push({
        id: String(row.id || `c${index + 1}`),
        text,
        result: asResult(row.result),
        note: String(row.note || ''),
        photo_id: row.photo_id == null || row.photo_id === '' ? null : Number(row.photo_id),
        job_no: row.job_no == null || row.job_no === '' ? null : Number(row.job_no),
      });
    });
    return {
      template_id: parsed.template_id == null ? null : Number(parsed.template_id),
      name: String(parsed.name || ''),
      job_type: String(parsed.job_type || ''),
      custom_fields,
      values,
      checklist,
    };
  } catch {
    return {
      template_id: null,
      name: '',
      job_type: '',
      custom_fields: [],
      values: {},
      checklist: [],
    };
  }
}

export function missingInspectionResults(checklist: InspectionChecklistItem[]): string | null {
  for (const item of checklist) {
    if (!item.result) return `Mark ${item.text} as Pass, Fail or N/A`;
  }
  return null;
}

export function failedInspectionItems(
  checklist: InspectionChecklistItem[]
): InspectionChecklistItem[] {
  return checklist.filter((item) => item.result === 'Fail');
}

export function missingFailedItemProof(
  checklist: InspectionChecklistItem[],
  photosByItem: Record<string, number>
): string | null {
  for (const item of failedInspectionItems(checklist)) {
    if (!String(item.note || '').trim()) {
      return `Add a note for failed item ${item.text}`;
    }
    if (!(photosByItem[item.id] > 0)) {
      return `Add at least one photo for failed item ${item.text}`;
    }
  }
  return null;
}

export function hourFromDueTime(dueTime: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(dueTime || '').trim());
  if (!match) return null;
  const hour = Number(match[1]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return hour;
}

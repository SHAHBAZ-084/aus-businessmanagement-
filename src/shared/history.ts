import { JOB_STATUSES, TASK_STATUSES } from './constants';

export type HistoryType = 'all' | 'job' | 'inspection';

export interface HistoryFilters {
  propertyId?: number | null;
  contactId?: number | null;
  personId?: number | null;
  from?: string;
  to?: string;
  type?: HistoryType;
  status?: string;
  page?: number;
  limit?: number;
  exportAll?: boolean;
}

export interface HistoryRow {
  kind: 'job' | 'inspection';
  no: number;
  date: string;
  summary: string;
  property_id: number | null;
  property_address: string;
  person_id: number | null;
  person_name: string;
  status: number;
  status_label: string;
}

export function jobStatusLabel(status: number): string {
  return JOB_STATUSES[status] || 'Unknown';
}

export function inspectionStatusLabel(status: number): string {
  if (status === 4) return 'Cancelled';
  return TASK_STATUSES[status] || 'Unknown';
}

export function weekStartMonday(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

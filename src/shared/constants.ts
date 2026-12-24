export const APP_TITLE = 'Property Business Management';
export const APP_SUBTITLE = 'Property care and maintenance';

export const BUSINESS_COLOURS: Record<string, [string, string]> = {
  Blue: ['#4cc2ec', '#6b8fe0'],
  Green: ['#3dbb7d', '#1f8f9e'],
  Purple: ['#a87be0', '#6b6be0'],
  Orange: ['#f0a04b', '#e86a5a'],
};

export const BUSINESS_COLOUR_NAMES = ['Blue', 'Green', 'Purple', 'Orange'] as const;

export const JOB_STATUSES = [
  'Reported',
  'Quoted',
  'Approved',
  'Assigned',
  'Finished',
  'Closed',
  'On hold',
  'Cancelled',
] as const;

/** Statuses 0–3 are active. Finished, closed, on hold and cancelled are not. */
export function isActiveJobStatus(status: number): boolean {
  return status >= 0 && status <= 3;
}

export function isOpenJobStatus(status: number): boolean {
  return status !== 5 && status !== 7;
}

/** Simple-task labels. Stored codes stay 0 To Do, 1 In Progress, 3 Complete, 4 Cancelled. */
export const TASK_STATUSES = ['To Do', 'In Progress', 'Complete'] as const;

export function taskStatusCode(label: string): number {
  if (label === 'In Progress') return 1;
  if (label === 'Complete' || label === 'Completed') return 3;
  if (label === 'Cancelled') return 4;
  return 0;
}

export function taskStatusLabel(status: number): string {
  if (status === 4) return 'Cancelled';
  if (status === 1 || status === 2) return 'In Progress';
  if (status === 3) return 'Complete';
  if (status === 0) return 'To Do';
  return 'Unknown';
}

export function inspectionStatusLabel(status: number): string {
  if (status === 4) return 'Cancelled';
  return ['To Do', 'In Progress', 'Pending', 'Complete'][status] || 'Unknown';
}

export const PRIORITIES_JOB = ['Urgent', 'High', 'Medium', 'Low'] as const;
export const PRIORITIES_TASK = ['High', 'Medium', 'Low'] as const;

export type PillColour = 'g' | 'r' | 'o' | 'b' | 't' | 'p' | 'n';

export const PILL_COLOURS: Record<string, PillColour> = {
  Paid: 'g',
  Complete: 'g',
  Receipt: 'g',
  Closed: 'g',
  Finished: 'g',
  'Up to date': 'g',
  'Backed up': 'g',
  Success: 'g',
  Employee: 'g',
  On: 'g',

  Overdue: 'r',
  High: 'r',
  Urgent: 'r',
  Unpaid: 'r',
  Failed: 'r',
  Expiring: 'r',
  Payment: 'r',
  'Pay reduced': 'r',

  Due: 'o',
  Pending: 'o',
  Medium: 'o',
  Reported: 'o',
  'In Progress': 'o',
  Invoice: 'o',
  Bill: 'o',
  Contractor: 'o',

  Quoted: 'b',
  Low: 'b',
  'To Do': 'b',
  'Pay run': 'b',
  Client: 'b',
  Default: 'b',

  Approved: 't',
  Assigned: 'p',
  'On hold': 'o',
  Cancelled: 'n',

  Draft: 'n',
  Normal: 'n',
  Off: 'n',
};

export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const TOAST_DURATION_MS = 2400;

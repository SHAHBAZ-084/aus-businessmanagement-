export const DEFAULT_NEXT_EMPLOYEE_ID = '00001';

/** Compare employee IDs without case or spaces. */
export function employeeIdKey(value: string): string {
  return String(value || '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** Admin Next Employee ID: digits only, kept as text so leading zeros stay. */
export function readNextEmployeeIdSetting(raw: unknown): string {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (/^\d+$/.test(text)) return text;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && Number.isInteger(raw)) {
    return String(raw);
  }
  const text = String(raw ?? '').trim();
  if (/^\d+$/.test(text)) return text;
  return DEFAULT_NEXT_EMPLOYEE_ID;
}

export function formatEmployeeSeq(n: bigint, width: number): string {
  const digits = n.toString();
  return digits.length >= width ? digits : digits.padStart(width, '0');
}

/** Letters, numbers and spaces. Blank is allowed and means "use the next ID". */
export function employeeIdCharsOk(value: string): boolean {
  const text = String(value || '').trim();
  if (!text) return true;
  return /^[A-Za-z0-9 ]+$/.test(text);
}

export function isAutoEmployeeId(value: string): boolean {
  return /^\d+$/.test(String(value || '').trim());
}

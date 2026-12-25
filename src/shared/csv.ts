const FORMULA_PREFIX = /^[=+\-@]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

function isRealNumber(value: string | number): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  const normalized = String(value ?? '')
    .trim()
    .replace(/[$,]/g, '');
  return PLAIN_NUMBER.test(normalized);
}

/**
 * Employee IDs with leading zeros must stay text in Excel.
 * ="00001" opens as 00001 instead of 1.
 */
export function escapeCsvEmployeeId(value: string | number | null | undefined): string {
  const text = String(value ?? '');
  if (/^0\d*$/.test(text)) {
    return `"=""${text.replace(/"/g, '""')}"""`;
  }
  return escapeCsvCell(text);
}

/** Quote a CSV cell and neutralize spreadsheet formulas in text. */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `"${String(value)}"`;
  }
  let text = String(value ?? '');
  if (!isRealNumber(text) && FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

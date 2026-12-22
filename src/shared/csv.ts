const FORMULA_PREFIX = /^[=+\-@]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

function isRealNumber(value: string | number): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  const normalized = String(value ?? '')
    .trim()
    .replace(/[$,]/g, '');
  return PLAIN_NUMBER.test(normalized);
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

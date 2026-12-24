/** Typed money, quantity, hours, rates, percentages and balances must be 0 or more. */
export function isNegativeTypedValue(value: unknown): boolean {
  if (value === '' || value === null || value === undefined) return false;
  const text = String(value).trim().replace(/[$,\s]/g, '');
  if (!text || text === '-' || text === '.' || text === '-.') return text.startsWith('-');
  const n = Number(text);
  return Number.isFinite(n) && n < 0;
}

export function negativeInputError(label = 'This value'): string {
  return `${label} must be 0 or more`;
}

export function pastedTextIsNegative(text: string): boolean {
  return isNegativeTypedValue(text);
}

export function negativeCustomFieldError(
  fields: Array<{ id: string; label: string; type: string }>,
  values: Record<string, string> | undefined
): string | null {
  for (const field of fields) {
    if (field.type !== 'number') continue;
    if (isNegativeTypedValue(values?.[field.id])) {
      return `${field.label || 'This value'} must be 0 or more`;
    }
  }
  return null;
}

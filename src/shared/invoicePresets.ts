/** Keep typed invoice text; replace only empty lines or an unedited preset. */
export function nextInvoiceLineDescription(
  current: string,
  previousPresets: string[],
  nextPresets: string[]
): string {
  const text = String(current || '');
  const trimmed = text.trim();
  const nextDefault = String(nextPresets[0] || '');
  if (!trimmed) return nextDefault;
  const previous = previousPresets.map((item) => item.trim()).filter(Boolean);
  if (previous.includes(trimmed)) return nextDefault;
  return text;
}

export function normalizeAccountDescriptions(
  values: unknown
): { ok: true; descriptions: string[] } | { ok: false; error: string } {
  if (values == null) return { ok: true, descriptions: [] };
  if (!Array.isArray(values)) return { ok: false, error: 'Descriptions must be a list' };
  const descriptions: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const text = String(raw ?? '').trim();
    if (!text) return { ok: false, error: 'Description cannot be empty' };
    const key = text.toLowerCase();
    if (seen.has(key)) return { ok: false, error: 'That description is already on this account' };
    seen.add(key);
    descriptions.push(text);
  }
  return { ok: true, descriptions };
}

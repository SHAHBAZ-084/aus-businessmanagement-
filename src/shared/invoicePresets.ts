import { ChartAccountDescriptionPreset } from './types';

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

export function presetTexts(presets: ChartAccountDescriptionPreset[]): string[] {
  return presets.map((p) => p.description);
}

export function presetUnitPriceDisplayCents(
  exclusiveCents: number | null | undefined,
  taxInc: boolean,
  ratePct: number
): number | null {
  if (exclusiveCents == null) return null;
  if (!taxInc) return exclusiveCents;
  const rate = Number(ratePct) || 0;
  return exclusiveCents + Math.round((exclusiveCents * rate) / 100);
}

export function formatPresetUnitPriceField(
  exclusiveCents: number | null | undefined,
  taxInc: boolean,
  ratePct: number
): string {
  const display = presetUnitPriceDisplayCents(exclusiveCents, taxInc, ratePct);
  if (display == null) return '';
  return (display / 100).toFixed(2);
}

export function findDescriptionPreset(
  presets: ChartAccountDescriptionPreset[],
  description: string
): ChartAccountDescriptionPreset | undefined {
  const trimmed = description.trim();
  return presets.find((p) => p.description.trim() === trimmed);
}

export function lineUnitPriceMatchesPreset(
  unitPrice: string,
  description: string,
  presets: ChartAccountDescriptionPreset[],
  taxInc: boolean,
  ratePct: number
): boolean {
  const text = String(unitPrice || '').trim();
  if (!text) return true;
  const preset = findDescriptionPreset(presets, description);
  if (!preset || preset.unit_price_cents == null) return false;
  const expected = formatPresetUnitPriceField(preset.unit_price_cents, taxInc, ratePct);
  return text === expected;
}

/** True when empty or still the preset display in either tax inc / ex mode (for toggling Tax inc). */
export function lineUnitPriceMatchesPresetAnyMode(
  unitPrice: string,
  description: string,
  presets: ChartAccountDescriptionPreset[],
  ratePct: number
): boolean {
  const text = String(unitPrice || '').trim();
  if (!text) return true;
  return (
    lineUnitPriceMatchesPreset(unitPrice, description, presets, false, ratePct) ||
    lineUnitPriceMatchesPreset(unitPrice, description, presets, true, ratePct)
  );
}

/** Replace unit price only when empty or still the preset display for this description. */
export function nextInvoiceLineUnitPrice(
  currentUnitPrice: string,
  currentDescription: string,
  newDescription: string,
  previousPresets: ChartAccountDescriptionPreset[],
  nextPresets: ChartAccountDescriptionPreset[],
  taxInc: boolean,
  ratePct: number
): string {
  const empty = !String(currentUnitPrice || '').trim();
  const unedited =
    empty ||
    lineUnitPriceMatchesPreset(currentUnitPrice, currentDescription, previousPresets, taxInc, ratePct);
  if (!unedited) return currentUnitPrice;
  const preset = findDescriptionPreset(nextPresets, newDescription);
  if (!preset || preset.unit_price_cents == null) return currentUnitPrice;
  return formatPresetUnitPriceField(preset.unit_price_cents, taxInc, ratePct);
}

export function unitPriceForNewDefaultLine(
  presets: ChartAccountDescriptionPreset[],
  taxInc: boolean,
  ratePct: number
): string {
  const first = presets[0];
  if (!first || first.unit_price_cents == null) return '';
  return formatPresetUnitPriceField(first.unit_price_cents, taxInc, ratePct);
}

export function normalizeAccountDescriptions(
  values: unknown
): { ok: true; descriptions: string[] } | { ok: false; error: string } {
  const parsed = normalizeAccountDescriptionPresets(values);
  if (!parsed.ok) return parsed;
  return { ok: true, descriptions: parsed.presets.map((p) => p.description) };
}

export function normalizeAccountDescriptionPresets(
  values: unknown
): { ok: true; presets: ChartAccountDescriptionPreset[] } | { ok: false; error: string } {
  if (values == null) return { ok: true, presets: [] };
  if (!Array.isArray(values)) return { ok: false, error: 'Descriptions must be a list' };
  const presets: ChartAccountDescriptionPreset[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    let description = '';
    let unit_price_cents: number | null = null;
    if (typeof raw === 'string' || typeof raw === 'number') {
      description = String(raw ?? '').trim();
    } else if (raw && typeof raw === 'object') {
      const row = raw as Record<string, unknown>;
      description = String(row.description ?? row.text ?? '').trim();
      if (row.unit_price_cents !== undefined && row.unit_price_cents !== null && row.unit_price_cents !== '') {
        const cents = Number(row.unit_price_cents);
        if (!Number.isFinite(cents) || cents < 0) {
          return { ok: false, error: 'Unit price must be 0 or more' };
        }
        unit_price_cents = Math.round(cents);
      } else if (row.unit_price !== undefined && row.unit_price !== null && row.unit_price !== '') {
        const dollars = Number(row.unit_price);
        if (!Number.isFinite(dollars) || dollars < 0) {
          return { ok: false, error: 'Unit price must be 0 or more' };
        }
        unit_price_cents = Math.round(dollars * 100);
      }
    }
    if (!description) return { ok: false, error: 'Description cannot be empty' };
    const key = description.toLowerCase();
    if (seen.has(key)) return { ok: false, error: 'That description is already on this account' };
    seen.add(key);
    presets.push({ description, unit_price_cents });
  }
  return { ok: true, presets };
}
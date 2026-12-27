export const ACCESS_CONTACT_PRESETS = ['Client', 'Key held', 'Tenant'] as const;
export const REPORTED_BY_PRESETS = ['Client', 'Owner', 'Staff'] as const;
export const JOB_DROPDOWN_OTHER = 'Other';
export const JOB_DROPDOWN_MAX_LEN = 100;

export function normalizeJobDropdownStored(raw: string | undefined | null): string {
  return String(raw ?? '').trim().slice(0, JOB_DROPDOWN_MAX_LEN);
}

export function jobDropdownUi(
  stored: string,
  presets: readonly string[]
): { select: string; otherText: string } {
  const v = String(stored ?? '').trim();
  if (!v) return { select: '', otherText: '' };
  if ((presets as readonly string[]).includes(v)) return { select: v, otherText: '' };
  if (v === JOB_DROPDOWN_OTHER) return { select: JOB_DROPDOWN_OTHER, otherText: '' };
  return { select: JOB_DROPDOWN_OTHER, otherText: v };
}

export function jobDropdownSave(
  select: string,
  otherText: string,
  presets: readonly string[]
): string {
  const pick = String(select ?? '').trim();
  if (!pick) return '';
  if (pick !== JOB_DROPDOWN_OTHER) {
    return (presets as readonly string[]).includes(pick)
      ? normalizeJobDropdownStored(pick)
      : normalizeJobDropdownStored(pick);
  }
  const custom = String(otherText ?? '').trim();
  return normalizeJobDropdownStored(custom || JOB_DROPDOWN_OTHER);
}

export function displayJobField(value: string | null | undefined): string {
  const v = String(value ?? '').trim();
  return v || '–';
}
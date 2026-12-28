/** Strip spaces and an optional leading # from typed delete confirmation. */
export function normalizeJobDeleteConfirmation(typed: string): string {
  return String(typed ?? '')
    .trim()
    .replace(/^#+/, '')
    .trim();
}

export function jobDeleteConfirmationMatches(typed: string, jobNo: number): boolean {
  const normalized = normalizeJobDeleteConfirmation(typed);
  if (!normalized) return false;
  if (normalized === String(jobNo)) return true;
  const parsed = Number(normalized);
  return Number.isInteger(parsed) && parsed === jobNo;
}
/**
 * Category invoice numbers from chart-of-accounts code + per-category sequence.
 *
 * Examples (code 100):
 *   seq 1  → 00001001
 *   seq 10 → 00010010
 *   seq 100 → 00100100
 *
 * Leading reserved zeros shrink as the sequence gains digits.
 */
export function formatCategoryInvoiceNumber(
  accountCode: number | string,
  sequence: number
): string {
  const code = String(accountCode).replace(/\D/g, '') || '0';
  const seq = Math.max(1, Math.floor(Number(sequence) || 1));
  const seqStr = String(seq);
  const leadingZeros = Math.max(0, 4 - (seqStr.length - 1));
  return `${'0'.repeat(leadingZeros)}${code}${seqStr}`;
}

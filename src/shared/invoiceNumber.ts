/**
 * Invoice numbering mode.
 * - `category` (default): per chart-of-accounts counter (migration 005) — see docs/DEVIATIONS.md
 * - `business`: spec behaviour — businesses.next_invoice_no only
 *
 * One-line switch: process.env.PBM_INVOICE_NUMBERING = 'business'
 */
export function invoiceNumberingMode(): 'category' | 'business' {
  return process.env.PBM_INVOICE_NUMBERING === 'business' ? 'business' : 'category';
}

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

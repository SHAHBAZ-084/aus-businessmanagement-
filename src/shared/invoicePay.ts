export function invoicePaidCents(inv: {
  amount_paid_cents?: number | null;
}): number {
  return Math.max(0, Number(inv.amount_paid_cents) || 0);
}

export function invoiceBalanceCents(inv: {
  total_cents?: number | null;
  amount_paid_cents?: number | null;
}): number {
  return Math.max(0, (Number(inv.total_cents) || 0) - invoicePaidCents(inv));
}

export function invoiceIsFullyPaid(inv: {
  total_cents?: number | null;
  amount_paid_cents?: number | null;
  is_draft?: number | boolean | null;
}): boolean {
  if (inv.is_draft) return false;
  return invoiceBalanceCents(inv) <= 0 && (Number(inv.total_cents) || 0) > 0;
}

export function invoiceIsPartiallyPaid(inv: {
  total_cents?: number | null;
  amount_paid_cents?: number | null;
}): boolean {
  return invoicePaidCents(inv) > 0 && invoiceBalanceCents(inv) > 0;
}

/** GST share for one receipt so every part adds up exactly to the invoice GST. */
export function allocateReceiptGstCents(
  invoiceTotalCents: number,
  invoiceGstCents: number,
  priorPaidCents: number,
  receiptCents: number
): number {
  const total = Math.max(0, invoiceTotalCents);
  const gst = Math.max(0, invoiceGstCents);
  if (total <= 0 || receiptCents <= 0) return 0;
  const before = Math.max(0, priorPaidCents);
  const after = Math.min(total, before + receiptCents);
  const gstBefore = Math.round((gst * before) / total);
  const gstAfter = after >= total ? gst : Math.round((gst * after) / total);
  return Math.max(0, gstAfter - gstBefore);
}

export function parseAmountToCents(raw: string): { ok: boolean; cents?: number; error?: string } {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: 'Enter a partial amount' };
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return { ok: false, error: 'Amount can have at most 2 decimal places' };
  }
  const cents = Math.round(Number(text) * 100);
  if (!Number.isFinite(cents) || cents <= 0) {
    return { ok: false, error: 'Amount must be greater than zero' };
  }
  return { ok: true, cents };
}

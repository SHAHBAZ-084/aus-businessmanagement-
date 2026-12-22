import Database from 'better-sqlite3';
import { allocateReceiptGstCents } from '../../shared/invoicePay';

export type InvoiceCashSlice = {
  date: string;
  invoice_id: number;
  amount_cents: number;
  gst_cents: number;
  net_cents: number;
};

type InvoiceMoney = {
  id: number;
  paid_date: string | null;
  total_cents: number;
  gst_cents: number;
  amount_paid_cents: number;
};

type ReceiptRow = {
  invoice_id: number;
  date: string;
  amount_cents: number;
  audit_no: number;
};

function inRange(date: string, from?: string, to?: string): boolean {
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

/** Cash actually received: one slice per receipt, plus legacy paid invoices that have no receipt. */
export function listInvoiceCashSlices(
  businessId: number,
  db: Database.Database,
  from?: string,
  to?: string
): InvoiceCashSlice[] {
  const receipts = db
    .prepare(
      `SELECT invoice_id, date, amount_cents, audit_no
       FROM transactions
       WHERE business_id = ? AND type = 'Receipt' AND invoice_id IS NOT NULL AND voided_at IS NULL
       ORDER BY invoice_id ASC, date ASC, audit_no ASC`
    )
    .all(businessId) as ReceiptRow[];

  const byInvoice = new Map<number, ReceiptRow[]>();
  for (const rec of receipts) {
    const list = byInvoice.get(rec.invoice_id) || [];
    list.push(rec);
    byInvoice.set(rec.invoice_id, list);
  }

  const invoicesById = new Map<number, InvoiceMoney>();
  if (byInvoice.size) {
    const rows = db
      .prepare(
        `SELECT i.id, i.paid_date, i.total_cents, i.gst_cents, i.amount_paid_cents
         FROM invoices i
         WHERE i.business_id = ? AND i.is_draft = 0
           AND EXISTS (
             SELECT 1 FROM transactions t
             WHERE t.invoice_id = i.id AND t.type = 'Receipt' AND t.voided_at IS NULL
           )`
      )
      .all(businessId) as InvoiceMoney[];
    for (const inv of rows) invoicesById.set(inv.id, inv);
  }

  const slices: InvoiceCashSlice[] = [];
  for (const [invoiceId, recs] of byInvoice) {
    const inv = invoicesById.get(invoiceId);
    if (!inv) continue;
    let prior = 0;
    for (const rec of recs) {
      const amount = Math.max(0, Number(rec.amount_cents) || 0);
      const gst = allocateReceiptGstCents(inv.total_cents, inv.gst_cents, prior, amount);
      prior += amount;
      if (!inRange(rec.date, from, to)) continue;
      slices.push({
        date: rec.date,
        invoice_id: inv.id,
        amount_cents: amount,
        gst_cents: gst,
        net_cents: amount - gst,
      });
    }
  }

  let legacySql = `SELECT i.id, i.paid_date, i.total_cents, i.gst_cents, i.amount_paid_cents
     FROM invoices i
     WHERE i.business_id = ? AND i.is_draft = 0 AND i.paid_date IS NOT NULL
       AND i.amount_paid_cents >= i.total_cents AND i.total_cents > 0
       AND NOT EXISTS (
         SELECT 1 FROM transactions t
         WHERE t.invoice_id = i.id AND t.type = 'Receipt' AND t.voided_at IS NULL
       )`;
  const legacyParams: unknown[] = [businessId];
  if (from) {
    legacySql += ' AND i.paid_date >= ?';
    legacyParams.push(from);
  }
  if (to) {
    legacySql += ' AND i.paid_date <= ?';
    legacyParams.push(to);
  }
  const legacy = db.prepare(legacySql).all(...legacyParams) as InvoiceMoney[];
  for (const inv of legacy) {
    if (!inv.paid_date) continue;
    slices.push({
      date: inv.paid_date,
      invoice_id: inv.id,
      amount_cents: inv.total_cents,
      gst_cents: inv.gst_cents,
      net_cents: inv.total_cents - inv.gst_cents,
    });
  }

  return slices;
}

export function sumCashSlices(slices: InvoiceCashSlice[]): {
  amount_cents: number;
  gst_cents: number;
  net_cents: number;
} {
  return slices.reduce(
    (acc, s) => ({
      amount_cents: acc.amount_cents + s.amount_cents,
      gst_cents: acc.gst_cents + s.gst_cents,
      net_cents: acc.net_cents + s.net_cents,
    }),
    { amount_cents: 0, gst_cents: 0, net_cents: 0 }
  );
}

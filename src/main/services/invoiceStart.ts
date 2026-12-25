import Database from 'better-sqlite3';
import { formatCategoryInvoiceNumber } from '../../shared/invoiceNumber';
import { addAudit } from './audit';

export const INVOICE_START_NUMBER_KEY = 'invoice_start_number';

export function parseInvoiceStartNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('Invoice start number must be a whole number from 1.');
  }
  return n;
}

export function getInvoiceStartNumber(db: Database.Database): number {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(INVOICE_START_NUMBER_KEY) as
    | { value: string }
    | undefined;
  if (!row) return 1;
  try {
    return parseInvoiceStartNumber(JSON.parse(row.value));
  } catch {
    try {
      return parseInvoiceStartNumber(row.value);
    } catch {
      return 1;
    }
  }
}

function categoryCodes(db: Database.Database): number[] {
  const rows = db
    .prepare(
      `SELECT number AS code FROM chart_accounts
       UNION
       SELECT account_number AS code FROM invoice_category_counters
       ORDER BY code ASC`
    )
    .all() as Array<{ code: number }>;
  return rows.map((r) => Number(r.code)).filter((n) => Number.isFinite(n));
}

export function invoiceNumberUsingSequence(
  sequence: number,
  db: Database.Database
): string | null {
  for (const code of categoryCodes(db)) {
    const number = formatCategoryInvoiceNumber(code, sequence);
    const hit = db.prepare('SELECT number FROM invoices WHERE number = ? LIMIT 1').get(number) as
      | { number: string }
      | undefined;
    if (hit) return hit.number;
  }
  return null;
}

export function assertInvoiceStartAvailable(sequence: number, db: Database.Database): void {
  const existing = invoiceNumberUsingSequence(sequence, db);
  if (existing) {
    throw new Error('Invoice number already exists');
  }
}

export function countersBehindStart(sequence: number, db: Database.Database): boolean {
  const row = db
    .prepare('SELECT 1 AS n FROM invoice_category_counters WHERE next_seq < ? LIMIT 1')
    .get(sequence) as { n: number } | undefined;
  return Boolean(row);
}

export function applyInvoiceStartNumber(
  sequence: number,
  db: Database.Database,
  onlyBehind = false
): void {
  if (onlyBehind) {
    db.prepare(
      'UPDATE invoice_category_counters SET next_seq = ? WHERE next_seq < ?'
    ).run(sequence, sequence);
  } else {
    db.prepare('UPDATE invoice_category_counters SET next_seq = ?').run(sequence);
  }
  addAudit(`Admin set invoice start number to ${sequence}`, null, db);
}

/** Category counters follow next_seq. A saved start number is the floor until that counter moves past it. */
export function categorySequenceFloor(
  counterSeq: number | undefined,
  db: Database.Database
): number {
  const start = getInvoiceStartNumber(db);
  const current = Number(counterSeq);
  if (!Number.isFinite(current) || current < 1) return start;
  return Math.max(current, start);
}

export function nextFreeCategorySequence(
  businessId: number,
  accountNumber: number,
  fromSeq: number,
  db: Database.Database
): number {
  let seq = Math.max(1, Math.floor(Number(fromSeq) || 1));
  const exists = db.prepare(
    'SELECT 1 AS n FROM invoices WHERE business_id = ? AND number = ? LIMIT 1'
  );
  for (;;) {
    const number = formatCategoryInvoiceNumber(accountNumber, seq);
    if (!exists.get(businessId, number)) return seq;
    seq += 1;
  }
}

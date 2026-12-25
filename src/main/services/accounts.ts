import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getFilesDir, getSubFilesDir } from '../db';
import { checkContactFileOpen } from './contactFiles';
import { Bill, DocumentLineInput, Invoice, PriceMode, Transaction } from '../../shared/types';
import {
  calcDocumentLine,
  getTodayISO,
  isDueDateAfter,
  isDueDateOnOrAfter,
  sumDocumentLines,
} from '../../shared/calc';
import { formatCategoryInvoiceNumber, invoiceNumberingMode } from '../../shared/invoiceNumber';
import { invoiceContactMode, invoiceShowFlag } from '../../shared/invoiceTo';
import { isNegativeTypedValue } from '../../shared/nonNegative';

function negativeLineError(
  lines: Array<{ quantity: number; unit_price_cents: number }> | undefined
): string | null {
  for (const line of lines || []) {
    if (isNegativeTypedValue(line.quantity) || isNegativeTypedValue(line.unit_price_cents)) {
      return 'Quantity and price must be 0 or more';
    }
  }
  return null;
}
import {
  decodeCursor,
  encodeCursor,
  offsetPageResult,
  PageQuery,
  resolveTablePage,
  PageResult,
  TABLE_PAGE_SIZE,
} from '../../shared/paging';
import { addAudit } from './audit';
import {
  buildBillSnapshot,
  buildInvoiceSnapshot,
  writeDocSnapshot,
} from './docSnapshots';
import { getAllSettings, nextCounter } from './settings';
import { getEffectiveTaxRate } from './tax';
import {
  categorySequenceFloor,
  getInvoiceStartNumber,
  nextFreeCategorySequence,
} from './invoiceStart';

/** Peek next category invoice number without consuming the sequence. */
export function previewCategoryInvoiceNumber(
  businessId: number,
  chartAccountId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; number?: string; account_number?: number; account_name?: string } {
  const acc = db
    .prepare(
      `SELECT id, number, name FROM chart_accounts WHERE id = ? AND business_id = ?`
    )
    .get(chartAccountId, businessId) as
    | { id: number; number: number; name: string }
    | undefined;
  if (!acc) return { ok: false, error: 'Choose a chart of accounts category' };
  const row = db
    .prepare(
      `SELECT next_seq FROM invoice_category_counters
       WHERE business_id = ? AND account_number = ?`
    )
    .get(businessId, acc.number) as { next_seq: number } | undefined;
  const fromSeq = categorySequenceFloor(row?.next_seq, db);
  const seq = nextFreeCategorySequence(businessId, acc.number, fromSeq, db);
  return {
    ok: true,
    number: formatCategoryInvoiceNumber(acc.number, seq),
    account_number: acc.number,
    account_name: acc.name,
  };
}

function allocateCategoryInvoiceNumber(
  businessId: number,
  chartAccountId: number,
  db: Database.Database
): { ok: true; number: string; account: { id: number; number: number; name: string } } | { ok: false; error: string } {
  const acc = db
    .prepare(
      `SELECT id, number, name FROM chart_accounts WHERE id = ? AND business_id = ?`
    )
    .get(chartAccountId, businessId) as
    | { id: number; number: number; name: string }
    | undefined;
  if (!acc) return { ok: false, error: 'Choose a chart of accounts category' };

  db.prepare(
    `INSERT INTO invoice_category_counters (business_id, account_number, next_seq)
     VALUES (?, ?, ?)
     ON CONFLICT(business_id, account_number) DO NOTHING`
  ).run(businessId, acc.number, getInvoiceStartNumber(db));

  const row = db
    .prepare(
      `SELECT next_seq FROM invoice_category_counters
       WHERE business_id = ? AND account_number = ?`
    )
    .get(businessId, acc.number) as { next_seq: number };
  const seq = nextFreeCategorySequence(
    businessId,
    acc.number,
    categorySequenceFloor(row.next_seq, db),
    db
  );
  db.prepare(
    `UPDATE invoice_category_counters SET next_seq = ? WHERE business_id = ? AND account_number = ?`
  ).run(seq + 1, businessId, acc.number);

  return {
    ok: true,
    number: formatCategoryInvoiceNumber(acc.number, seq),
    account: acc,
  };
}

export type InvoiceListStatus = 'Due' | 'Overdue' | 'Partially paid' | 'Paid' | 'Draft' | 'All';

export interface InvoiceStats {
  overdue: number;
  due: number;
  paid: number;
  draft: number;
  total_due_cents: number;
}

export function getInvoiceStats(
  businessId: number,
  db: Database.Database = getDb()
): InvoiceStats {
  const today = getTodayISO();
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN is_draft = 0 AND amount_paid_cents < total_cents AND due_date <> '' AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
         COALESCE(SUM(CASE WHEN is_draft = 0 AND amount_paid_cents < total_cents AND due_date >= ? THEN 1 ELSE 0 END), 0) AS due,
         COALESCE(SUM(CASE WHEN is_draft = 0 AND amount_paid_cents >= total_cents AND total_cents > 0 THEN 1 ELSE 0 END), 0) AS paid,
         COALESCE(SUM(CASE WHEN is_draft = 1 THEN 1 ELSE 0 END), 0) AS draft,
         COALESCE(SUM(CASE WHEN is_draft = 0 AND amount_paid_cents < total_cents THEN total_cents - amount_paid_cents ELSE 0 END), 0) AS total_due_cents
       FROM invoices
       WHERE business_id = ?`
    )
    .get(today, today, businessId) as InvoiceStats;
  return {
    overdue: Number(row.overdue) || 0,
    due: Number(row.due) || 0,
    paid: Number(row.paid) || 0,
    draft: Number(row.draft) || 0,
    total_due_cents: Number(row.total_due_cents) || 0,
  };
}

export interface BillStats {
  overdue: number;
  due: number;
  paid: number;
  total_due_cents: number;
}

export function getBillStats(businessId: number, db: Database.Database = getDb()): BillStats {
  const today = getTodayISO();
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN paid_date IS NULL AND due_date <> '' AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
         COALESCE(SUM(CASE WHEN paid_date IS NULL AND due_date >= ? THEN 1 ELSE 0 END), 0) AS due,
         COALESCE(SUM(CASE WHEN paid_date IS NOT NULL THEN 1 ELSE 0 END), 0) AS paid,
         COALESCE(SUM(CASE WHEN paid_date IS NULL THEN total_cents ELSE 0 END), 0) AS total_due_cents
       FROM bills
       WHERE business_id = ? AND voided_at IS NULL`
    )
    .get(today, today, businessId) as BillStats;
  return {
    overdue: Number(row.overdue) || 0,
    due: Number(row.due) || 0,
    paid: Number(row.paid) || 0,
    total_due_cents: Number(row.total_due_cents) || 0,
  };
}

export function listInvoicesPage(
  businessId: number,
  query: PageQuery & {
    status?: InvoiceListStatus;
    includeLines?: boolean;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
  } = {},
  db: Database.Database = getDb()
): PageResult<Invoice> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const today = getTodayISO();
  const whereParams: unknown[] = [businessId];
  let where = `WHERE i.business_id = ?`;
  const status = query.status || 'All';
  if (status === 'Draft') {
    where += ' AND i.is_draft = 1';
  } else if (status === 'Paid') {
    where += ' AND i.is_draft = 0 AND i.amount_paid_cents >= i.total_cents AND i.total_cents > 0';
  } else if (status === 'Partially paid') {
    where += ' AND i.is_draft = 0 AND i.amount_paid_cents > 0 AND i.amount_paid_cents < i.total_cents';
  } else if (status === 'Overdue') {
    where +=
      " AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0 AND i.due_date <> '' AND i.due_date < ?";
    whereParams.push(today);
  } else if (status === 'Due') {
    // Due tab shows Due + Overdue unpaid issued invoices, including part-paid
    where += ' AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0';
  }
  if (query.dateFrom) {
    where += ' AND i.issue_date >= ?';
    whereParams.push(String(query.dateFrom));
  }
  if (query.dateTo) {
    where += ' AND i.issue_date <= ?';
    whereParams.push(String(query.dateTo));
  }
  const invoiceQ = String(query.q || '').trim();
  if (invoiceQ) {
    const like = `%${invoiceQ.toLowerCase()}%`;
    where += ` AND (
      lower(i.number) LIKE ? OR lower(COALESCE(i.reference, '')) LIKE ?
      OR lower(COALESCE(c.name, '')) LIKE ? OR lower(COALESCE(p.address, '')) LIKE ?
    )`;
    whereParams.push(like, like, like, like);
  }
  if (cursor && cursor[0] != null && cursor[1] != null) {
    where += ` AND (i.issue_date < ? OR (i.issue_date = ? AND i.id < ?))`;
    whereParams.push(String(cursor[0]), String(cursor[0]), Number(cursor[1]));
  }

  const fromSql = `FROM invoices i
             LEFT JOIN contacts c ON c.id = i.client_id
             LEFT JOIN properties p ON p.id = i.property_id
             ${where}`;
  const selectSql = `SELECT i.id, i.business_id, i.number, i.client_id, i.property_id, i.reference,
                    i.issue_date, i.due_date, i.is_draft, i.paid_date, i.amount_paid_cents, i.job_no, i.price_mode,
                    i.net_cents, i.gst_cents, i.total_cents, i.invoice_ref_code, i.chart_account_id,
                    c.name AS client_name,
                    p.address AS property_address,
                    p.building_name AS property_building
             ${fromSql}
             ORDER BY i.issue_date DESC, i.id DESC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Invoice[];
    if (query.includeLines) attachInvoiceLines(rows, db);
    return offsetPageResult(rows, total, paging.page, limit);
  }

  const rows = db.prepare(`${selectSql} LIMIT ?`).all(...whereParams, limit + 1) as Invoice[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  if (query.includeLines) attachInvoiceLines(page, db);
  return {
    rows: page,
    nextCursor:
      hasMore && page.length
        ? encodeCursor([page[page.length - 1].issue_date, page[page.length - 1].id])
        : null,
  };
}

function attachInvoiceLines(invoices: Invoice[], db: Database.Database): void {
  if (!invoices.length) return;
  const ids = invoices.map((i) => i.id);
  const placeholders = ids.map(() => '?').join(',');
  const lines = db
    .prepare(
      `SELECT il.invoice_id, il.description, il.quantity, il.unit_price_cents, il.tax_code_id,
              il.rate_used, il.net_cents, il.gst_cents, il.total_cents, il.line_mode, tc.name AS tax_code_name
       FROM invoice_lines il
       LEFT JOIN tax_codes tc ON tc.id = il.tax_code_id
       WHERE il.invoice_id IN (${placeholders})
       ORDER BY il.id ASC`
    )
    .all(...ids) as Array<DocumentLineInput & { invoice_id: number }>;
  const byInv = new Map<number, DocumentLineInput[]>();
  for (const l of lines) {
    const list = byInv.get(l.invoice_id) || [];
    list.push(l);
    byInv.set(l.invoice_id, list);
  }
  for (const inv of invoices) {
    inv.lines = byInv.get(inv.id) || [];
  }
}

export function getInvoiceByNumber(
  number: string,
  businessId?: number,
  db: Database.Database = getDb()
): Invoice | null {
  const row = businessId
    ? (db
        .prepare(
          `SELECT i.*, c.name AS client_name, c.first_name AS client_first_name, c.last_name AS client_last_name,
                  c.company AS client_company, c.billing_address, c.mobile AS client_mobile,
                  p.address AS property_address, p.building_name AS property_building
           FROM invoices i
           LEFT JOIN contacts c ON c.id = i.client_id
           LEFT JOIN properties p ON p.id = i.property_id
           WHERE i.number = ? AND i.business_id = ?`
        )
        .get(number, businessId) as Invoice | undefined)
    : (db
        .prepare(
          `SELECT i.*, c.name AS client_name, c.first_name AS client_first_name, c.last_name AS client_last_name,
                  c.company AS client_company, c.billing_address, c.mobile AS client_mobile,
                  p.address AS property_address, p.building_name AS property_building
           FROM invoices i
           LEFT JOIN contacts c ON c.id = i.client_id
           LEFT JOIN properties p ON p.id = i.property_id
           WHERE i.number = ?`
        )
        .get(number) as Invoice | undefined);
  if (!row) return null;
  row.lines = db
    .prepare(
      `SELECT il.*, tc.name AS tax_code_name
       FROM invoice_lines il
       LEFT JOIN tax_codes tc ON tc.id = il.tax_code_id
       WHERE il.invoice_id = ? ORDER BY il.id ASC`
    )
    .all(row.id) as DocumentLineInput[];
  return row;
}

export function createInvoice(
  input: {
    business_id: number;
    client_id: number;
    property_id?: number | null;
    reference?: string;
    issue_date?: string;
    due_date?: string;
    /** Job, repeating, and on-charge drafts may be saved before a due date is chosen. */
    allow_unset_due_date?: boolean;
    price_mode?: PriceMode;
    is_draft?: boolean;
    job_no?: number | null;
    /** Chart of accounts category — drives category invoice numbers (e.g. 00001001). */
    chart_account_id?: number | null;
    contact_mode?: 'Owner' | 'Company';
    show_client_address?: number | boolean;
    show_mobile?: number | boolean;
    show_building_name?: number | boolean;
    show_property_address?: number | boolean;
    lines: Array<{
      description: string;
      quantity: number;
      unit_price_cents: number;
      tax_code_id?: number | null;
      line_mode?: 'qty' | 'hrs';
    }>;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; invoice?: Invoice } {
  if (!input.client_id) return { ok: false, error: 'Choose a client' };
  const createNeg = negativeLineError(input.lines);
  if (createNeg) return { ok: false, error: createNeg };
  const validLines = (input.lines || []).filter(
    (l) => l.description.trim() && Number(l.unit_price_cents) > 0 && Number(l.quantity) > 0
  );
  if (validLines.length === 0) {
    return { ok: false, error: 'Type the details and an amount' };
  }

  const settings = getAllSettings(db);
  const priceMode: PriceMode = input.price_mode || settings.default_price_mode || 'inclusive';
  const issueDate = input.issue_date || getTodayISO();
  const client = db
    .prepare('SELECT name FROM contacts WHERE id = ?')
    .get(input.client_id) as { name: string } | undefined;
  const dueResolved = resolveInvoiceDueDate(
    issueDate,
    input.due_date,
    Boolean(input.allow_unset_due_date) && input.is_draft !== false
  );
  if (!dueResolved.ok) return { ok: false, error: dueResolved.error };
  const dueDate = dueResolved.dueDate;

  const defaultGst = db
    .prepare("SELECT id FROM tax_codes WHERE name = 'GST' LIMIT 1")
    .get() as { id: number } | undefined;

  const computedLines: DocumentLineInput[] = validLines.map((l) => {
    const tcId = l.tax_code_id ?? defaultGst?.id ?? null;
    const rate = getEffectiveTaxRate(tcId, db);
    const calc = calcDocumentLine(Number(l.quantity), Math.round(l.unit_price_cents), rate, priceMode);
    return {
      description: l.description.trim(),
      quantity: Number(l.quantity),
      unit_price_cents: Math.round(l.unit_price_cents),
      tax_code_id: tcId,
      rate_used: rate,
      net_cents: calc.net_cents,
      gst_cents: calc.gst_cents,
      total_cents: calc.total_cents,
      line_mode: l.line_mode === 'hrs' ? 'hrs' : 'qty',
    };
  });

  const totals = sumDocumentLines(computedLines);

  const tx = db.transaction(() => {
    let invNum: string;
    let chartAccountId: number | null = null;
    let reference = input.reference?.trim() || '';
    let invoiceRefCode: string | null = null;

    if (invoiceNumberingMode() === 'category' && input.chart_account_id) {
      const allocated = allocateCategoryInvoiceNumber(
        input.business_id,
        Number(input.chart_account_id),
        db
      );
      if (!allocated.ok) throw new Error(allocated.error);
      invNum = allocated.number;
      chartAccountId = allocated.account.id;
    } else {
      // Spec / PBM_INVOICE_NUMBERING=business: per-business next_invoice_no
      const biz = db
        .prepare('SELECT next_invoice_no FROM businesses WHERE id = ?')
        .get(input.business_id) as { next_invoice_no: number };
      invNum = String(biz.next_invoice_no).padStart(7, '0');
      db.prepare('UPDATE businesses SET next_invoice_no = next_invoice_no + 1 WHERE id = ?').run(
        input.business_id
      );
      if (input.chart_account_id) chartAccountId = Number(input.chart_account_id);
    }

    if (chartAccountId) {
      const accM = db
        .prepare('SELECT mnemonic FROM chart_accounts WHERE id = ? AND business_id = ?')
        .get(chartAccountId, input.business_id) as { mnemonic: string | null } | undefined;
      const m = (accM?.mnemonic || '').trim();
      invoiceRefCode = m || null;
    }

    const res = db
      .prepare(
        `INSERT INTO invoices
         (business_id, number, client_id, property_id, reference, issue_date, due_date, is_draft, paid_date, job_no, price_mode, net_cents, gst_cents, total_cents, chart_account_id, invoice_ref_code, contact_mode, show_client_address, show_mobile, show_building_name, show_property_address)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.business_id,
        invNum,
        input.client_id,
        input.property_id || null,
        reference,
        issueDate,
        dueDate,
        input.is_draft === false ? 0 : 1,
        input.job_no || null,
        priceMode,
        totals.net_cents,
        totals.gst_cents,
        totals.total_cents,
        chartAccountId,
        invoiceRefCode,
        invoiceContactMode(input.contact_mode),
        invoiceShowFlag(input.show_client_address),
        invoiceShowFlag(input.show_mobile),
        invoiceShowFlag(input.show_building_name),
        invoiceShowFlag(input.show_property_address)
      );
    const invId = Number(res.lastInsertRowid);
    const insLine = db.prepare(
      `INSERT INTO invoice_lines
       (invoice_id, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents, line_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const cl of computedLines) {
      insLine.run(
        invId,
        cl.description,
        cl.quantity,
        cl.unit_price_cents,
        cl.tax_code_id,
        cl.rate_used,
        cl.net_cents,
        cl.gst_cents,
        cl.total_cents,
        cl.line_mode || 'qty'
      );
    }

    addAudit(`Admin added invoice for ${client?.name || 'client'}`, input.business_id, db);
    return invNum;
  });

  try {
    const invNum = tx();
    return { ok: true, invoice: getInvoiceByNumber(invNum, input.business_id, db)! };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save invoice',
    };
  }
}

export function updateDraftInvoice(
  invoiceNumber: string,
  businessId: number,
  input: {
    client_id: number;
    property_id?: number | null;
    reference?: string;
    issue_date?: string;
    due_date?: string;
    price_mode?: PriceMode;
    chart_account_id?: number | null;
    contact_mode?: 'Owner' | 'Company';
    show_client_address?: number | boolean;
    show_mobile?: number | boolean;
    show_building_name?: number | boolean;
    show_property_address?: number | boolean;
    lines: Array<{
      description: string;
      quantity: number;
      unit_price_cents: number;
      tax_code_id?: number | null;
      line_mode?: 'qty' | 'hrs';
    }>;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; invoice?: Invoice } {
  const existing = getInvoiceByNumber(invoiceNumber, businessId, db);
  if (!existing) return { ok: false, error: 'Invoice not found' };
  if ((existing.amount_paid_cents || 0) > 0) {
    return { ok: false, error: 'A part-paid or paid invoice cannot be edited' };
  }
  if (!existing.is_draft) return { ok: false, error: 'Only draft invoices can be edited' };
  if (!input.client_id) return { ok: false, error: 'Choose a client' };
  const updateNeg = negativeLineError(input.lines);
  if (updateNeg) return { ok: false, error: updateNeg };
  const validLines = (input.lines || []).filter(
    (l) => l.description.trim() && Number(l.unit_price_cents) > 0 && Number(l.quantity) > 0
  );
  if (validLines.length === 0) {
    return { ok: false, error: 'Type the details and an amount' };
  }

  const settings = getAllSettings(db);
  const priceMode: PriceMode = input.price_mode || settings.default_price_mode || 'inclusive';
  const issueDate = input.issue_date || existing.issue_date || getTodayISO();
  const dueResolved = resolveInvoiceDueDate(issueDate, input.due_date, false);
  if (!dueResolved.ok) return { ok: false, error: dueResolved.error };
  const dueDate = dueResolved.dueDate;
  const defaultGst = db
    .prepare("SELECT id FROM tax_codes WHERE name = 'GST' LIMIT 1")
    .get() as { id: number } | undefined;

  const computedLines: DocumentLineInput[] = validLines.map((l) => {
    const tcId = l.tax_code_id ?? defaultGst?.id ?? null;
    const rate = getEffectiveTaxRate(tcId, db);
    const calc = calcDocumentLine(Number(l.quantity), Math.round(l.unit_price_cents), rate, priceMode);
    return {
      description: l.description.trim(),
      quantity: Number(l.quantity),
      unit_price_cents: Math.round(l.unit_price_cents),
      tax_code_id: tcId,
      rate_used: rate,
      net_cents: calc.net_cents,
      gst_cents: calc.gst_cents,
      total_cents: calc.total_cents,
      line_mode: l.line_mode === 'hrs' ? 'hrs' : 'qty',
    };
  });
  const totals = sumDocumentLines(computedLines);
  if (totals.total_cents < (existing.amount_paid_cents || 0)) {
    return { ok: false, error: 'Invoice total cannot be below the amount already received' };
  }
  const chartAccountId = input.chart_account_id ? Number(input.chart_account_id) : null;
  let invoiceRefCode: string | null = null;
  if (chartAccountId) {
    const accM = db
      .prepare('SELECT mnemonic FROM chart_accounts WHERE id = ? AND business_id = ?')
      .get(chartAccountId, businessId) as { mnemonic: string | null } | undefined;
    const m = (accM?.mnemonic || '').trim();
    invoiceRefCode = m || null;
  }
  const reference = input.reference?.trim() || '';

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE invoices
       SET client_id = ?, property_id = ?, reference = ?, issue_date = ?, due_date = ?,
           price_mode = ?, net_cents = ?, gst_cents = ?, total_cents = ?,
           chart_account_id = ?, invoice_ref_code = ?, contact_mode = ?,
           show_client_address = ?, show_mobile = ?, show_building_name = ?, show_property_address = ?,
           is_draft = 1
       WHERE id = ? AND business_id = ? AND is_draft = 1`
    ).run(
      input.client_id,
      input.property_id || null,
      reference,
      issueDate,
      dueDate,
      priceMode,
      totals.net_cents,
      totals.gst_cents,
      totals.total_cents,
      chartAccountId,
      invoiceRefCode,
      invoiceContactMode(input.contact_mode ?? existing.contact_mode),
      invoiceShowFlag(input.show_client_address, existing.show_client_address ?? 1),
      invoiceShowFlag(input.show_mobile, existing.show_mobile ?? 1),
      invoiceShowFlag(input.show_building_name, existing.show_building_name ?? 1),
      invoiceShowFlag(input.show_property_address, existing.show_property_address ?? 1),
      existing.id,
      businessId
    );
    db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(existing.id);
    const insLine = db.prepare(
      `INSERT INTO invoice_lines
       (invoice_id, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents, line_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const cl of computedLines) {
      insLine.run(
        existing.id,
        cl.description,
        cl.quantity,
        cl.unit_price_cents,
        cl.tax_code_id,
        cl.rate_used,
        cl.net_cents,
        cl.gst_cents,
        cl.total_cents,
        cl.line_mode || 'qty'
      );
    }
    addAudit(`Admin updated draft invoice ${invoiceNumber}`, businessId, db);
  });

  try {
    tx();
    return { ok: true, invoice: getInvoiceByNumber(invoiceNumber, businessId, db)! };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save invoice',
    };
  }
}

function issueInvoiceWithSnapshot(
  invoiceNumber: string,
  businessId: number,
  db: Database.Database
): void {
  const inv = db
    .prepare('SELECT id, doc_snapshot_json FROM invoices WHERE number = ? AND business_id = ?')
    .get(invoiceNumber, businessId) as
    | { id: number; doc_snapshot_json: string | null }
    | undefined;
  db.prepare('UPDATE invoices SET is_draft = 0 WHERE number = ? AND business_id = ?').run(
    invoiceNumber,
    businessId
  );
  if (inv && !inv.doc_snapshot_json) {
    writeDocSnapshot('invoices', 'id', inv.id, buildInvoiceSnapshot(inv.id, businessId, db), db);
  }
}

function resolveInvoiceDueDate(
  issueDate: string,
  dueDate: string | undefined,
  allowUnset: boolean
): { ok: true; dueDate: string } | { ok: false; error: string } {
  const due = (dueDate || '').trim();
  if (!due) {
    if (allowUnset) return { ok: true, dueDate: '' };
    return { ok: false, error: 'Due date cannot be before the invoice date.' };
  }
  if (!isDueDateOnOrAfter(issueDate, due)) {
    return { ok: false, error: 'Due date cannot be before the invoice date.' };
  }
  return { ok: true, dueDate: due };
}

function resolveMarkIssuedArgs(
  dueDateOrDb?: string | Database.Database | null,
  dbArg?: Database.Database
): { dueDate: string | null; db: Database.Database } {
  if (dueDateOrDb && typeof dueDateOrDb === 'object') {
    return { dueDate: null, db: dueDateOrDb };
  }
  return {
    dueDate: typeof dueDateOrDb === 'string' ? dueDateOrDb : null,
    db: dbArg || getDb(),
  };
}

export function markInvoiceIssued(
  invoiceNumber: string,
  businessId: number,
  dueDateOrDb?: string | Database.Database | null,
  dbArg?: Database.Database
): { ok: boolean; error?: string } {
  const { dueDate, db } = resolveMarkIssuedArgs(dueDateOrDb, dbArg);
  const inv = getInvoiceByNumber(invoiceNumber, businessId, db);
  if (!inv) return { ok: false, error: 'Invoice not found' };
  if (!inv.is_draft) return { ok: false, error: 'Invoice already issued' };

  const chosen = (dueDate || '').trim() || inv.due_date || '';
  if (!chosen || !isDueDateOnOrAfter(inv.issue_date, chosen)) {
    return { ok: false, error: 'Due date cannot be before the invoice date.' };
  }

  db.transaction(() => {
    if (chosen !== inv.due_date) {
      db.prepare('UPDATE invoices SET due_date = ? WHERE number = ? AND business_id = ?').run(
        chosen,
        invoiceNumber,
        businessId
      );
    }
    issueInvoiceWithSnapshot(invoiceNumber, businessId, db);
    addAudit(`Admin marked invoice ${invoiceNumber} sent`, businessId, db);
  })();
  return { ok: true };
}

function resolveReceiveArgs(
  amountCentsOrDb?: number | null | Database.Database,
  dbArg?: Database.Database
): { amountCents: number | null | undefined; db: Database.Database } {
  if (amountCentsOrDb && typeof amountCentsOrDb === 'object') {
    return { amountCents: null, db: amountCentsOrDb };
  }
  return { amountCents: amountCentsOrDb, db: dbArg || getDb() };
}

export function receiveInvoicePayment(
  invoiceNumber: string,
  businessId: number,
  paidDate?: string | null,
  amountCentsOrDb?: number | null | Database.Database,
  dbArg?: Database.Database
): { ok: boolean; error?: string } {
  const { amountCents, db } = resolveReceiveArgs(amountCentsOrDb, dbArg);
  const inv = getInvoiceByNumber(invoiceNumber, businessId, db);
  if (!inv) return { ok: false, error: 'Invoice not found' };
  if (inv.business_id !== businessId) return { ok: false, error: 'Invoice not found' };
  if (inv.is_draft) return { ok: false, error: 'Draft invoices cannot receive payment' };

  const paid = Math.max(0, Number(inv.amount_paid_cents) || 0);
  const balance = Math.max(0, inv.total_cents - paid);
  if (balance <= 0 || inv.paid_date) return { ok: false, error: 'Invoice already paid' };

  let cents: number;
  if (amountCents == null) {
    cents = balance;
  } else {
    if (!Number.isInteger(amountCents)) {
      return { ok: false, error: 'Amount can have at most 2 decimal places' };
    }
    cents = amountCents;
  }
  if (cents <= 0) return { ok: false, error: 'Amount must be greater than zero' };
  if (cents > balance) return { ok: false, error: 'Amount is more than the balance' };

  const date = paidDate || getTodayISO();
  const nextPaid = paid + cents;
  const fullyPaid = nextPaid >= inv.total_cents;
  const tx = db.transaction(() => {
    const updated = db
      .prepare(
        `UPDATE invoices
         SET amount_paid_cents = ?, paid_date = ?
         WHERE id = ? AND business_id = ? AND is_draft = 0
           AND amount_paid_cents = ? AND amount_paid_cents + ? <= total_cents`
      )
      .run(nextPaid, fullyPaid ? date : null, inv.id, businessId, paid, cents);
    if (updated.changes !== 1) {
      throw new Error('Invoice already paid');
    }
    const auditNo = nextCounter('next_audit_no', db);
    db.prepare(
      `INSERT INTO transactions
       (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents, invoice_id, bill_no)
       VALUES (?, ?, ?, ?, 'Receipt', ?, ?, ?, ?, ?, NULL)`
    ).run(
      auditNo,
      inv.business_id,
      date,
      inv.number,
      inv.client_id,
      inv.property_id,
      fullyPaid ? `Invoice ${inv.number} paid` : `Invoice ${inv.number} part paid`,
      cents,
      inv.id
    );
    addAudit(`Payment recorded for invoice ${inv.number}`, inv.business_id, db);
  });
  try {
    tx();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not record payment' };
  }
  return { ok: true };
}

export function listUnpaidInvoices(
  businessId: number,
  db: Database.Database = getDb()
): Invoice[] {
  return db
    .prepare(
      `SELECT i.id, i.business_id, i.number, i.client_id, i.property_id, i.reference,
              i.issue_date, i.due_date, i.is_draft, i.paid_date, i.amount_paid_cents, i.job_no, i.price_mode,
              i.net_cents, i.gst_cents, i.total_cents, i.invoice_ref_code, i.chart_account_id,
              c.name AS client_name,
              p.address AS property_address,
              p.building_name AS property_building
       FROM invoices i
       LEFT JOIN contacts c ON c.id = i.client_id
       LEFT JOIN properties p ON p.id = i.property_id
       WHERE i.business_id = ? AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0
       ORDER BY i.issue_date DESC, i.id DESC`
    )
    .all(businessId) as Invoice[];
}

export function listInvoicesReport(
  businessId: number,
  query: {
    status?: InvoiceListStatus;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
  } = {},
  db: Database.Database = getDb()
): { rows: Invoice[]; count: number; total_cents: number } {
  const today = getTodayISO();
  const whereParams: unknown[] = [businessId];
  let where = `WHERE i.business_id = ?`;
  const status = query.status || 'All';
  if (status === 'Draft') {
    where += ' AND i.is_draft = 1';
  } else if (status === 'Paid') {
    where += ' AND i.is_draft = 0 AND i.amount_paid_cents >= i.total_cents AND i.total_cents > 0';
  } else if (status === 'Partially paid') {
    where += ' AND i.is_draft = 0 AND i.amount_paid_cents > 0 AND i.amount_paid_cents < i.total_cents';
  } else if (status === 'Overdue') {
    where +=
      " AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0 AND i.due_date <> '' AND i.due_date < ?";
    whereParams.push(today);
  } else if (status === 'Due') {
    where += ' AND i.amount_paid_cents < i.total_cents AND i.is_draft = 0';
  }
  if (query.dateFrom) {
    where += ' AND i.issue_date >= ?';
    whereParams.push(String(query.dateFrom));
  }
  if (query.dateTo) {
    where += ' AND i.issue_date <= ?';
    whereParams.push(String(query.dateTo));
  }
  const invoiceQ = String(query.q || '').trim();
  if (invoiceQ) {
    const like = `%${invoiceQ.toLowerCase()}%`;
    where += ` AND (
      lower(i.number) LIKE ? OR lower(COALESCE(i.reference, '')) LIKE ?
      OR lower(COALESCE(c.name, '')) LIKE ? OR lower(COALESCE(p.address, '')) LIKE ?
    )`;
    whereParams.push(like, like, like, like);
  }
  const rows = db
    .prepare(
      `SELECT i.id, i.business_id, i.number, i.client_id, i.property_id, i.reference,
              i.issue_date, i.due_date, i.is_draft, i.paid_date, i.amount_paid_cents, i.job_no, i.price_mode,
              i.net_cents, i.gst_cents, i.total_cents, i.invoice_ref_code, i.chart_account_id,
              c.name AS client_name,
              p.address AS property_address,
              p.building_name AS property_building
       FROM invoices i
       LEFT JOIN contacts c ON c.id = i.client_id
       LEFT JOIN properties p ON p.id = i.property_id
       ${where}
       ORDER BY i.issue_date DESC, i.id DESC`
    )
    .all(...whereParams) as Invoice[];
  return {
    rows,
    count: rows.length,
    total_cents: rows.reduce(
      (sum, row) =>
        sum +
        (row.is_draft
          ? row.total_cents || 0
          : Math.max(0, (row.total_cents || 0) - (row.amount_paid_cents || 0))),
      0
    ),
  };
}

export function listBillsPage(
  businessId: number,
  query: PageQuery & {
    status?: 'Due' | 'Overdue' | 'Paid' | 'All';
    includeLines?: boolean;
    windowDays?: number;
    dateFrom?: string;
    dateTo?: string;
    dateField?: 'due' | 'created';
    q?: string;
  } = {},
  db: Database.Database = getDb()
): PageResult<Bill> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const today = getTodayISO();
  const whereParams: unknown[] = [businessId];
  let where = `WHERE b.business_id = ? AND b.voided_at IS NULL`;
  const status = query.status || 'All';
  if (status === 'Paid') {
    where += ' AND b.paid_date IS NOT NULL';
  } else if (status === 'Overdue') {
    where += " AND b.paid_date IS NULL AND b.due_date <> '' AND b.due_date < ?";
    whereParams.push(today);
  } else if (status === 'Due') {
    where += ' AND b.paid_date IS NULL';
  }
  const billDateCol = query.dateField === 'due' ? 'b.due_date' : 'b.created_date';
  if (query.dateFrom) {
    where += ` AND ${billDateCol} >= ?`;
    whereParams.push(String(query.dateFrom));
  }
  if (query.dateTo) {
    where += ` AND ${billDateCol} <= ?`;
    whereParams.push(String(query.dateTo));
  }
  const billQ = String(query.q || '').trim();
  if (billQ) {
    const like = `%${billQ.toLowerCase()}%`;
    where += ` AND (
      CAST(b.bill_no AS TEXT) LIKE ? OR lower(COALESCE(b.reference, '')) LIKE ?
      OR lower(COALESCE(b.details, '')) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?
      OR lower(COALESCE(p.address, '')) LIKE ? OR lower(COALESCE(ca.name, b.chart_account, '')) LIKE ?
    )`;
    whereParams.push(like, like, like, like, like, like);
  }
  if (cursor && cursor[0] != null && cursor[1] != null) {
    where += ` AND (b.due_date < ? OR (b.due_date = ? AND b.bill_no < ?))`;
    whereParams.push(String(cursor[0]), String(cursor[0]), Number(cursor[1]));
  }

  const fromSql = `FROM bills b
             LEFT JOIN contacts c ON c.id = b.supplier_id
             LEFT JOIN properties p ON p.id = b.property_id
             LEFT JOIN contacts o ON o.id = p.owner_contact_id
             LEFT JOIN chart_accounts ca ON ca.id = b.chart_account_id
             ${where}`;
  const selectSql = `SELECT b.bill_no, b.business_id, b.supplier_id, b.property_id, b.reference,
                    b.created_date, b.due_date, b.details, b.price_mode, b.net_cents, b.gst_cents,
                    b.total_cents, b.priority, b.chart_account_id, b.job_no, b.paid_date,
                    b.processed_by, b.attachment_path,
                    COALESCE(ca.name, b.chart_account, '') AS chart_account,
                    c.name AS supplier_name,
                    p.address AS property_address,
                    o.name AS owner_name
             ${fromSql}
             ORDER BY b.due_date DESC, b.bill_no DESC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Bill[];
    if (query.includeLines) attachBillLines(rows, db);
    return offsetPageResult(rows, total, paging.page, limit);
  }

  const rows = db.prepare(`${selectSql} LIMIT ?`).all(...whereParams, limit + 1) as Bill[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  if (query.includeLines) attachBillLines(page, db);
  return {
    rows: page,
    nextCursor:
      hasMore && page.length
        ? encodeCursor([page[page.length - 1].due_date, page[page.length - 1].bill_no])
        : null,
  };
}

function attachBillLines(bills: Bill[], db: Database.Database): void {
  if (!bills.length) return;
  const nos = bills.map((b) => b.bill_no);
  const placeholders = nos.map(() => '?').join(',');
  const lines = db
    .prepare(
      `SELECT bl.bill_no, bl.description, bl.quantity, bl.unit_price_cents, bl.tax_code_id,
              bl.rate_used, bl.net_cents, bl.gst_cents, bl.total_cents, tc.name AS tax_code_name
       FROM bill_lines bl
       LEFT JOIN tax_codes tc ON tc.id = bl.tax_code_id
       WHERE bl.bill_no IN (${placeholders})
       ORDER BY bl.id ASC`
    )
    .all(...nos) as Array<DocumentLineInput & { bill_no: number }>;
  const byBill = new Map<number, DocumentLineInput[]>();
  for (const l of lines) {
    const list = byBill.get(l.bill_no) || [];
    list.push(l);
    byBill.set(l.bill_no, list);
  }
  for (const b of bills) {
    b.lines = byBill.get(b.bill_no) || [];
  }
}

export function getBill(billNo: number, db: Database.Database = getDb()): Bill | null {
  const row = db
    .prepare(
      `SELECT b.*, COALESCE(ca.name, b.chart_account, '') AS chart_account,
              c.name AS supplier_name, p.address AS property_address, o.name AS owner_name
       FROM bills b
       LEFT JOIN contacts c ON c.id = b.supplier_id
       LEFT JOIN properties p ON p.id = b.property_id
       LEFT JOIN contacts o ON o.id = p.owner_contact_id
       LEFT JOIN chart_accounts ca ON ca.id = b.chart_account_id
       WHERE b.bill_no = ?`
    )
    .get(billNo) as Bill | undefined;
  if (!row) return null;
  row.lines = db
    .prepare(
      `SELECT bl.*, tc.name AS tax_code_name
       FROM bill_lines bl
       LEFT JOIN tax_codes tc ON tc.id = bl.tax_code_id
       WHERE bl.bill_no = ? ORDER BY bl.id ASC`
    )
    .all(billNo) as DocumentLineInput[];
  return row;
}

export function openBillAttachment(
  billNo: number,
  db: Database.Database = getDb()
): { ok: true; path: string } | { ok: false; error: string } {
  const bill = getBill(billNo, db);
  if (!bill) return { ok: false, error: 'Bill not found' };
  return checkContactFileOpen(bill.attachment_path, getFilesDir());
}

export function saveBill(
  input: {
    replace_bill_no?: number;
    business_id: number;
    supplier_id: number;
    property_id?: number | null;
    reference?: string;
    created_date?: string;
    due_date?: string;
    priority?: string;
    chart_account?: string;
    chart_account_id?: number | null;
    job_no?: number | null;
    price_mode?: PriceMode;
    lines: Array<{
      description: string;
      quantity: number;
      unit_price_cents: number;
      tax_code_id?: number | null;
    }>;
    attachment?: { fileName: string; fileBytes: Uint8Array } | null;
    create_client_invoice?: boolean;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; bill?: Bill } {
  const billNeg = negativeLineError(input.lines);
  if (billNeg) return { ok: false, error: billNeg };
  const validLines = (input.lines || []).filter(
    (l) => Number(l.unit_price_cents) > 0 && Number(l.quantity) > 0
  );
  if (validLines.length === 0) {
    return { ok: false, error: 'Enter an amount above 0' };
  }
  if (!input.supplier_id) return { ok: false, error: 'Choose a contractor' };

  if (input.replace_bill_no) {
    const previous = db
      .prepare('SELECT bill_no, paid_date, voided_at FROM bills WHERE bill_no = ?')
      .get(input.replace_bill_no) as
      | { bill_no: number; paid_date: string | null; voided_at: string | null }
      | undefined;
    if (!previous || previous.voided_at) {
      return { ok: false, error: 'Bill not found' };
    }
    if (previous.paid_date) {
      return { ok: false, error: 'Reverse the payment before replacing this bill' };
    }
  }

  const settings = getAllSettings(db);
  const priceMode: PriceMode = input.price_mode || settings.default_price_mode || 'inclusive';
  const createdDate = input.created_date || getTodayISO();
  const dueDate = (input.due_date || '').trim();
  if (!dueDate) return { ok: false, error: 'Choose a due date after the bill date' };
  if (!isDueDateAfter(createdDate, dueDate)) {
    return { ok: false, error: 'Due date must be after the bill date' };
  }

  const defaultGst = db
    .prepare("SELECT id FROM tax_codes WHERE name = 'GST' LIMIT 1")
    .get() as { id: number } | undefined;

  const computedLines: DocumentLineInput[] = validLines.map((l) => {
    const tcId = l.tax_code_id ?? defaultGst?.id ?? null;
    const rate = getEffectiveTaxRate(tcId, db);
    const calc = calcDocumentLine(Number(l.quantity), Math.round(l.unit_price_cents), rate, priceMode);
    return {
      description: (l.description || '').trim() || '–',
      quantity: Number(l.quantity),
      unit_price_cents: Math.round(l.unit_price_cents),
      tax_code_id: tcId,
      rate_used: rate,
      net_cents: calc.net_cents,
      gst_cents: calc.gst_cents,
      total_cents: calc.total_cents,
    };
  });

  const totals = sumDocumentLines(computedLines);
  const summaryDetails = computedLines.map((l) => l.description).join(', ');

  let attachmentPath: string | null = null;
  if (input.attachment) {
    const dir = path.join(getSubFilesDir('attachments'), 'bills');
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, `${Date.now()}-${path.basename(input.attachment.fileName)}`);
    fs.writeFileSync(full, Buffer.from(input.attachment.fileBytes));
    attachmentPath = full;
  }

  const tx = db.transaction(() => {
    if (input.replace_bill_no) {
      const prev = db
        .prepare('SELECT attachment_path FROM bills WHERE bill_no = ?')
        .get(input.replace_bill_no) as { attachment_path: string | null } | undefined;
      if (!attachmentPath && prev?.attachment_path) attachmentPath = prev.attachment_path;
      db.prepare(
        `UPDATE bills SET voided_at = datetime('now'), voided_reason = 'replaced'
         WHERE bill_no = ?`
      ).run(input.replace_bill_no);
    }

    // Edit & Replace always allocates a new number; never reuse the voided one.
    const billNo = nextCounter('next_bill_no', db);
    let chartAccountId = input.chart_account_id ?? null;
    if (!chartAccountId && input.chart_account) {
      const match = db
        .prepare(
          `SELECT id FROM chart_accounts
           WHERE business_id = ? AND (name = ? OR CAST(number AS TEXT) = ?)
           LIMIT 1`
        )
        .get(input.business_id, input.chart_account, input.chart_account) as
        | { id: number }
        | undefined;
      chartAccountId = match?.id ?? null;
    }
    db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, property_id, reference, created_date, due_date, details,
        price_mode, net_cents, gst_cents, total_cents, priority, chart_account, chart_account_id,
        job_no, paid_date, processed_by, attachment_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, NULL, 'Admin', ?)`
    ).run(
      billNo,
      input.business_id,
      input.supplier_id,
      input.property_id || null,
      input.reference || '–',
      createdDate,
      dueDate,
      summaryDetails,
      priceMode,
      totals.net_cents,
      totals.gst_cents,
      totals.total_cents,
      input.priority || 'Normal',
      chartAccountId,
      input.job_no || null,
      attachmentPath
    );
    if (input.replace_bill_no) {
      db.prepare('UPDATE bills SET replaced_by = ? WHERE bill_no = ?').run(
        billNo,
        input.replace_bill_no
      );
    }

    const insLine = db.prepare(
      `INSERT INTO bill_lines
       (bill_no, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const cl of computedLines) {
      insLine.run(
        billNo,
        cl.description,
        cl.quantity,
        cl.unit_price_cents,
        cl.tax_code_id,
        cl.rate_used,
        cl.net_cents,
        cl.gst_cents,
        cl.total_cents
      );
    }

    writeDocSnapshot('bills', 'bill_no', billNo, buildBillSnapshot(billNo, db), db);

    addAudit(`Admin added bill #${billNo}`, input.business_id, db);

    if (input.create_client_invoice && input.property_id) {
      const prop = db
        .prepare('SELECT owner_contact_id FROM properties WHERE id = ?')
        .get(input.property_id) as { owner_contact_id: number } | undefined;
      if (prop) {
        createInvoice(
          {
            business_id: input.business_id,
            client_id: prop.owner_contact_id,
            property_id: input.property_id,
            reference: 'Recharge',
            issue_date: createdDate,
            price_mode: priceMode,
            is_draft: true,
            allow_unset_due_date: true,
            lines: computedLines.map((cl) => ({
              description: cl.description || 'On-charge',
              quantity: cl.quantity,
              unit_price_cents: cl.unit_price_cents,
              tax_code_id: cl.tax_code_id,
            })),
          },
          db
        );
      }
    }

    return billNo;
  });

  const billNo = tx();
  return { ok: true, bill: getBill(billNo, db)! };
}

export function payBills(
  billNos: number[],
  paidDate?: string,
  db: Database.Database = getDb()
): { ok: boolean; count: number; error?: string } {
  if (!billNos.length) return { ok: false, count: 0, error: 'Tick the bills to pay first' };
  const date = paidDate || getTodayISO();
  let count = 0;

  const tx = db.transaction(() => {
    for (const no of billNos) {
      const b = getBill(no, db) as (Bill & { voided_at?: string | null }) | null;
      if (!b || b.paid_date || b.voided_at) continue;
      const updated = db
        .prepare(
          `UPDATE bills SET paid_date = ? WHERE bill_no = ? AND paid_date IS NULL AND voided_at IS NULL`
        )
        .run(date, no);
      if (updated.changes === 0) continue;
      const auditNo = nextCounter('next_audit_no', db);
      db.prepare(
        `INSERT INTO transactions
         (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents, invoice_id, bill_no)
         VALUES (?, ?, ?, ?, 'Payment', ?, ?, ?, ?, NULL, ?)`
      ).run(
        auditNo,
        b.business_id,
        date,
        String(b.bill_no),
        b.supplier_id,
        b.property_id,
        `Bill #${b.bill_no} paid`,
        b.total_cents,
        b.bill_no
      );
      addAudit(`Bill #${b.bill_no} paid`, b.business_id, db);
      count++;
    }
  });
  tx();

  if (count === 0) return { ok: false, count: 0, error: 'No unpaid bills' };
  return { ok: true, count };
}

export function deleteBill(
  billNo: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const b = getBill(billNo, db) as (Bill & { voided_at?: string | null }) | null;
  if (!b || b.voided_at) return { ok: false, error: 'Bill not found' };
  if (b.paid_date) {
    return { ok: false, error: 'Reverse the payment before deleting this bill' };
  }
  const tx = db.transaction(() => {
    // Soft-delete: keep the row and number; exclude via voided_at in lists/totals.
    db.prepare(
      `UPDATE bills SET voided_at = datetime('now'), voided_reason = 'deleted'
       WHERE bill_no = ? AND paid_date IS NULL AND voided_at IS NULL`
    ).run(billNo);
    addAudit(`Admin deleted bill #${billNo}`, b.business_id, db);
  });
  tx();
  return { ok: true };
}

export function locateBill(
  billNo: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; bill_no?: number; tab?: 'Due' | 'Paid'; page?: number } {
  const bill = db
    .prepare(
      `SELECT bill_no, business_id, due_date, paid_date, voided_at FROM bills WHERE bill_no = ?`
    )
    .get(billNo) as
    | {
        bill_no: number;
        business_id: number;
        due_date: string;
        paid_date: string | null;
        voided_at: string | null;
      }
    | undefined;
  if (!bill || bill.voided_at) return { ok: false, error: 'Bill not found' };

  const tab: 'Due' | 'Paid' = bill.paid_date ? 'Paid' : 'Due';

  const params: unknown[] = [bill.business_id];
  let where = `WHERE b.business_id = ? AND b.voided_at IS NULL`;
  if (tab === 'Paid') {
    where += ' AND b.paid_date IS NOT NULL';
  } else {
    where += ' AND b.paid_date IS NULL';
  }
  where += ` AND (b.due_date > ? OR (b.due_date = ? AND b.bill_no > ?))`;
  params.push(bill.due_date, bill.due_date, bill.bill_no);

  const ahead = (
    db.prepare(`SELECT COUNT(*) AS n FROM bills b ${where}`).get(...params) as { n: number }
  ).n;
  return {
    ok: true,
    bill_no: bill.bill_no,
    tab,
    page: Math.floor(ahead / TABLE_PAGE_SIZE) + 1,
  };
}

function transactionSearchSql(query: { q?: string }, params: unknown[]): string {
  const raw = String(query.q || '').trim();
  if (!raw) return '';
  const needle = raw.replace(/^#/, '').replace(/^\$/, '').trim();
  if (!needle) return '';
  const like = `%${needle.toLowerCase()}%`;
  params.push(like, like, like, like, like, like, like, like, like, like);
  return ` AND (
    CAST(t.audit_no AS TEXT) LIKE ? OR lower(COALESCE(t.ref, '')) LIKE ?
    OR lower(COALESCE(t.type, '')) LIKE ? OR lower(COALESCE(t.summary, '')) LIKE ?
    OR lower(COALESCE(c.name, '')) LIKE ? OR lower(COALESCE(p.address, '')) LIKE ?
    OR CAST(COALESCE(t.bill_no, '') AS TEXT) LIKE ?
    OR EXISTS (
      SELECT 1 FROM invoices inv
      WHERE inv.id = t.invoice_id AND lower(inv.number) LIKE ?
    )
    OR CAST(t.amount_cents AS TEXT) LIKE ?
    OR printf('%.2f', t.amount_cents / 100.0) LIKE ?
  )`;
}

function transactionDateFilterSql(
  query: { dateFrom?: string; dateTo?: string; datePrefix?: string },
  params: unknown[]
): string {
  if (query.datePrefix) {
    params.push(`${String(query.datePrefix)}%`);
    return ' AND t.date LIKE ?';
  }
  if (query.dateFrom && query.dateTo) {
    params.push(String(query.dateFrom), String(query.dateTo));
    return ' AND t.date >= ? AND t.date <= ?';
  }
  if (query.dateFrom) {
    params.push(String(query.dateFrom));
    return ' AND t.date >= ?';
  }
  if (query.dateTo) {
    params.push(String(query.dateTo));
    return ' AND t.date <= ?';
  }
  return '';
}

export function getTransactionStats(
  businessId: number,
  query: { dateFrom?: string; dateTo?: string; datePrefix?: string; q?: string } = {},
  db: Database.Database = getDb()
): { in_cents: number; out_cents: number } {
  const params: unknown[] = [businessId];
  const dateSql = transactionDateFilterSql(query, params);
  const searchSql = transactionSearchSql(query, params);
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN t.type = 'Receipt' THEN t.amount_cents ELSE 0 END), 0) AS in_cents,
         COALESCE(SUM(CASE WHEN t.type = 'Payment' THEN t.amount_cents ELSE 0 END), 0) AS out_cents
       FROM transactions t
       LEFT JOIN contacts c ON c.id = t.contact_id
       LEFT JOIN properties p ON p.id = t.property_id
       WHERE t.business_id = ? AND t.voided_at IS NULL${dateSql}${searchSql}`
    )
    .get(...params) as { in_cents: number; out_cents: number };
  return {
    in_cents: Number(row.in_cents) || 0,
    out_cents: Number(row.out_cents) || 0,
  };
}

export function listTransactionsPage(
  businessId: number,
  query: PageQuery & { dateFrom?: string; dateTo?: string; datePrefix?: string; q?: string } = {},
  db: Database.Database = getDb()
): PageResult<Transaction> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const whereParams: unknown[] = [businessId];
  let where = `WHERE t.business_id = ? AND t.voided_at IS NULL`;
  where += transactionDateFilterSql(query, whereParams);
  where += transactionSearchSql(query, whereParams);
  if (cursor && cursor[0] != null && cursor[1] != null) {
    where += ` AND (t.date < ? OR (t.date = ? AND t.audit_no < ?))`;
    whereParams.push(String(cursor[0]), String(cursor[0]), Number(cursor[1]));
  }

  const fromSql = `FROM transactions t
             LEFT JOIN contacts c ON c.id = t.contact_id
             LEFT JOIN properties p ON p.id = t.property_id
             ${where}`;
  const selectSql = `SELECT t.audit_no, t.business_id, t.date, t.ref, t.type, t.contact_id, t.property_id,
                    t.summary, t.amount_cents, t.invoice_id, t.bill_no,
                    c.name AS contact_name,
                    p.address AS property_address
             ${fromSql}
             ORDER BY t.date DESC, t.audit_no DESC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Transaction[];
    return offsetPageResult(rows, total, paging.page, limit);
  }

  const rows = db.prepare(`${selectSql} LIMIT ?`).all(...whereParams, limit + 1) as Transaction[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    rows: page,
    nextCursor:
      hasMore && page.length
        ? encodeCursor([page[page.length - 1].date, page[page.length - 1].audit_no])
        : null,
  };
}

export function listTransactionsReport(
  businessId: number,
  query: { dateFrom?: string; dateTo?: string; datePrefix?: string; q?: string } = {},
  db: Database.Database = getDb()
): {
  rows: Transaction[];
  in_cents: number;
  out_cents: number;
  net_cents: number;
} {
  const whereParams: unknown[] = [businessId];
  let where = `WHERE t.business_id = ? AND t.voided_at IS NULL`;
  where += transactionDateFilterSql(query, whereParams);
  where += transactionSearchSql(query, whereParams);
  const rows = db
    .prepare(
      `SELECT t.audit_no, t.business_id, t.date, t.ref, t.type, t.contact_id, t.property_id,
              t.summary, t.amount_cents, t.invoice_id, t.bill_no,
              c.name AS contact_name,
              p.address AS property_address
       FROM transactions t
       LEFT JOIN contacts c ON c.id = t.contact_id
       LEFT JOIN properties p ON p.id = t.property_id
       ${where}
       ORDER BY t.date DESC, t.audit_no DESC`
    )
    .all(...whereParams) as Transaction[];
  let in_cents = 0;
  let out_cents = 0;
  for (const row of rows) {
    if (row.type === 'Receipt') in_cents += row.amount_cents;
    else if (row.type === 'Payment') out_cents += row.amount_cents;
  }
  return { rows, in_cents, out_cents, net_cents: in_cents - out_cents };
}

export type TransactionReversePreview = Transaction & {
  invoice_number: string | null;
  voided_at: string | null;
};

export function getTransactionForReverse(
  businessId: number,
  auditNo: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; transaction?: TransactionReversePreview } {
  if (!Number.isFinite(auditNo) || auditNo <= 0) {
    return { ok: false, error: 'That audit number does not exist' };
  }
  const tr = db
    .prepare(
      `SELECT t.audit_no, t.business_id, t.date, t.ref, t.type, t.contact_id, t.property_id,
              t.summary, t.amount_cents, t.invoice_id, t.bill_no, t.voided_at,
              c.name AS contact_name,
              p.address AS property_address,
              i.number AS invoice_number
       FROM transactions t
       LEFT JOIN contacts c ON c.id = t.contact_id
       LEFT JOIN properties p ON p.id = t.property_id
       LEFT JOIN invoices i ON i.id = t.invoice_id
       WHERE t.audit_no = ? AND t.business_id = ?`
    )
    .get(auditNo, businessId) as TransactionReversePreview | undefined;
  if (!tr) return { ok: false, error: 'That audit number does not exist' };
  if (tr.voided_at) return { ok: false, error: 'That transaction is already reversed' };
  return { ok: true, transaction: tr };
}

export function reverseTransaction(
  auditNo: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const tr = db
    .prepare('SELECT * FROM transactions WHERE audit_no = ?')
    .get(auditNo) as (Transaction & { voided_at: string | null }) | undefined;
  if (!tr) return { ok: false, error: 'That audit number does not exist' };
  if (tr.voided_at) return { ok: false, error: 'That transaction is already reversed' };

  const tx = db.transaction(() => {
    if (tr.invoice_id) {
      db.prepare(
        `UPDATE invoices
         SET amount_paid_cents = MAX(0, amount_paid_cents - ?), paid_date = NULL
         WHERE id = ?`
      ).run(tr.amount_cents, tr.invoice_id);
    }
    if (tr.bill_no) {
      db.prepare('UPDATE bills SET paid_date = NULL WHERE bill_no = ?').run(tr.bill_no);
    }
    // Soft-delete: keep original row; numbers never reused.
    db.prepare(
      `UPDATE transactions SET voided_at = datetime('now'), voided_reason = 'reversed'
       WHERE audit_no = ?`
    ).run(auditNo);
    addAudit(`Admin reversed transaction #${auditNo} (${tr.summary})`, tr.business_id, db);
  });
  tx();
  return { ok: true };
}

export function parseBankCsvAndMatch(
  businessId: number,
  csvText: string,
  db: Database.Database = getDb()
): Array<{
  date: string;
  description: string;
  amount_cents: number;
  matched_invoice_number: string | null;
  matched_label: string;
}> {
  const unpaid = db
    .prepare(
      `SELECT i.number, (i.total_cents - i.amount_paid_cents) AS total_cents, c.name AS client_name
       FROM invoices i
       JOIN contacts c ON c.id = i.client_id
       WHERE i.business_id = ? AND i.is_draft = 0 AND i.amount_paid_cents < i.total_cents`
    )
    .all(businessId) as Array<{ number: string; total_cents: number; client_name: string }>;

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: Array<{
    date: string;
    description: string;
    amount_cents: number;
    matched_invoice_number: string | null;
    matched_label: string;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
    if (i === 0 && parts[0].toLowerCase() === 'date') continue;
    if (parts.length < 3) continue;
    const [dateStr, desc, amtStr] = parts;
    const amt = Math.round(parseFloat(amtStr.replace(/[^0-9.-]/g, '')) * 100);
    if (!Number.isFinite(amt) || amt <= 0) continue;

    const exactMatches = unpaid.filter((u) => u.total_cents === amt);
    let matched: { number: string; client_name: string } | undefined;
    if (exactMatches.length === 1) {
      matched = exactMatches[0];
    } else if (exactMatches.length > 1) {
      matched = exactMatches.find((u) => desc.includes(u.number));
    }

    out.push({
      date: dateStr,
      description: desc,
      amount_cents: amt,
      matched_invoice_number: matched ? matched.number : null,
      matched_label: matched ? `${matched.number} - ${matched.client_name}` : '',
    });
  }
  return out;
}

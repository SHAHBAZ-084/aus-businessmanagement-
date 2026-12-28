import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getSubFilesDir } from '../db';
import {
  Contact,
  ContactDocument,
  ContactType,
  EmployeeProfile,
  LeaveOpening,
  Property,
} from '../../shared/types';
import { diffDaysISO, getTodayISO } from '../../shared/calc';
import {
  decodeCursor,
  encodeCursor,
  offsetPageResult,
  PageQuery,
  PageResult,
  resolveTablePage,
} from '../../shared/paging';
import { addAudit } from './audit';
import { getAllSettings } from './settings';
import { listItemsByKey } from './lists';
import { invoiceBalanceCents, invoiceIsFullyPaid } from '../../shared/invoicePay';
import { isNegativeTypedValue } from '../../shared/nonNegative';
import { payTypeMeta } from '../../shared/payrollSettings';
import {
  employeeIdCharsOk,
  employeeIdKey,
  formatEmployeeSeq,
  isAutoEmployeeId,
  readNextEmployeeIdSetting,
} from '../../shared/employeeId';

export interface FolioRow {
  audit_no: string;
  date: string;
  ref: string;
  type: 'Invoice' | 'Receipt' | 'Bill' | 'Payment' | 'Pay run';
  property: string;
  summary: string;
  debit_cents: number;
  credit_cents: number;
  paid_date: string | null;
  status: 'Pending' | 'Paid' | null;
}

function getNextFolioCode(type: ContactType, db: Database.Database): string {
  const prefix = type === 'Client' ? 'CLI' : type === 'Contractor' ? 'CON' : 'EMP';
  const row = db
    .prepare(
      `SELECT MAX(CAST(SUBSTR(folio_code, 4) AS INTEGER)) AS m
       FROM contacts WHERE folio_code LIKE ?`
    )
    .get(`${prefix}%`) as { m: number | null };
  const maxN = Number(row?.m || 0);
  return `${prefix}${String(maxN + 1).padStart(4, '0')}`;
}

function usedEmployeeIdKeys(db: Database.Database, exceptContactId = -1): Set<string> {
  const rows = db
    .prepare('SELECT contact_id, employee_no FROM employee_profiles')
    .all() as Array<{ contact_id: number; employee_no: string }>;
  const used = new Set<string>();
  for (const row of rows) {
    if (row.contact_id === exceptContactId) continue;
    const key = employeeIdKey(row.employee_no);
    if (key) used.add(key);
  }
  return used;
}

function readStoredNextEmployeeId(db: Database.Database): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('employee_id_start') as
    | { value: string }
    | undefined;
  if (!row) return readNextEmployeeIdSetting(getAllSettings(db).employee_id_start);
  try {
    return readNextEmployeeIdSetting(JSON.parse(row.value));
  } catch {
    return readNextEmployeeIdSetting(row.value);
  }
}

function writeNextEmployeeId(db: Database.Database, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run('employee_id_start', JSON.stringify(value));
}

/** Next unused automatic ID. Does not move the counter. */
export function getNextEmployeeNo(db: Database.Database = getDb()): string {
  const start = readStoredNextEmployeeId(db);
  const width = start.length;
  const used = usedEmployeeIdKeys(db);
  let n = BigInt(start);
  for (let i = 0; i < 100000; i++) {
    const candidate = formatEmployeeSeq(n, width);
    if (!used.has(employeeIdKey(candidate))) return candidate;
    n += 1n;
  }
  throw new Error('Could not find the next Employee Id');
}

function advanceNextEmployeeId(db: Database.Database, assigned: string): void {
  if (!isAutoEmployeeId(assigned)) return;
  const start = readStoredNextEmployeeId(db);
  const next = formatEmployeeSeq(BigInt(assigned) + 1n, start.length);
  writeNextEmployeeId(db, next);
}

function employeeIdTaken(
  db: Database.Database,
  employeeNo: string,
  exceptContactId: number
): boolean {
  return usedEmployeeIdKeys(db, exceptContactId).has(employeeIdKey(employeeNo));
}

function computeDocExpiryForContact(
  contactId: number,
  defaultAlertDays: number,
  today: string,
  db: Database.Database
): { docs_expiring: boolean; expiring_text: string; expired_count: number } {
  const docs = db
    .prepare(
      `SELECT d.*, li.name AS doc_type_name, li.meta_json
       FROM contact_documents d
       JOIN list_items li ON li.id = d.doc_type_item_id
       WHERE d.contact_id = ?`
    )
    .all(contactId) as Array<ContactDocument & { meta_json: string }>;

  let docsExpiring = false;
  let expiringText = '';
  let expiredCount = 0;

  for (const doc of docs) {
    if (!doc.expires) continue;
    const meta = JSON.parse(doc.meta_json || '{}');
    const windowDays =
      meta.alert_days !== null && meta.alert_days !== undefined && meta.alert_days !== ''
        ? Number(meta.alert_days)
        : defaultAlertDays;
    const daysLeft = diffDaysISO(doc.expires, today);
    if (daysLeft < 0) {
      expiredCount++;
      docsExpiring = true;
      if (!expiringText) expiringText = `${doc.doc_type_name} expired`;
    } else if (daysLeft <= windowDays) {
      docsExpiring = true;
      if (!expiringText) {
        expiringText = `${doc.doc_type_name} expires in ${daysLeft} days`;
      }
    }
  }
  return { docs_expiring: docsExpiring, expiring_text: expiringText, expired_count: expiredCount };
}

export function computeContactBalanceCents(
  contactId: number,
  type: ContactType,
  db: Database.Database = getDb()
): number {
  if (type === 'Client') {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(total_cents - amount_paid_cents), 0) as s
         FROM invoices WHERE client_id = ? AND is_draft = 0 AND amount_paid_cents < total_cents`
      )
      .get(contactId) as { s: number };
    return row.s;
  }
  if (type === 'Contractor') {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(total_cents), 0) as s
         FROM bills WHERE supplier_id = ? AND paid_date IS NULL`
      )
      .get(contactId) as { s: number };
    return row.s;
  }
  return 0;
}

export function getContactStats(
  businessId: number,
  db: Database.Database = getDb()
): { clients: number; contractors: number; employees: number; alerts: number } {
  const settings = getAllSettings(db);
  const today = getTodayISO();
  const alertDays = Number(settings.doc_expiry_alert_days || 90);
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'Client' AND archived = 0 THEN 1 ELSE 0 END), 0) AS clients,
         COALESCE(SUM(CASE WHEN type = 'Contractor' AND archived = 0 THEN 1 ELSE 0 END), 0) AS contractors,
         COALESCE(SUM(CASE WHEN type = 'Employee' AND archived = 0 THEN 1 ELSE 0 END), 0) AS employees
       FROM contacts WHERE business_id = ?`
    )
    .get(businessId) as { clients: number; contractors: number; employees: number };
  const alerts = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT c.id) AS c
         FROM contacts c
         JOIN contact_documents d ON d.contact_id = c.id
         WHERE c.business_id = ? AND c.type = 'Employee' AND c.archived = 0
           AND d.expires != '' AND julianday(d.expires) - julianday(?) <= ?`
      )
      .get(businessId, today, alertDays) as { c: number }
  ).c;
  return {
    clients: Number(row.clients) || 0,
    contractors: Number(row.contractors) || 0,
    employees: Number(row.employees) || 0,
    alerts: Number(alerts) || 0,
  };
}

export function listContactsPage(
  businessId: number,
  query: PageQuery & {
    type?: ContactType;
    types?: ContactType[];
    includeArchived?: boolean;
    q?: string;
    withSummary?: boolean;
    /** Invoice picker: Owner = person name; Company = contacts with a company name. */
    pickerMode?: 'owner' | 'company';
  } = {},
  db: Database.Database = getDb()
): PageResult<Contact> & {
  summary?: { clients: number; contractors: number; employees: number; doc_alerts: number };
} {
  const settings = getAllSettings(db);
  const today = getTodayISO();
  const alertDays = Number(settings.doc_expiry_alert_days || 90);
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const type = query.type;
  const types = query.types?.length ? query.types : type ? [type] : undefined;
  const includeArchived = Boolean(query.includeArchived);
  const pickerMode = query.pickerMode;
  const whereParams: unknown[] = [businessId];
  let where = `WHERE c.business_id = ?`;
  if (!includeArchived) where += ' AND c.archived = 0';
  if (types?.length) {
    where += ` AND c.type IN (${types.map(() => '?').join(',')})`;
    whereParams.push(...types);
  }
  if (pickerMode === 'company') {
    // Company picker: only clients that have a company name filled in.
    where += ` AND trim(IFNULL(c.company, '')) != ''`;
  } else if (pickerMode === 'owner') {
    // Owner picker: only contacts with a person name (first and/or last).
    where += ` AND (trim(IFNULL(c.first_name, '')) != '' OR trim(IFNULL(c.last_name, '')) != '')`;
  }
  if (query.q && String(query.q).trim()) {
    const q = `%${String(query.q).trim().toLowerCase()}%`;
    if (pickerMode === 'company') {
      where += ` AND (
        lower(IFNULL(c.company,'')) LIKE ? OR lower(c.folio_code) LIKE ?
      )`;
      whereParams.push(q, q);
    } else if (pickerMode === 'owner') {
      const personExpr = `trim(IFNULL(c.first_name,'') || ' ' || IFNULL(c.last_name,''))`;
      where += ` AND (
        lower(${personExpr}) LIKE ?
        OR lower(IFNULL(c.first_name,'')) LIKE ?
        OR lower(IFNULL(c.last_name,'')) LIKE ?
        OR lower(c.folio_code) LIKE ?
      )`;
      whereParams.push(q, q, q, q);
    } else {
      where += ` AND (
        lower(c.name) LIKE ? OR lower(c.folio_code) LIKE ? OR lower(IFNULL(c.company,'')) LIKE ?
        OR lower(IFNULL(c.email,'')) LIKE ? OR lower(IFNULL(c.mobile,'')) LIKE ?
      )`;
      whereParams.push(q, q, q, q, q);
    }
  }
  if (cursor && cursor[0] != null) {
    where += ' AND c.id > ?';
    whereParams.push(Number(cursor[0]));
  }

  const fromSql = `FROM contacts c
             LEFT JOIN list_items li ON li.id = c.trade_item_id
             ${where}`;
  const selectSql = `SELECT c.id, c.folio_code, c.business_id, c.type, c.name, c.first_name, c.last_name,
                    c.salutation, c.company, c.mobile, c.work_phone, c.home_phone, c.email,
                    c.additional_email, c.abn, c.billing_address, c.payment_terms_days,
                    c.price_mode_default, c.gst_registered, c.website, c.trade_item_id,
                    c.bill_account, c.bill_priority, c.label_item_ids, c.notes, c.payee,
                    c.pay_bsb, c.pay_account, c.archived, li.name AS trade_name
             ${fromSql}
             ORDER BY c.id ASC`;

  let summary:
    | { clients: number; contractors: number; employees: number; doc_alerts: number }
    | undefined;
  if (query.withSummary && !cursor && (!paging.useOffset || paging.page === 1)) {
    const typeRows = db
      .prepare(
        `SELECT type, COUNT(*) AS n FROM contacts WHERE business_id = ? AND archived = 0 GROUP BY type`
      )
      .all(businessId) as Array<{ type: ContactType; n: number }>;
    const byType = new Map(typeRows.map((r) => [r.type, Number(r.n)]));
    const alertRow = db
      .prepare(
        `SELECT COUNT(DISTINCT c.id) AS n
         FROM contacts c
         JOIN contact_documents d ON d.contact_id = c.id
         WHERE c.business_id = ? AND c.archived = 0 AND c.type = 'Employee' AND d.expires IS NOT NULL
           AND (
             d.expires < ?
             OR d.expires <= date(?, '+' || ? || ' days')
           )`
      )
      .get(businessId, today, today, alertDays) as { n: number };
    summary = {
      clients: byType.get('Client') || 0,
      contractors: byType.get('Contractor') || 0,
      employees: byType.get('Employee') || 0,
      doc_alerts: Number(alertRow?.n || 0),
    };
  }

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Array<Record<string, unknown>>;
    const hydrated = hydrateContactSummariesBatch(rows, alertDays, today, db);
    return {
      ...offsetPageResult(hydrated, total, paging.page, limit),
      ...(summary ? { summary } : {}),
    };
  }

  const rows = db
    .prepare(`${selectSql} LIMIT ?`)
    .all(...whereParams, limit + 1) as Array<Record<string, unknown>>;
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const hydrated = hydrateContactSummariesBatch(page, alertDays, today, db);

  return {
    rows: hydrated,
    nextCursor: hasMore && page.length
      ? encodeCursor([Number(page[page.length - 1].id)])
      : null,
    ...(summary ? { summary } : {}),
  };
}

function hydrateContactSummariesBatch(
  rows: Array<Record<string, unknown>>,
  alertDays: number,
  today: string,
  db: Database.Database
): Contact[] {
  if (!rows.length) return [];
  const ids = rows.map((r) => Number(r.id));
  const placeholders = ids.map(() => '?').join(',');

  // Balances in two aggregate queries (clients + contractors)
  const clientBal = new Map<number, number>();
  const contractorBal = new Map<number, number>();
  (
    db
      .prepare(
        `SELECT client_id AS id, COALESCE(SUM(total_cents - amount_paid_cents),0) AS s
         FROM invoices
         WHERE client_id IN (${placeholders}) AND is_draft = 0 AND amount_paid_cents < total_cents
         GROUP BY client_id`
      )
      .all(...ids) as Array<{ id: number; s: number }>
  ).forEach((r) => clientBal.set(r.id, r.s));
  (
    db
      .prepare(
        `SELECT supplier_id AS id, COALESCE(SUM(total_cents),0) AS s
         FROM bills
         WHERE supplier_id IN (${placeholders}) AND paid_date IS NULL
         GROUP BY supplier_id`
      )
      .all(...ids) as Array<{ id: number; s: number }>
  ).forEach((r) => contractorBal.set(r.id, r.s));

  // Document expiry (one query for the page)
  const docsByContact = new Map<
    number,
    Array<{ expires: string; doc_type_name: string; meta_json: string }>
  >();
  (
    db
      .prepare(
        `SELECT d.contact_id, d.expires, li.name AS doc_type_name, li.meta_json
         FROM contact_documents d
         JOIN list_items li ON li.id = d.doc_type_item_id
         WHERE d.contact_id IN (${placeholders}) AND d.expires != ''`
      )
      .all(...ids) as Array<{
      contact_id: number;
      expires: string;
      doc_type_name: string;
      meta_json: string;
    }>
  ).forEach((d) => {
    const list = docsByContact.get(d.contact_id) || [];
    list.push(d);
    docsByContact.set(d.contact_id, list);
  });

  // Employee profiles for the page
  const empById = new Map<number, EmployeeProfile>();
  (
    db
      .prepare(
        `SELECT ep.*,
                rl.name AS role_name,
                pt.name AS pay_type_name,
                pt.meta_json AS pay_type_meta,
                ts.name AS tax_scale_name
         FROM employee_profiles ep
         LEFT JOIN list_items rl ON rl.id = ep.role_item_id
         LEFT JOIN list_items pt ON pt.id = ep.pay_type_item_id
         LEFT JOIN tax_scales ts ON ts.id = ep.tax_scale_id
         WHERE ep.contact_id IN (${placeholders})`
      )
      .all(...ids) as Array<Record<string, unknown>>
  ).forEach((ep) => {
    let basis: EmployeeProfile['pay_type_basis'] = 'Hourly';
    let loading = 0;
    let leaveEntitled = true;
    try {
      const m = payTypeMeta(JSON.parse(String(ep.pay_type_meta || '{}')));
      if (m.basis) basis = m.basis;
      loading = Number(m.loading_pct || 0);
      const raw = JSON.parse(String(ep.pay_type_meta || '{}'));
      leaveEntitled = raw.leave_entitled !== false;
    } catch {
      // ignore
    }
    empById.set(Number(ep.contact_id), {
      contact_id: Number(ep.contact_id),
      employee_no: String(ep.employee_no),
      role_item_id: ep.role_item_id != null ? Number(ep.role_item_id) : null,
      role_name: String(ep.role_name || ''),
      pay_type_item_id: ep.pay_type_item_id != null ? Number(ep.pay_type_item_id) : null,
      pay_type_name: String(ep.pay_type_name || ''),
      pay_type_basis: basis,
      pay_type_loading: loading,
      pay_type_leave_entitled: leaveEntitled,
      rate_cents: Number(ep.rate_cents || 0),
      rate_for_basis: String(ep.rate_for_basis || ''),
      default_hours: Number(ep.default_hours || 0),
      start_date: String(ep.start_date || ''),
      address1: String(ep.address1 || ''),
      address2: String(ep.address2 || ''),
      tax_free_threshold: Number(ep.tax_free_threshold ?? 1),
      tax_scale_id: ep.tax_scale_id != null ? Number(ep.tax_scale_id) : null,
      tax_scale_name: String(ep.tax_scale_name || ''),
      extra_withholding_cents: Number(ep.extra_withholding_cents || 0),
      super_fund: String(ep.super_fund || ''),
      super_member_no: String(ep.super_member_no || ''),
      opening_date: String(ep.opening_date || ''),
      opening_ytd_gross_cents: Number(ep.opening_ytd_gross_cents || 0),
      opening_ytd_tax_cents: Number(ep.opening_ytd_tax_cents || 0),
      opening_ytd_super_cents: Number(ep.opening_ytd_super_cents || 0),
      end_date: String(ep.end_date || ''),
    });
  });

  return rows.map((r) => {
    const id = Number(r.id);
    const type = r.type as ContactType;
    let labels: number[] = [];
    try {
      labels = JSON.parse(String(r.label_item_ids || '[]'));
    } catch {
      labels = [];
    }

    let docs_expiring = false;
    let expiring_text = '';
    let expired_count = 0;
    for (const doc of docsByContact.get(id) || []) {
      let windowDays = alertDays;
      try {
        const meta = JSON.parse(doc.meta_json || '{}');
        if (meta.alert_days !== null && meta.alert_days !== undefined && meta.alert_days !== '') {
          windowDays = Number(meta.alert_days);
        }
      } catch {
        // ignore
      }
      const dl = diffDaysISO(doc.expires, today);
      if (dl < 0) expired_count++;
      if (dl <= windowDays) {
        docs_expiring = true;
        if (!expiring_text) {
          expiring_text =
            dl < 0
              ? `${doc.doc_type_name} expired`
              : `${doc.doc_type_name} expires in ${dl} days`;
        }
      }
    }

    const balance_cents =
      type === 'Client'
        ? clientBal.get(id) || 0
        : type === 'Contractor'
          ? contractorBal.get(id) || 0
          : 0;

    return {
      id,
      folio_code: String(r.folio_code),
      business_id: Number(r.business_id),
      type,
      name: String(r.name),
      first_name: String(r.first_name || ''),
      last_name: String(r.last_name || ''),
      salutation: String(r.salutation || ''),
      company: String(r.company || ''),
      mobile: String(r.mobile || ''),
      work_phone: String(r.work_phone || ''),
      home_phone: String(r.home_phone || ''),
      email: String(r.email || ''),
      additional_email: String(r.additional_email || ''),
      abn: String(r.abn || ''),
      billing_address: String(r.billing_address || ''),
      payment_terms_days: r.payment_terms_days != null ? Number(r.payment_terms_days) : null,
      price_mode_default: (r.price_mode_default as 'inclusive' | 'exclusive' | null) || null,
      gst_registered: Number(r.gst_registered ?? 1),
      website: String(r.website || ''),
      trade_item_id: r.trade_item_id != null ? Number(r.trade_item_id) : null,
      trade_name: String(r.trade_name || ''),
      bill_account: String(r.bill_account || ''),
      bill_priority: String(r.bill_priority || 'Normal'),
      label_item_ids: labels,
      notes: String(r.notes || ''),
      payee: String(r.payee || ''),
      pay_bsb: String(r.pay_bsb || ''),
      pay_account: String(r.pay_account || ''),
      archived: Number(r.archived || 0),
      balance_cents,
      docs_expiring,
      expiring_text,
      expired_count,
      employee: empById.get(id) || null,
    };
  });
}

function hydrateContactSummary(
  r: Record<string, unknown>,
  alertDays: number,
  today: string,
  db: Database.Database
): Contact {
  const id = Number(r.id);
  const type = r.type as ContactType;
  let labels: number[] = [];
  try {
    labels = JSON.parse(String(r.label_item_ids || '[]'));
  } catch {
    labels = [];
  }
  const tradeRow = r.trade_item_id
    ? (db.prepare('SELECT name FROM list_items WHERE id = ?').get(r.trade_item_id) as
        | { name: string }
        | undefined)
    : undefined;

  const docInfo = computeDocExpiryForContact(id, alertDays, today, db);
  const emp = getEmployeeProfile(id, db);

  return {
    id,
    folio_code: String(r.folio_code),
    business_id: Number(r.business_id),
    type,
    name: String(r.name),
    first_name: String(r.first_name || ''),
    last_name: String(r.last_name || ''),
    salutation: String(r.salutation || ''),
    company: String(r.company || ''),
    mobile: String(r.mobile || ''),
    work_phone: String(r.work_phone || ''),
    home_phone: String(r.home_phone || ''),
    email: String(r.email || ''),
    additional_email: String(r.additional_email || ''),
    abn: String(r.abn || ''),
    billing_address: String(r.billing_address || ''),
    payment_terms_days: r.payment_terms_days != null ? Number(r.payment_terms_days) : null,
    price_mode_default: (r.price_mode_default as 'inclusive' | 'exclusive' | null) || null,
    gst_registered: Number(r.gst_registered ?? 1),
    website: String(r.website || ''),
    trade_item_id: r.trade_item_id != null ? Number(r.trade_item_id) : null,
    trade_name: tradeRow?.name || '',
    bill_account: String(r.bill_account || ''),
    bill_priority: String(r.bill_priority || 'Normal'),
    label_item_ids: labels,
    notes: String(r.notes || ''),
    payee: String(r.payee || ''),
    pay_bsb: String(r.pay_bsb || ''),
    pay_account: String(r.pay_account || ''),
    archived: Number(r.archived || 0),
    balance_cents: computeContactBalanceCents(id, type, db),
    docs_expiring: docInfo.docs_expiring,
    expiring_text: docInfo.expiring_text,
    expired_count: docInfo.expired_count,
    employee: emp,
  };
}

export function getEmployeeProfile(
  contactId: number,
  db: Database.Database = getDb()
): EmployeeProfile | null {
  const row = db
    .prepare(
      `SELECT ep.*,
              rl.name AS role_name,
              pt.name AS pay_type_name,
              pt.meta_json AS pay_type_meta,
              ts.name AS tax_scale_name
       FROM employee_profiles ep
       LEFT JOIN list_items rl ON rl.id = ep.role_item_id
       LEFT JOIN list_items pt ON pt.id = ep.pay_type_item_id
       LEFT JOIN tax_scales ts ON ts.id = ep.tax_scale_id
       WHERE ep.contact_id = ?`
    )
    .get(contactId) as (EmployeeProfile & { pay_type_meta?: string }) | undefined;
  if (!row) return null;
  let basis: EmployeeProfile['pay_type_basis'] = 'Hourly';
  let loading = 0;
  let leaveEntitled = true;
  if (row.pay_type_meta) {
    try {
      const m = payTypeMeta(JSON.parse(row.pay_type_meta));
      if (m.basis) basis = m.basis;
      loading = Number(m.loading_pct || 0);
      const raw = JSON.parse(row.pay_type_meta);
      leaveEntitled = raw.leave_entitled !== false;
    } catch {
      // ignore
    }
  }
  return {
    ...row,
    rate_for_basis: String((row as { rate_for_basis?: string }).rate_for_basis || ''),
    pay_type_basis: basis,
    pay_type_loading: loading,
    pay_type_leave_entitled: leaveEntitled,
  };
}

export function getContact(id: number, db: Database.Database = getDb()): Contact | null {
  const r = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  const settings = getAllSettings(db);
  const today = getTodayISO();
  const alertDays = Number(settings.doc_expiry_alert_days || 90);
  const c = hydrateContactSummary(r, alertDays, today, db);

  c.documents = db
    .prepare(
      `SELECT d.*, li.name AS doc_type_name
       FROM contact_documents d
       LEFT JOIN list_items li ON li.id = d.doc_type_item_id
       WHERE d.contact_id = ?
       ORDER BY d.id ASC`
    )
    .all(id) as ContactDocument[];

  c.leave_openings = db
    .prepare(
      `SELECT lo.*, li.name AS leave_type_name
       FROM leave_openings lo
       LEFT JOIN list_items li ON li.id = lo.leave_type_item_id
       WHERE lo.employee_id = ?
       ORDER BY li.sort ASC, lo.id ASC`
    )
    .all(id) as LeaveOpening[];

  c.properties = db
    .prepare('SELECT * FROM properties WHERE owner_contact_id = ? ORDER BY id ASC')
    .all(id) as Property[];

  return c;
}

export interface SaveContactInput {
  id?: number;
  business_id: number;
  type: ContactType;
  first_name?: string;
  last_name?: string;
  salutation?: string;
  company?: string;
  mobile?: string;
  work_phone?: string;
  home_phone?: string;
  email?: string;
  additional_email?: string;
  abn?: string;
  billing_address?: string;
  payment_terms_days?: number | null;
  price_mode_default?: 'inclusive' | 'exclusive' | null;
  gst_registered?: number;
  website?: string;
  trade_item_id?: number | null;
  bill_account?: string;
  bill_priority?: string;
  label_item_ids?: number[];
  notes?: string;
  payee?: string;
  pay_bsb?: string;
  pay_account?: string;
  employee?: Partial<EmployeeProfile> | null;
  documents?: ContactDocument[];
  leave_openings?: LeaveOpening[];
  properties?: Array<{ id?: number; address: string; building_name?: string; notes?: string }>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_RE = /^[A-Za-z][A-Za-z\s'.-]*$/;
const PHONE_RE = /^[+\d][\d\s().-]{5,19}$/;
const ABN_RE = /^\d{11}$/;
const TFN_RE = /^\d{8,9}$/;
const WEBSITE_RE = /^(https?:\/\/)?([A-Za-z0-9-]+\.)+[A-Za-z]{2,}(\/.*)?$/i;

export function saveContact(
  input: SaveContactInput,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; contact?: Contact } {
  const firstName = (input.first_name || '').trim();
  const lastName = (input.last_name || '').trim();
  const salutation = (input.salutation || '').trim();
  const company = (input.company || '').trim();
  const mobile = (input.mobile || '').trim();
  const workPhone = (input.work_phone || '').trim();
  const homePhone = (input.home_phone || '').trim();
  const email = (input.email || '').trim();
  const additionalEmail = (input.additional_email || '').trim();
  const abnDigits = (input.abn || '').replace(/\s/g, '');
  const billingAddress = (input.billing_address || '').trim();
  const website = (input.website || '').trim();
  const payee = (input.payee || '').trim();
  const cleanBsb = (input.pay_bsb || '').replace(/[\s-]/g, '');
  const cleanAcc = (input.pay_account || '').replace(/\s/g, '');

  const fullName = (
    input.type === 'Employee'
      ? `${firstName} ${lastName}`.trim() || company
      : company || `${firstName} ${lastName}`.trim()
  ).trim();

  if (!fullName) return { ok: false, error: 'Type a name' };

  for (const [val, label] of [
    [firstName, 'First name'],
    [lastName, 'Last name'],
    [salutation, 'Salutation'],
  ] as const) {
    if (val.trim() && !NAME_RE.test(val.trim())) {
      return { ok: false, error: `${label} must be text only` };
    }
  }
  if (payee.trim() && !/[A-Za-z]/.test(payee)) {
    return { ok: false, error: 'Payee must include text' };
  }

  for (const [val, label] of [
    [mobile, 'Mobile phone'],
    [workPhone, 'Work phone'],
    [homePhone, 'Home phone'],
  ] as const) {
    if (val.trim() && !PHONE_RE.test(val)) {
      return { ok: false, error: `${label} must be a valid phone number` };
    }
  }

  if (email.trim() && !EMAIL_RE.test(email)) {
    return { ok: false, error: 'Check the email address' };
  }
  if (additionalEmail.trim() && !EMAIL_RE.test(additionalEmail)) {
    return { ok: false, error: 'Check the email address' };
  }

  if (cleanBsb && !/^\d{6}$/.test(cleanBsb)) {
    return { ok: false, error: 'BSB must be 6 digits' };
  }
  if (cleanAcc && !/^\d{6,9}$/.test(cleanAcc)) {
    return { ok: false, error: 'Account number must be 6 to 9 digits' };
  }

  if (input.type === 'Client' || input.type === 'Contractor') {
    if (abnDigits && !ABN_RE.test(abnDigits)) {
      return { ok: false, error: 'ABN must be 11 digits' };
    }
  }

  if (input.type === 'Contractor') {
    if (website.trim() && !WEBSITE_RE.test(website)) {
      return { ok: false, error: 'Website must be a valid URL or domain' };
    }
  }

  if (input.type === 'Employee') {
    const emp = input.employee || {};
    if (abnDigits && !TFN_RE.test(abnDigits)) {
      return { ok: false, error: 'TFN must be 8 or 9 digits' };
    }
    const empNo = (emp.employee_no || '').trim();
    if (empNo && !employeeIdCharsOk(empNo)) {
      return { ok: false, error: 'Employee Id must use letters and numbers' };
    }
    if (empNo && employeeIdTaken(db, empNo, input.id || -1)) {
      return { ok: false, error: 'Employee Id is already used' };
    }
    const hasPayroll =
      !!emp.role_item_id || !!emp.pay_type_item_id || Number(emp.rate_cents || 0) > 0;
    if (hasPayroll) {
      if (!emp.role_item_id) return { ok: false, error: 'Choose a role' };
      if (!emp.pay_type_item_id) return { ok: false, error: 'Choose a pay type' };
      if (!(Number(emp.rate_cents || 0) > 0)) return { ok: false, error: 'Enter the rate' };
    }
    if (
      isNegativeTypedValue(emp.rate_cents) ||
      isNegativeTypedValue(emp.default_hours) ||
      isNegativeTypedValue(emp.opening_ytd_gross_cents) ||
      isNegativeTypedValue(emp.opening_ytd_tax_cents) ||
      isNegativeTypedValue(emp.opening_ytd_super_cents)
    ) {
      return { ok: false, error: 'Rate, hours and opening balances must be 0 or more' };
    }
    for (const lo of input.leave_openings || []) {
      if (isNegativeTypedValue(lo.hours)) {
        return { ok: false, error: 'Opening leave hours must be 0 or more' };
      }
    }
  }

  // Persist cleaned identifiers
  input.abn = abnDigits;
  input.pay_bsb = cleanBsb;
  input.pay_account = cleanAcc;
  input.first_name = firstName;
  input.last_name = lastName;
  input.salutation = salutation;
  input.company = company;
  input.mobile = mobile;
  input.work_phone = workPhone;
  input.home_phone = homePhone;
  input.email = email;
  input.additional_email = additionalEmail;
  input.payee = payee;
  input.billing_address = billingAddress;
  input.website = website;

  const tx = db.transaction(() => {
    let contactId = input.id;
    let oldBusinessId: number | null = null;

    if (contactId) {
      const prev = db
        .prepare('SELECT business_id FROM contacts WHERE id = ?')
        .get(contactId) as { business_id: number } | undefined;
      oldBusinessId = prev ? prev.business_id : null;

      db.prepare(
        `UPDATE contacts SET
           business_id = ?, name = ?, first_name = ?, last_name = ?, salutation = ?,
           company = ?, mobile = ?, work_phone = ?, home_phone = ?, email = ?,
           additional_email = ?, abn = ?, billing_address = ?,
           gst_registered = ?, website = ?, trade_item_id = ?,
           bill_account = ?, bill_priority = ?, label_item_ids = ?, notes = ?,
           payee = ?, pay_bsb = ?, pay_account = ?
         WHERE id = ?`
      ).run(
        input.business_id,
        fullName,
        input.first_name || '',
        input.last_name || '',
        input.salutation || '',
        input.company || '',
        input.mobile || '',
        input.work_phone || '',
        input.home_phone || '',
        input.email || '',
        input.additional_email || '',
        input.abn || '',
        input.billing_address || '',
        input.gst_registered ?? 1,
        input.website || '',
        input.trade_item_id ?? null,
        input.bill_account || '',
        input.bill_priority || 'Normal',
        JSON.stringify(input.label_item_ids || []),
        input.notes || '',
        input.payee || '',
        input.pay_bsb || '',
        input.pay_account || '',
        contactId
      );

      // Section 8.9: Moving a contact to another business moves everything with it
      if (oldBusinessId !== null && oldBusinessId !== input.business_id) {
        const nb = input.business_id;
        db.prepare('UPDATE properties SET business_id = ? WHERE owner_contact_id = ?').run(
          nb,
          contactId
        );
        db.prepare(
          'UPDATE jobs SET business_id = ? WHERE client_id = ? OR assigned_contact_id = ?'
        ).run(nb, contactId, contactId);
        db.prepare(
          'UPDATE tasks SET business_id = ? WHERE contact_id = ? OR property_id IN (SELECT id FROM properties WHERE owner_contact_id = ?)'
        ).run(nb, contactId, contactId);
        db.prepare('UPDATE invoices SET business_id = ? WHERE client_id = ?').run(nb, contactId);
        db.prepare('UPDATE bills SET business_id = ? WHERE supplier_id = ?').run(nb, contactId);
        db.prepare('UPDATE transactions SET business_id = ? WHERE contact_id = ?').run(
          nb,
          contactId
        );
        db.prepare('UPDATE payslips SET business_id = ? WHERE employee_id = ?').run(nb, contactId);
      }
    } else {
      const folioCode = getNextFolioCode(input.type, db);
      const res = db
        .prepare(
          `INSERT INTO contacts
           (folio_code, business_id, type, name, first_name, last_name, salutation, company,
            mobile, work_phone, home_phone, email, additional_email, abn, billing_address,
            gst_registered, website, trade_item_id,
            bill_account, bill_priority, label_item_ids, notes, payee, pay_bsb, pay_account)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          folioCode,
          input.business_id,
          input.type,
          fullName,
          input.first_name || '',
          input.last_name || '',
          input.salutation || '',
          input.company || '',
          input.mobile || '',
          input.work_phone || '',
          input.home_phone || '',
          input.email || '',
          input.additional_email || '',
          input.abn || '',
          input.billing_address || '',
          input.gst_registered ?? 1,
          input.website || '',
          input.trade_item_id ?? null,
          input.bill_account || '',
          input.bill_priority || 'Normal',
          JSON.stringify(input.label_item_ids || []),
          input.notes || '',
          input.payee || '',
          input.pay_bsb || '',
          input.pay_account || ''
        );
      contactId = Number(res.lastInsertRowid);
    }

    // Employee profile + leave openings
    if (input.type === 'Employee' && input.employee) {
      const emp = input.employee;
      let newBasis = 'Hourly';
      if (emp.pay_type_item_id) {
        const ptRow = db
          .prepare('SELECT meta_json FROM list_items WHERE id = ?')
          .get(emp.pay_type_item_id) as { meta_json: string } | undefined;
        newBasis = payTypeMeta(JSON.parse(ptRow?.meta_json || '{}')).basis || 'Hourly';
      }
      if (contactId) {
        const prev = db
          .prepare(
            'SELECT pay_type_item_id, rate_cents, rate_for_basis FROM employee_profiles WHERE contact_id = ?'
          )
          .get(contactId) as
          | { pay_type_item_id: number | null; rate_cents: number; rate_for_basis: string }
          | undefined;
        if (prev && emp.pay_type_item_id !== prev.pay_type_item_id) {
          let oldBasis = prev.rate_for_basis || '';
          if (!oldBasis && prev.pay_type_item_id) {
            const oldPt = db
              .prepare('SELECT meta_json FROM list_items WHERE id = ?')
              .get(prev.pay_type_item_id) as { meta_json: string } | undefined;
            oldBasis = payTypeMeta(JSON.parse(oldPt?.meta_json || '{}')).basis || 'Hourly';
          }
          if (oldBasis && newBasis !== oldBasis) {
            if (Number(emp.rate_cents || 0) === Number(prev.rate_cents || 0)) {
              throw new Error('Re-enter the pay rate after changing pay basis');
            }
          }
        }
      }
      const typedNo = (emp.employee_no || '').trim();
      const autoNo = getNextEmployeeNo(db);
      const empNo = typedNo || autoNo;
      if (employeeIdTaken(db, empNo, contactId)) {
        throw new Error('Employee Id is already used');
      }
      const advanceCounter =
        !typedNo || (!input.id && employeeIdKey(typedNo) === employeeIdKey(autoNo));
      db.prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, role_item_id, pay_type_item_id, rate_cents, rate_for_basis, default_hours,
          start_date, end_date, address1, address2, opening_date,
          opening_ytd_gross_cents, opening_ytd_tax_cents, opening_ytd_super_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(contact_id) DO UPDATE SET
           employee_no = excluded.employee_no,
           role_item_id = excluded.role_item_id,
           pay_type_item_id = excluded.pay_type_item_id,
           rate_cents = excluded.rate_cents,
           rate_for_basis = excluded.rate_for_basis,
           default_hours = excluded.default_hours,
           start_date = excluded.start_date,
           end_date = excluded.end_date,
           address1 = excluded.address1,
           address2 = excluded.address2,
           opening_date = excluded.opening_date,
           opening_ytd_gross_cents = excluded.opening_ytd_gross_cents,
           opening_ytd_tax_cents = excluded.opening_ytd_tax_cents,
           opening_ytd_super_cents = excluded.opening_ytd_super_cents`
      ).run(
        contactId,
        empNo,
        emp.role_item_id ?? null,
        emp.pay_type_item_id ?? null,
        Number(emp.rate_cents || 0),
        newBasis,
        Number(emp.default_hours || 0),
        emp.start_date || getTodayISO(),
        emp.end_date || '',
        emp.address1 || '',
        emp.address2 || '',
        emp.opening_date || emp.start_date || getTodayISO(),
        Number(emp.opening_ytd_gross_cents || 0),
        Number(emp.opening_ytd_tax_cents || 0),
        Number(emp.opening_ytd_super_cents || 0)
      );
      if (advanceCounter) advanceNextEmployeeId(db, empNo);

      if (input.leave_openings) {
        const upLo = db.prepare(
          `INSERT INTO leave_openings (employee_id, leave_type_item_id, hours)
           VALUES (?, ?, ?)
           ON CONFLICT(employee_id, leave_type_item_id) DO UPDATE SET hours = excluded.hours`
        );
        for (const lo of input.leave_openings) {
          upLo.run(contactId, lo.leave_type_item_id, Number(lo.hours || 0));
        }
      }
    }

    // Documents (employees & contractors)
    if (input.documents !== undefined) {
      db.prepare('DELETE FROM contact_documents WHERE contact_id = ?').run(contactId);
      const insDoc = db.prepare(
        `INSERT INTO contact_documents (contact_id, doc_type_item_id, reference, issued, expires, file_path)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const doc of input.documents) {
        if (!doc.doc_type_item_id) continue;
        insDoc.run(
          contactId,
          doc.doc_type_item_id,
          doc.reference || '',
          doc.issued || '',
          doc.expires || '',
          doc.file_path || null
        );
      }
    }

    // Client properties added/updated inline
    if (input.type === 'Client' && input.properties) {
      for (const p of input.properties) {
        if (!p.address.trim()) continue;
        if (p.id) {
          db.prepare(
            'UPDATE properties SET business_id = ?, address = ?, building_name = ?, notes = ? WHERE id = ?'
          ).run(input.business_id, p.address.trim(), p.building_name || '', p.notes || '', p.id);
        } else {
          db.prepare(
            'INSERT INTO properties (business_id, owner_contact_id, address, building_name, notes) VALUES (?, ?, ?, ?, ?)'
          ).run(
            input.business_id,
            contactId,
            p.address.trim(),
            p.building_name || '',
            p.notes || ''
          );
        }
      }
    }

    addAudit(`Admin saved contact ${fullName}`, input.business_id, db);
    return contactId;
  });

  try {
    const savedId = tx();
    return { ok: true, contact: getContact(savedId, db)! };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'Employee Id is already used') return { ok: false, error: message };
    throw err;
  }
}

function countLinked(db: Database.Database, sql: string, ...ids: number[]): number {
  return (db.prepare(sql).get(...ids) as { n: number }).n;
}

function linkedRecordSummary(id: number, db: Database.Database): string[] {
  const parts: Array<[number, string, string]> = [
    [countLinked(db, 'SELECT COUNT(*) AS n FROM properties WHERE owner_contact_id = ?', id), 'property', 'properties'],
    [
      countLinked(db, 'SELECT COUNT(*) AS n FROM jobs WHERE client_id = ? OR assigned_contact_id = ?', id, id),
      'job',
      'jobs',
    ],
    [
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM tasks
             WHERE kind = 'task' AND (contact_id = ? OR assignee_contact_id = ?)`
          )
          .get(id, id) as { n: number }
      ).n,
      'task',
      'tasks',
    ],
    [
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM tasks
             WHERE kind = 'inspection' AND (contact_id = ? OR assignee_contact_id = ?)`
          )
          .get(id, id) as { n: number }
      ).n,
      'inspection',
      'inspections',
    ],
    [countLinked(db, 'SELECT COUNT(*) AS n FROM invoices WHERE client_id = ?', id), 'invoice', 'invoices'],
    [
      countLinked(db, 'SELECT COUNT(*) AS n FROM repeating_invoices WHERE client_id = ?', id),
      'repeating invoice',
      'repeating invoices',
    ],
    [countLinked(db, 'SELECT COUNT(*) AS n FROM bills WHERE supplier_id = ?', id), 'bill', 'bills'],
    [
      countLinked(
        db,
        `SELECT COUNT(*) AS n FROM transactions WHERE contact_id = ? AND type IN ('Receipt', 'Payment')`,
        id
      ),
      'payment',
      'payments',
    ],
    [
      countLinked(
        db,
        `SELECT COUNT(*) AS n FROM transactions WHERE contact_id = ? AND type NOT IN ('Receipt', 'Payment')`,
        id
      ),
      'transaction',
      'transactions',
    ],
    [countLinked(db, 'SELECT COUNT(*) AS n FROM contact_documents WHERE contact_id = ?', id), 'document', 'documents'],
    [
      countLinked(db, 'SELECT COUNT(*) AS n FROM contact_attachments WHERE contact_id = ?', id),
      'attachment',
      'attachments',
    ],
  ];
  return parts
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
}

export function deleteClientPermanently(
  id: number,
  confirmName?: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; needsConfirm?: boolean } {
  const run = db.transaction(() => {
    const contact = db
      .prepare('SELECT id, name, type, business_id FROM contacts WHERE id = ?')
      .get(id) as { id: number; name: string; type: string; business_id: number } | undefined;
    if (!contact || contact.type !== 'Client') {
      return { ok: false, error: 'Customer not found' };
    }
    const linked = linkedRecordSummary(id, db);
    if (linked.length) {
      return {
        ok: false,
        error: `This customer cannot be deleted because they have records: ${linked.join(', ')}.`,
      };
    }
    const balance = computeContactBalanceCents(id, 'Client', db);
    if (balance !== 0) {
      return { ok: false, error: 'This customer cannot be deleted because the balance is not zero.' };
    }
    const auditLinks = countLinked(db, 'SELECT COUNT(*) AS n FROM audit_log WHERE contact_id = ?', id);
    if (auditLinks > 0) {
      return {
        ok: false,
        error: 'This customer cannot be deleted because they have records: audit history.',
      };
    }
    if (String(confirmName || '').trim() !== contact.name) {
      return { ok: false, needsConfirm: true, error: "Type the customer's name to confirm" };
    }
    db.prepare('DELETE FROM contacts WHERE id = ? AND type = ?').run(id, 'Client');
    addAudit(`Admin deleted customer ${contact.name}`, contact.business_id, db);
    return { ok: true };
  });
  return run.immediate();
}

export function archiveContact(
  id: number,
  archived = true,
  db: Database.Database = getDb()
): { ok: boolean } {
  const c = db.prepare('SELECT name, business_id FROM contacts WHERE id = ?').get(id) as
    | { name: string; business_id: number }
    | undefined;
  db.prepare('UPDATE contacts SET archived = ? WHERE id = ?').run(archived ? 1 : 0, id);
  if (c) {
    addAudit(`Admin ${archived ? 'archived' : 'unarchived'} contact ${c.name}`, c.business_id, db);
  }
  return { ok: true };
}

export function addContactAttachment(
  contactId: number,
  fileName: string,
  fileBytes: Uint8Array,
  db: Database.Database = getDb()
): { id: number; file_name: string; file_path: string } {
  const dir = path.join(getSubFilesDir('attachments'), 'contacts', String(contactId));
  fs.mkdirSync(dir, { recursive: true });
  const safeName = path.basename(fileName);
  const stored = `${Date.now()}-${safeName}`;
  const fullPath = path.join(dir, stored);
  fs.writeFileSync(fullPath, Buffer.from(fileBytes));
  const res = db
    .prepare('INSERT INTO contact_attachments (contact_id, file_name, file_path) VALUES (?, ?, ?)')
    .run(contactId, safeName, fullPath);
  return { id: Number(res.lastInsertRowid), file_name: safeName, file_path: fullPath };
}

export function listContactAttachments(
  contactId: number,
  db: Database.Database = getDb()
): Array<{ id: number; file_name: string; file_path: string; created_at: string }> {
  return db
    .prepare('SELECT id, file_name, file_path, created_at FROM contact_attachments WHERE contact_id = ? ORDER BY id DESC')
    .all(contactId) as Array<{ id: number; file_name: string; file_path: string; created_at: string }>;
}

export function listProperties(businessId: number, db: Database.Database = getDb()): Property[] {
  return db
    .prepare(
      `SELECT p.*, c.name AS owner_name,
              COALESCE(NULLIF(c.mobile, ''), NULLIF(c.work_phone, ''), NULLIF(c.home_phone, ''), '') AS owner_phone
       FROM properties p
       LEFT JOIN contacts c ON c.id = p.owner_contact_id
       WHERE p.business_id = ?
       ORDER BY p.id ASC`
    )
    .all(businessId) as Property[];
}

export function saveProperty(
  input: Partial<Property> & { business_id: number; owner_contact_id: number; address: string },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; property?: Property } {
  const address = (input.address || '').trim();
  if (!address) return { ok: false, error: 'Type the property address' };
  if (!input.owner_contact_id) return { ok: false, error: 'Choose an owner (client)' };
  const owner = db
    .prepare(
      `SELECT id FROM contacts WHERE id = ? AND business_id = ? AND type = 'Client' AND archived = 0`
    )
    .get(input.owner_contact_id, input.business_id) as { id: number } | undefined;
  if (!owner) return { ok: false, error: 'Owner must be a client of this business' };

  if (input.id) {
    const existing = db
      .prepare('SELECT id FROM properties WHERE id = ? AND business_id = ?')
      .get(input.id, input.business_id) as { id: number } | undefined;
    if (!existing) return { ok: false, error: 'Property not found' };
    db.prepare(
      'UPDATE properties SET owner_contact_id = ?, address = ?, building_name = ?, notes = ? WHERE id = ?'
    ).run(
      input.owner_contact_id,
      address,
      input.building_name || '',
      input.notes || '',
      input.id
    );
    addAudit(`Admin updated property ${address}`, input.business_id, db);
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(input.id) as Property;
    return { ok: true, property };
  }
  const res = db
    .prepare(
      'INSERT INTO properties (business_id, owner_contact_id, address, building_name, notes) VALUES (?, ?, ?, ?, ?)'
    )
    .run(
      input.business_id,
      input.owner_contact_id,
      address,
      input.building_name || '',
      input.notes || ''
    );
  addAudit(`Admin added property ${address}`, input.business_id, db);
  const property = db
    .prepare('SELECT * FROM properties WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as Property;
  return { ok: true, property };
}

export function deleteProperty(
  id: number,
  businessId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const row = db
    .prepare('SELECT id, address FROM properties WHERE id = ? AND business_id = ?')
    .get(id, businessId) as { id: number; address: string } | undefined;
  if (!row) return { ok: false, error: 'Property not found' };

  const used =
    (
      db
        .prepare(
          `SELECT
             (SELECT COUNT(*) FROM jobs WHERE property_id = ?) +
             (SELECT COUNT(*) FROM invoices WHERE property_id = ?) +
             (SELECT COUNT(*) FROM bills WHERE property_id = ?) +
             (SELECT COUNT(*) FROM tasks WHERE property_id = ?) +
             (SELECT COUNT(*) FROM transactions WHERE property_id = ?) AS c`
        )
        .get(id, id, id, id, id) as { c: number }
    ).c > 0;
  if (used) {
    return {
      ok: false,
      error: 'This property is used on jobs, invoices, bills or tasks. It cannot be deleted.',
    };
  }
  db.prepare('DELETE FROM properties WHERE id = ?').run(id);
  addAudit(`Admin removed property ${row.address}`, businessId, db);
  return { ok: true };
}

export function getContactFolio(
  contactId: number,
  db: Database.Database = getDb()
): {
  contact: Contact;
  rows: FolioRow[];
  summary: {
    opening_cents: number;
    money_in_cents: number;
    money_out_cents: number;
    payments_pending_cents: number;
    uncleared_cents: number;
    balance_cents: number;
  };
} | null {
  const contact = getContact(contactId, db);
  if (!contact) return null;

  const raw: Array<Omit<FolioRow, 'audit_no'>> = [];

  if (contact.type === 'Client') {
    const invs = db
      .prepare(
        `SELECT i.*, p.address AS property_address,
                (SELECT description FROM invoice_lines WHERE invoice_id = i.id ORDER BY id ASC LIMIT 1) AS first_line
         FROM invoices i
         LEFT JOIN properties p ON p.id = i.property_id
         WHERE i.client_id = ? AND i.is_draft = 0`
      )
      .all(contactId) as Array<{
      number: string;
      issue_date: string;
      paid_date: string | null;
      total_cents: number;
      property_address: string | null;
      first_line: string | null;
      id: number;
      amount_paid_cents: number;
    }>;

    for (const inv of invs) {
      const shortProp = inv.property_address ? inv.property_address.split(',')[0] : '–';
      const fullyPaid = invoiceIsFullyPaid(inv);
      raw.push({
        date: inv.issue_date,
        ref: inv.number,
        type: 'Invoice',
        property: shortProp,
        summary: inv.first_line || `Invoice ${inv.number}`,
        debit_cents: inv.total_cents,
        credit_cents: 0,
        paid_date: inv.paid_date,
        status: fullyPaid ? 'Paid' : 'Pending',
      });
      const receipts = db
        .prepare(
          `SELECT date, amount_cents, summary
           FROM transactions
           WHERE invoice_id = ? AND type = 'Receipt' AND voided_at IS NULL
           ORDER BY date ASC, audit_no ASC`
        )
        .all(inv.id) as Array<{ date: string; amount_cents: number; summary: string }>;
      if (receipts.length) {
        for (const rec of receipts) {
          raw.push({
            date: rec.date,
            ref: inv.number,
            type: 'Receipt',
            property: shortProp,
            summary: rec.summary || `Invoice ${inv.number} paid`,
            debit_cents: 0,
            credit_cents: rec.amount_cents,
            paid_date: rec.date,
            status: null,
          });
        }
      } else if (fullyPaid && inv.paid_date) {
        raw.push({
          date: inv.paid_date,
          ref: inv.number,
          type: 'Receipt',
          property: shortProp,
          summary: `Invoice ${inv.number} paid`,
          debit_cents: 0,
          credit_cents: inv.total_cents,
          paid_date: inv.paid_date,
          status: null,
        });
      }
    }
  } else if (contact.type === 'Contractor') {
    const bills = db
      .prepare(
        `SELECT b.*, p.address AS property_address
         FROM bills b
         LEFT JOIN properties p ON p.id = b.property_id
         WHERE b.supplier_id = ? AND b.voided_at IS NULL`
      )
      .all(contactId) as Array<{
      bill_no: number;
      created_date: string;
      paid_date: string | null;
      details: string;
      total_cents: number;
      property_address: string | null;
    }>;

    for (const b of bills) {
      const shortProp = b.property_address ? b.property_address.split(',')[0] : '–';
      raw.push({
        date: b.created_date,
        ref: String(b.bill_no),
        type: 'Bill',
        property: shortProp,
        summary: b.details,
        debit_cents: b.total_cents,
        credit_cents: 0,
        paid_date: b.paid_date,
        status: b.paid_date ? 'Paid' : 'Pending',
      });
      if (b.paid_date) {
        raw.push({
          date: b.paid_date,
          ref: String(b.bill_no),
          type: 'Payment',
          property: shortProp,
          summary: `Bill #${b.bill_no} paid`,
          debit_cents: 0,
          credit_cents: b.total_cents,
          paid_date: b.paid_date,
          status: null,
        });
      }
    }
  } else if (contact.type === 'Employee') {
    const slips = db
      .prepare('SELECT * FROM payslips WHERE employee_id = ? ORDER BY period_end ASC')
      .all(contactId) as Array<{
      id: number;
      period_start: string;
      period_end: string;
      date_paid: string;
      net_cents: number;
    }>;
    for (const s of slips) {
      raw.push({
        date: s.period_end,
        ref: `PR-${s.id}`,
        type: 'Pay run',
        property: '',
        summary: `Pay run ${s.period_start} to ${s.period_end}`,
        debit_cents: s.net_cents,
        credit_cents: 0,
        paid_date: s.date_paid,
        status: null,
      });
      raw.push({
        date: s.date_paid,
        ref: `PR-${s.id}`,
        type: 'Payment',
        property: '',
        summary: 'Paid',
        debit_cents: 0,
        credit_cents: s.net_cents,
        paid_date: s.date_paid,
        status: null,
      });
    }
  }

  raw.sort((a, b) => a.date.localeCompare(b.date));
  const rows: FolioRow[] = raw.map((r, idx) => ({
    audit_no: `#${1400 + idx}`,
    ...r,
  }));

  const debits = rows.reduce((s, r) => s + r.debit_cents, 0);
  const credits = rows.reduce((s, r) => s + r.credit_cents, 0);

  return {
    contact,
    rows,
    summary: {
      opening_cents: 0,
      money_in_cents: contact.type === 'Client' ? credits : 0,
      money_out_cents: contact.type === 'Client' ? 0 : credits,
      payments_pending_cents: debits - credits,
      uncleared_cents: 0,
      balance_cents: debits - credits,
    },
  };
}

export function computeEmployeeLeaveBalances(
  employeeId: number,
  db: Database.Database = getDb(),
  opts?: { excludePayslipIds?: number[] }
): Array<{
  leave_type_item_id: number;
  name: string;
  leave_type_name: string;
  balance_hours: number;
  hours: number;
}> {
  const leaveTypes = listItemsByKey('leave_types', true, db);
  const openings = db
    .prepare('SELECT leave_type_item_id, hours FROM leave_openings WHERE employee_id = ?')
    .all(employeeId) as Array<{ leave_type_item_id: number; hours: number }>;
  const openMap = new Map(openings.map((o) => [o.leave_type_item_id, o.hours]));

  const exclude = new Set((opts?.excludePayslipIds || []).filter((id) => id > 0));
  const slips = (
    exclude.size
      ? db.prepare(
          `SELECT id, leave_json FROM payslips WHERE employee_id = ? AND id NOT IN (${[...exclude].map(() => '?').join(',')})`
        )
      : db.prepare('SELECT id, leave_json FROM payslips WHERE employee_id = ?')
  ).all(...(exclude.size ? [employeeId, ...exclude] : [employeeId])) as Array<{
    leave_json: string;
  }>;

  const accruedMap = new Map<number, number>();
  const takenMap = new Map<number, number>();
  for (const s of slips) {
    try {
      const arr = JSON.parse(s.leave_json || '[]') as Array<{
        leave_type_item_id: number;
        accrued: number;
        taken: number;
      }>;
      for (const row of arr) {
        accruedMap.set(
          row.leave_type_item_id,
          (accruedMap.get(row.leave_type_item_id) || 0) + Number(row.accrued || 0)
        );
        takenMap.set(
          row.leave_type_item_id,
          (takenMap.get(row.leave_type_item_id) || 0) + Number(row.taken || 0)
        );
      }
    } catch {
      // ignore
    }
  }

  const out: Array<{
    leave_type_item_id: number;
    name: string;
    leave_type_name: string;
    balance_hours: number;
    hours: number;
  }> = [];
  for (const lt of leaveTypes) {
    const meta = lt.meta || {};
    if (!meta.has_balance) continue;
    const opening = openMap.get(lt.id) || 0;
    const accrued = accruedMap.get(lt.id) || 0;
    const taken = takenMap.get(lt.id) || 0;
    const balance = Number((opening + accrued - taken).toFixed(2));
    out.push({
      leave_type_item_id: lt.id,
      name: lt.name,
      leave_type_name: lt.name,
      balance_hours: balance,
      hours: balance,
    });
  }
  return out;
}

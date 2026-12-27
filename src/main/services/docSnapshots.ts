import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getSubFilesDir } from '../db';
import { getBusiness } from './businesses';
import { getAllSettings } from './settings';
import { getContact } from './contacts';

export type DocSnapshot = {
  business: {
    name: string;
    legal_name: string;
    abn: string;
    address: string;
    phone: string;
    email: string;
    logo_path: string | null;
    logo_hash: string | null;
    logo_snapshot_path: string | null;
    bank_account_name: string;
    bank_name: string;
    bsb: string;
    account_no: string;
  };
  settings: {
    payment_instructions: string;
    show_gst_on_docs: boolean;
    show_job_no_on_invoices: boolean;
    gst_pct: number;
  };
  party: Record<string, string | null>;
  property: { address: string | null; building_name: string | null };
  gst_text: string;
  captured_at: string;
  /** New payslips hide empty super fund and member lines. Older snapshots omit this. */
  hide_empty_super?: boolean;
};

function fileSha256(absPath: string): string | null {
  try {
    if (!absPath || !fs.existsSync(absPath)) return null;
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(absPath));
    return hash.digest('hex');
  } catch {
    return null;
  }
}

function copyLogoSnapshot(
  businessId: number,
  logoPath: string | null,
  kind: string,
  docKey: string
): { path: string | null; hash: string | null } {
  if (!logoPath) return { path: null, hash: null };
  const abs = path.isAbsolute(logoPath)
    ? logoPath
    : path.join(getSubFilesDir('logos'), path.basename(logoPath));
  const hash = fileSha256(abs);
  if (!hash || !fs.existsSync(abs)) return { path: null, hash: null };
  const dir = path.join(getSubFilesDir('logos'), 'snapshots', String(businessId));
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${kind}-${docKey}-${hash.slice(0, 12)}${path.extname(abs)}`);
  if (!fs.existsSync(dest)) fs.copyFileSync(abs, dest);
  return { path: dest, hash };
}

export function buildInvoiceSnapshot(
  invoiceId: number,
  businessId: number,
  db: Database.Database
): DocSnapshot {
  const biz = getBusiness(businessId, db)!;
  const settings = getAllSettings(db);
  const inv = db
    .prepare(
      `SELECT i.*, c.name AS client_name, c.first_name, c.last_name, c.billing_address, c.company, c.mobile,
              p.address AS property_address, p.building_name
       FROM invoices i
       JOIN contacts c ON c.id = i.client_id
       LEFT JOIN properties p ON p.id = i.property_id
       WHERE i.id = ?`
    )
    .get(invoiceId) as Record<string, unknown>;
  const logo = copyLogoSnapshot(businessId, biz.logo_path, 'inv', String(inv.number));
  const gstText =
    Number(inv.gst_cents) > 0 && settings.show_gst_on_docs
      ? inv.price_mode === 'inclusive'
        ? `Includes GST %${settings.gst_pct}`
        : `GST %${settings.gst_pct}`
      : Number(inv.gst_cents) === 0
        ? 'Excludes taxes'
        : '';
  return {
    business: {
      name: biz.name,
      legal_name: biz.legal_name,
      abn: biz.abn,
      address: biz.address,
      phone: biz.phone || '',
      email: biz.email || '',
      logo_path: biz.logo_path,
      logo_hash: logo.hash,
      logo_snapshot_path: logo.path,
      bank_account_name: biz.bank_account_name,
      bank_name: biz.bank_name,
      bsb: biz.bsb,
      account_no: biz.account_no,
    },
    settings: {
      payment_instructions: String(settings.payment_instructions || ''),
      show_gst_on_docs: Boolean(settings.show_gst_on_docs),
      show_job_no_on_invoices: Boolean(settings.show_job_no_on_invoices),
      gst_pct: Number(settings.gst_pct) || 10,
    },
    party: {
      name: String(inv.client_name || ''),
      first_name: String(inv.first_name || ''),
      last_name: String(inv.last_name || ''),
      billing_address: String(inv.billing_address || ''),
      company: String(inv.company || ''),
      mobile: String(inv.mobile || ''),
      contact_mode: String(inv.contact_mode || 'Owner'),
    },
    property: {
      address: (inv.property_address as string) || null,
      building_name: (inv.building_name as string) || null,
    },
    gst_text: gstText,
    captured_at: new Date().toISOString(),
  };
}

export function buildBillSnapshot(billNo: number, db: Database.Database): DocSnapshot {
  const b = db
    .prepare(
      `SELECT b.*, c.name AS supplier_name, c.billing_address,
              p.address AS property_address, p.building_name
       FROM bills b
       JOIN contacts c ON c.id = b.supplier_id
       LEFT JOIN properties p ON p.id = b.property_id
       WHERE b.bill_no = ?`
    )
    .get(billNo) as Record<string, unknown>;
  const businessId = Number(b.business_id);
  const biz = getBusiness(businessId, db)!;
  const settings = getAllSettings(db);
  const logo = copyLogoSnapshot(businessId, biz.logo_path, 'bill', String(billNo));
  return {
    business: {
      name: biz.name,
      legal_name: biz.legal_name,
      abn: biz.abn,
      address: biz.address,
      phone: biz.phone || '',
      email: biz.email || '',
      logo_path: biz.logo_path,
      logo_hash: logo.hash,
      logo_snapshot_path: logo.path,
      bank_account_name: biz.bank_account_name,
      bank_name: biz.bank_name,
      bsb: biz.bsb,
      account_no: biz.account_no,
    },
    settings: {
      payment_instructions: String(settings.payment_instructions || ''),
      show_gst_on_docs: Boolean(settings.show_gst_on_docs),
      show_job_no_on_invoices: Boolean(settings.show_job_no_on_invoices),
      gst_pct: Number(settings.gst_pct) || 10,
    },
    party: {
      name: String(b.supplier_name || ''),
      billing_address: String(b.billing_address || ''),
    },
    property: {
      address: (b.property_address as string) || null,
      building_name: (b.building_name as string) || null,
    },
    gst_text: '',
    captured_at: new Date().toISOString(),
  };
}

function payslipHourlyRateCents(payslip: Record<string, unknown>): number {
  try {
    const lines = JSON.parse(String(payslip.lines_json || '[]')) as Array<{ rate_cents?: number }>;
    return Number(lines[0]?.rate_cents || 0);
  } catch {
    return 0;
  }
}

export function buildPayslipSnapshot(
  payslipId: number,
  db: Database.Database
): DocSnapshot {
  const p = db
    .prepare(`SELECT * FROM payslips WHERE id = ?`)
    .get(payslipId) as Record<string, unknown>;
  const businessId = Number(p.business_id);
  const biz = getBusiness(businessId, db)!;
  const settings = getAllSettings(db);
  const emp = getContact(Number(p.employee_id), db);
  const logo = copyLogoSnapshot(businessId, biz.logo_path, 'pay', String(payslipId));
  return {
    business: {
      name: biz.name,
      legal_name: biz.legal_name,
      abn: biz.abn,
      address: biz.address,
      phone: biz.phone || '',
      email: biz.email || '',
      logo_path: biz.logo_path,
      logo_hash: logo.hash,
      logo_snapshot_path: logo.path,
      bank_account_name: biz.bank_account_name,
      bank_name: biz.bank_name,
      bsb: biz.bsb,
      account_no: biz.account_no,
    },
    settings: {
      payment_instructions: String(settings.payment_instructions || ''),
      show_gst_on_docs: Boolean(settings.show_gst_on_docs),
      show_job_no_on_invoices: Boolean(settings.show_job_no_on_invoices),
      gst_pct: Number(settings.gst_pct) || 10,
    },
    party: {
      name: emp?.name || '',
      role: emp?.employee?.role_name || '',
      address: emp?.billing_address || '',
      super_fund: emp?.employee?.super_fund || '',
      member_number: emp?.employee?.super_member_no || '',
      bsb: emp?.pay_bsb || '',
      account: emp?.pay_account || '',
      pay_type_basis: emp?.employee?.pay_type_basis === 'Salary' ? 'Salary' : 'Hourly',
      pay_rate_cents: String(
        emp?.employee?.pay_type_basis === 'Salary'
          ? emp.employee.rate_cents || 0
          : payslipHourlyRateCents(p)
      ),
    },
    property: { address: null, building_name: null },
    gst_text: '',
    captured_at: new Date().toISOString(),
    hide_empty_super: true,
  };
}

export function writeDocSnapshot(
  table: 'invoices' | 'bills' | 'payslips',
  idCol: string,
  id: number | string,
  snapshot: DocSnapshot,
  db: Database.Database
): void {
  db.prepare(`UPDATE ${table} SET doc_snapshot_json = ? WHERE ${idCol} = ?`).run(
    JSON.stringify(snapshot),
    id
  );
}

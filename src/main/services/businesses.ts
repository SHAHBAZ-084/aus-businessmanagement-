import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getSubFilesDir } from '../db';
import { Business } from '../../shared/types';
import { BUSINESS_COLOUR_NAMES } from '../../shared/constants';
import { addAudit } from './audit';
import { seedDefaultAccountsForBusiness, seedDefaultTemplates } from '../../seed/defaults';

function loadLogoDataUrl(logoPath: string | null): string | null {
  if (!logoPath) return null;
  try {
    const abs = path.isAbsolute(logoPath)
      ? logoPath
      : path.join(getSubFilesDir('logos'), path.basename(logoPath));
    if (!fs.existsSync(abs)) return null;
    const ext = path.extname(abs).toLowerCase();
    const mime =
      ext === '.svg'
        ? 'image/svg+xml'
        : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : 'image/png';
    const b64 = fs.readFileSync(abs).toString('base64');
    return `data:${mime};base64,${b64}`;
  } catch {
    return null;
  }
}

export function listBusinesses(db: Database.Database = getDb()): Business[] {
  const rows = db
    .prepare(
      `SELECT b.*,
        (SELECT COUNT(*) FROM contacts c WHERE c.business_id = b.id AND c.type = 'Employee' AND c.archived = 0) AS staff_count,
        (SELECT COUNT(*) FROM contacts c WHERE c.business_id = b.id AND c.type = 'Client' AND c.archived = 0) AS client_count
       FROM businesses b
       ORDER BY b.sort ASC, b.id ASC`
    )
    .all() as Business[];
  return rows.map((b) => ({
    ...b,
    logo_data_url: loadLogoDataUrl(b.logo_path),
  }));
}

export function getBusiness(id: number, db: Database.Database = getDb()): Business | null {
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Business | undefined;
  if (!row) return null;
  return { ...row, logo_data_url: loadLogoDataUrl(row.logo_path) };
}

export function saveBusiness(
  input: Partial<Business> & { id?: number },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; business?: Business } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type the business name' };

  const legalName = (input.legal_name || '').trim() || name;

  if (input.id) {
    db.prepare(
      `UPDATE businesses
       SET name = ?, legal_name = ?, abn = ?, address = ?, phone = ?, email = ?, licence_no = ?,
           bank_account_name = ?, bank_name = ?, bsb = ?, account_no = ?,
           eft_enabled = ?, color_name = ?
       WHERE id = ?`
    ).run(
      name,
      legalName,
      input.abn ?? '',
      input.address ?? '',
      input.phone ?? '',
      input.email ?? '',
      input.licence_no ?? '',
      input.bank_account_name ?? '',
      input.bank_name ?? '',
      input.bsb ?? '',
      input.account_no ?? '',
      input.eft_enabled ?? 1,
      input.color_name || 'Blue',
      input.id
    );
    addAudit(`Admin edited business ${name}`, input.id, db);
    return { ok: true, business: getBusiness(input.id, db)! };
  }

  const count = (db.prepare('SELECT COUNT(*) as c FROM businesses').get() as { c: number }).c;
  const maxSortRow = db.prepare('SELECT COALESCE(MAX(sort), 0) as m FROM businesses').get() as {
    m: number;
  };
  const nextSort = maxSortRow.m + 1;
  const defaultColor = BUSINESS_COLOUR_NAMES[count % BUSINESS_COLOUR_NAMES.length];

  const tx = db.transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO businesses
         (name, legal_name, abn, address, phone, email, licence_no, bank_account_name, bank_name, bsb, account_no, eft_enabled, logo_path, color_name, next_invoice_no, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?)`
      )
      .run(
        name,
        legalName,
        input.abn ?? '',
        input.address ?? '',
        input.phone ?? '',
        input.email ?? '',
        input.licence_no ?? '',
        input.bank_account_name ?? '',
        input.bank_name ?? '',
        input.bsb ?? '',
        input.account_no ?? '',
        input.eft_enabled ?? 1,
        input.color_name || defaultColor,
        nextSort
      );
    const newId = Number(res.lastInsertRowid);

    // Copy all fees and chart accounts of the first business
    const firstBiz = db
      .prepare('SELECT id FROM businesses ORDER BY sort ASC, id ASC LIMIT 1')
      .get() as { id: number } | undefined;
    if (firstBiz && firstBiz.id !== newId) {
      db.prepare(
        `INSERT INTO fees (business_id, name, charging, type, value_cents, price_mode, account_name, active)
         SELECT ?, name, charging, type, value_cents, price_mode, account_name, active
         FROM fees WHERE business_id = ?`
      ).run(newId, firstBiz.id);

      const firstAccounts = db
        .prepare('SELECT COUNT(*) as c FROM chart_accounts WHERE business_id = ?')
        .get(firstBiz.id) as { c: number };
      if (firstAccounts.c > 0) {
        db.prepare(
          `INSERT INTO chart_accounts (business_id, number, name, type, tax_mode, category, hidden, system, description, mnemonic)
           SELECT ?, number, name, type, tax_mode, category, hidden, system, description, mnemonic
           FROM chart_accounts WHERE business_id = ?`
        ).run(newId, firstBiz.id);
      } else {
        seedDefaultAccountsForBusiness(db, newId);
      }
    } else {
      seedDefaultAccountsForBusiness(db, newId);
    }

    seedDefaultTemplates(db, newId);
    addAudit(`Admin added business ${name}`, newId, db);
    return newId;
  });

  const newId = tx();
  return { ok: true, business: getBusiness(newId, db)! };
}

export function setBusinessLogo(
  id: number,
  fileBytes: Uint8Array,
  fileName: string,
  db: Database.Database = getDb()
): Business | null {
  const logosDir = getSubFilesDir('logos');
  const ext = path.extname(fileName || '.png') || '.png';
  const storedName = `biz-${id}-${Date.now()}${ext}`;
  const fullPath = path.join(logosDir, storedName);
  fs.writeFileSync(fullPath, Buffer.from(fileBytes));

  const old = db.prepare('SELECT logo_path FROM businesses WHERE id = ?').get(id) as
    | { logo_path: string | null }
    | undefined;
  if (old?.logo_path && fs.existsSync(old.logo_path)) {
    try {
      fs.unlinkSync(old.logo_path);
    } catch {
      // ignore
    }
  }
  db.prepare('UPDATE businesses SET logo_path = ? WHERE id = ?').run(storedName, id);
  return getBusiness(id, db);
}

export function removeBusinessLogo(id: number, db: Database.Database = getDb()): Business | null {
  const old = db.prepare('SELECT logo_path FROM businesses WHERE id = ?').get(id) as
    | { logo_path: string | null }
    | undefined;
  if (old?.logo_path) {
    const abs = path.join(getSubFilesDir('logos'), path.basename(old.logo_path));
    if (fs.existsSync(abs)) {
      try {
        fs.unlinkSync(abs);
      } catch {
        // ignore
      }
    }
  }
  db.prepare('UPDATE businesses SET logo_path = NULL WHERE id = ?').run(id);
  return getBusiness(id, db);
}

export function deleteBusiness(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; code?: 'last_business' | 'in_use' } {
  const total = (db.prepare('SELECT COUNT(*) as c FROM businesses').get() as { c: number }).c;
  if (total <= 1) {
    return {
      ok: false,
      code: 'last_business',
      error: 'At least one business must stay in the system.',
    };
  }
  const biz = getBusiness(id, db);
  if (!biz) return { ok: false, error: 'Business not found' };

  const tables = ['contacts', 'properties', 'invoices', 'bills', 'jobs', 'tasks', 'transactions'];
  for (const tbl of tables) {
    const c = (
      db.prepare(`SELECT COUNT(*) as c FROM ${tbl} WHERE business_id = ?`).get(id) as {
        c: number;
      }
    ).c;
    if (c > 0) {
      return {
        ok: false,
        code: 'in_use',
        error: `${biz.name} still has contacts, jobs, invoices or bills. Move them to another business first (edit the contact and change the business), or keep this business.`,
      };
    }
  }

  const tx = db.transaction(() => {
    // Detach audit rows so empty businesses can be deleted (FK is nullable).
    db.prepare('UPDATE audit_log SET business_id = NULL WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM fees WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM chart_accounts WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM templates WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM pay_periods WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM preset_templates WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM dismissed_notifications WHERE business_id = ?').run(id);
    db.prepare('DELETE FROM businesses WHERE id = ?').run(id);
    addAudit(`Admin deleted business ${biz.name}`, null, db);
  });
  tx();

  return { ok: true };
}

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getSubFilesDir } from '../db';
import { ChartAccount, ChartAccountDescriptionPreset, Fee, TemplateRecord } from '../../shared/types';
import { getTodayISO } from '../../shared/calc';
import { addAudit } from './audit';
import { isNegativeTypedValue } from '../../shared/nonNegative';
import { normalizeAccountDescriptionPresets } from '../../shared/invoicePresets';

function feeSelectSql(): string {
  return `SELECT f.id, f.business_id, f.name, f.charging, f.type, f.value_cents, f.price_mode,
                 f.account_id, f.active,
                 COALESCE(ca.name, f.account_name, '') AS account_name
          FROM fees f
          LEFT JOIN chart_accounts ca ON ca.id = f.account_id`;
}

export function listFees(businessId: number, db: Database.Database = getDb()): Fee[] {
  return db
    .prepare(`${feeSelectSql()} WHERE f.business_id = ? ORDER BY f.id ASC`)
    .all(businessId) as Fee[];
}

function resolveFeeAccountId(
  businessId: number,
  accountId: number | null | undefined,
  accountName: string | undefined,
  db: Database.Database
): number | null {
  if (accountId != null) return Number(accountId);
  const n = (accountName || '').trim();
  if (!n) return null;
  const row = db
    .prepare(
      `SELECT id FROM chart_accounts WHERE business_id = ? AND name = ? LIMIT 1`
    )
    .get(businessId, n) as { id: number } | undefined;
  return row?.id ?? null;
}

export function saveFee(
  input: Partial<Fee> & { business_id: number; id?: number },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; fee?: Fee } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type a fee name' };
  if (isNegativeTypedValue(input.value_cents)) {
    return { ok: false, error: 'Value must be 0 or more' };
  }
  const valueCents = Math.round(Number(input.value_cents || 0));
  const accountId = resolveFeeAccountId(
    input.business_id,
    input.account_id,
    input.account_name,
    db
  );

  if (input.id) {
    const existing = db
      .prepare(`SELECT id, type, active, price_mode FROM fees WHERE id = ? AND business_id = ?`)
      .get(input.id, input.business_id) as
      | { id: number; type: string; active: number; price_mode: string }
      | undefined;
    if (!existing) return { ok: false, error: 'Fee not found' };
    db.prepare(
      `UPDATE fees SET name = ?, charging = ?, type = ?, value_cents = ?, price_mode = ?,
       account_name = '', account_id = ?, active = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      name,
      input.charging || 'Per hour',
      existing.type,
      valueCents,
      input.price_mode || existing.price_mode || 'inclusive',
      accountId,
      existing.active,
      input.id,
      input.business_id
    );
    addAudit(`Admin saved fee ${name}`, input.business_id, db);
    const fee = db.prepare(`${feeSelectSql()} WHERE f.id = ?`).get(input.id) as Fee;
    return { ok: true, fee };
  }

  const res = db
    .prepare(
      `INSERT INTO fees (business_id, name, charging, type, value_cents, price_mode, account_name, account_id, active)
       VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`
    )
    .run(
      input.business_id,
      name,
      input.charging || 'Per hour',
      'Manual',
      valueCents,
      input.price_mode || 'inclusive',
      accountId,
      1
    );
  const newId = Number(res.lastInsertRowid);
  addAudit(`Admin saved fee ${name}`, input.business_id, db);
  const fee = db.prepare(`${feeSelectSql()} WHERE f.id = ?`).get(newId) as Fee;
  return { ok: true, fee };
}

export function removeFee(
  id: number,
  businessId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const fee = db
    .prepare(`SELECT id, name FROM fees WHERE id = ? AND business_id = ?`)
    .get(id, businessId) as { id: number; name: string } | undefined;
  if (!fee) return { ok: false, error: 'Fee not found' };
  db.prepare(`DELETE FROM fees WHERE id = ? AND business_id = ?`).run(id, businessId);
  addAudit(`Admin removed fee ${fee.name}`, businessId, db);
  return { ok: true };
}

function descriptionsByAccount(
  businessId: number,
  db: Database.Database
): Map<number, ChartAccountDescriptionPreset[]> {
  const rows = db
    .prepare(
      `SELECT account_id, description, unit_price_cents
       FROM chart_account_descriptions
       WHERE business_id = ?
       ORDER BY sort ASC, id ASC`
    )
    .all(businessId) as Array<{
    account_id: number;
    description: string;
    unit_price_cents: number | null;
  }>;
  const map = new Map<number, ChartAccountDescriptionPreset[]>();
  for (const row of rows) {
    const list = map.get(row.account_id) || [];
    list.push({
      description: row.description,
      unit_price_cents: row.unit_price_cents == null ? null : Number(row.unit_price_cents),
    });
    map.set(row.account_id, list);
  }
  return map;
}

function replaceAccountDescriptions(
  businessId: number,
  accountId: number,
  presets: ChartAccountDescriptionPreset[],
  db: Database.Database
): void {
  db.prepare('DELETE FROM chart_account_descriptions WHERE account_id = ? AND business_id = ?').run(
    accountId,
    businessId
  );
  const insert = db.prepare(
    `INSERT INTO chart_account_descriptions (business_id, account_id, description, sort, unit_price_cents)
     VALUES (?, ?, ?, ?, ?)`
  );
  presets.forEach((preset, index) => {
    insert.run(
      businessId,
      accountId,
      preset.description,
      index,
      preset.unit_price_cents
    );
  });
}

export function listChartAccounts(
  businessId: number,
  db: Database.Database = getDb()
): ChartAccount[] {
  const rows = db
    .prepare('SELECT * FROM chart_accounts WHERE business_id = ? ORDER BY number ASC, id ASC')
    .all(businessId) as ChartAccount[];
  const presetMap = descriptionsByAccount(businessId, db);
  return rows.map((row) => {
    const description_presets = presetMap.get(row.id) || [];
    return {
      ...row,
      description_presets,
      descriptions: description_presets.map((p) => p.description),
    };
  });
}

export function saveChartAccount(
  input: Partial<ChartAccount> & {
    business_id: number;
    descriptions?: string[];
    description_presets?: ChartAccountDescriptionPreset[];
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; account?: ChartAccount } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type an account name' };
  let presetPayload: ChartAccountDescriptionPreset[] | null = null;
  if (input.description_presets !== undefined) {
    const normalized = normalizeAccountDescriptionPresets(input.description_presets);
    if (!normalized.ok) return { ok: false, error: normalized.error };
    presetPayload = normalized.presets;
  } else if (input.descriptions !== undefined) {
    const normalized = normalizeAccountDescriptionPresets(input.descriptions);
    if (!normalized.ok) return { ok: false, error: normalized.error };
    presetPayload = normalized.presets;
  }
  const number = Number(input.number || 0);
  const type = input.type || 'Expense';
  const taxMode = input.tax_mode || 'Inclusive';
  const category = input.category || '(none)';
  const hidden = input.hidden ? 1 : 0;
  const description = input.description || '';
  const mnemonicRaw = (input.mnemonic || '').trim().toUpperCase();
  const mnemonic = mnemonicRaw || null;

  if (mnemonic) {
    const clash = db
      .prepare(
        `SELECT id FROM chart_accounts
         WHERE business_id = ? AND mnemonic = ? AND id != ? LIMIT 1`
      )
      .get(input.business_id, mnemonic, input.id || 0) as { id: number } | undefined;
    if (clash) return { ok: false, error: 'That mnemonic is already used in this business' };
  }

  if (input.id) {
    const existing = db
      .prepare('SELECT id, system FROM chart_accounts WHERE id = ? AND business_id = ?')
      .get(input.id, input.business_id) as { id: number; system: number } | undefined;
    if (!existing) return { ok: false, error: 'Account not found' };
    const previous = db
      .prepare('SELECT name FROM chart_accounts WHERE id = ?')
      .get(input.id) as { name: string };
    db.prepare(
      `UPDATE chart_accounts
       SET number = ?, name = ?, type = ?, tax_mode = ?, category = ?, hidden = ?, description = ?, mnemonic = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      number,
      name,
      type,
      taxMode,
      category,
      hidden,
      description,
      mnemonic,
      input.id,
      input.business_id
    );
    if (previous?.name && previous.name !== name) {
      db.prepare(
        `UPDATE contacts SET bill_account = ? WHERE business_id = ? AND bill_account = ?`
      ).run(name, input.business_id, previous.name);
      db.prepare(
        `UPDATE bills SET chart_account = ?
         WHERE business_id = ? AND (chart_account_id = ? OR chart_account = ?)`
      ).run(name, input.business_id, input.id, previous.name);
    }
    if (presetPayload) replaceAccountDescriptions(input.business_id, input.id, presetPayload, db);
    addAudit(`Admin updated account ${name}`, input.business_id, db);
    const account = listChartAccounts(input.business_id, db).find((row) => row.id === input.id);
    return { ok: true, account };
  }

  const res = db
    .prepare(
      `INSERT INTO chart_accounts (business_id, number, name, type, tax_mode, category, hidden, system, description, mnemonic)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(input.business_id, number, name, type, taxMode, category, hidden, description, mnemonic);
  const newId = Number(res.lastInsertRowid);
  if (presetPayload) replaceAccountDescriptions(input.business_id, newId, presetPayload, db);
  addAudit(`Admin added account ${name}`, input.business_id, db);
  const account = listChartAccounts(input.business_id, db).find((row) => row.id === newId);
  return { ok: true, account };
}

export function removeChartAccounts(
  ids: number[],
  businessId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  if (!ids.length) return { ok: false, error: 'Tick accounts to remove' };
  const rows = db
    .prepare(
      `SELECT id, name, system FROM chart_accounts WHERE business_id = ? AND id IN (${ids
        .map(() => '?')
        .join(',')})`
    )
    .all(businessId, ...ids) as Array<{ id: number; name: string; system: number }>;

  if (rows.some((r) => r.system === 1)) {
    return { ok: false, error: 'System accounts cannot be removed' };
  }
  for (const row of rows) {
    const bill = db
      .prepare('SELECT bill_no FROM bills WHERE chart_account_id = ? LIMIT 1')
      .get(row.id) as { bill_no: number } | undefined;
    const fee = db
      .prepare('SELECT id FROM fees WHERE account_id = ? LIMIT 1')
      .get(row.id) as { id: number } | undefined;
    const contact = db
      .prepare('SELECT id FROM contacts WHERE business_id = ? AND bill_account = ? LIMIT 1')
      .get(businessId, row.name) as { id: number } | undefined;
    if (bill || fee || contact) {
      return {
        ok: false,
        error: `“${row.name}” is used by a saved contact, bill, or fee and cannot be deleted`,
      };
    }
  }
  const del = db.prepare('DELETE FROM chart_accounts WHERE id = ?');
  try {
    const tx = db.transaction(() => {
      for (const r of rows) {
        del.run(r.id);
        addAudit(`Admin removed account ${r.name}`, businessId, db);
      }
    });
    tx();
  } catch {
    return { ok: false, error: 'That account is used and cannot be deleted' };
  }
  return { ok: true };
}

export function listTemplates(
  businessId: number,
  db: Database.Database = getDb()
): TemplateRecord[] {
  return db
    .prepare('SELECT * FROM templates WHERE business_id = ? ORDER BY kind ASC, is_default DESC, id ASC')
    .all(businessId) as TemplateRecord[];
}

export function uploadTemplate(
  businessId: number,
  kind: 'invoice' | 'bill' | 'payslip',
  fileName: string,
  fileBytes: Uint8Array,
  customName?: string,
  db: Database.Database = getDb()
): { ok: boolean; template?: TemplateRecord; error?: string } {
  const dir = getSubFilesDir('templates');
  const safeBase = path.basename(fileName || `${kind}-template.html`);
  const storedName = `${businessId}-${kind}-${Date.now()}-${safeBase}`;
  const fullPath = path.join(dir, storedName);
  fs.writeFileSync(fullPath, Buffer.from(fileBytes));

  const today = getTodayISO();
  const displayName =
    (customName || '').trim() || safeBase.replace(/\.[^.]+$/, '') || `${kind} template`;

  if (kind === 'invoice' || kind === 'bill') {
    // Replace or update non-default active template or add new template
    const existing = db
      .prepare('SELECT id FROM templates WHERE business_id = ? AND kind = ? AND is_default = 0')
      .get(businessId, kind) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        'UPDATE templates SET name = ?, file_name = ?, file_path = ?, updated_on = ? WHERE id = ?'
      ).run(displayName, safeBase, storedName, today, existing.id);
      const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(businessId) as {
        name: string;
      };
      addAudit(`Admin uploaded a ${kind} template for ${biz?.name || ''}: ${safeBase}`, businessId, db);
      return {
        ok: true,
        template: db.prepare('SELECT * FROM templates WHERE id = ?').get(existing.id) as TemplateRecord,
      };
    }
  }

  const res = db
    .prepare(
      `INSERT INTO templates (business_id, kind, name, file_name, file_path, updated_on, is_default)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
    )
    .run(businessId, kind, displayName, safeBase, storedName, today);
  const newId = Number(res.lastInsertRowid);
  const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(businessId) as {
    name: string;
  };
  addAudit(`Admin uploaded a ${kind} template for ${biz?.name || ''}: ${safeBase}`, businessId, db);
  return {
    ok: true,
    template: db.prepare('SELECT * FROM templates WHERE id = ?').get(newId) as TemplateRecord,
  };
}

export function removeTemplate(id: number, db: Database.Database = getDb()): { ok: boolean; error?: string } {
  const row = db.prepare('SELECT * FROM templates WHERE id = ?').get(id) as
    | TemplateRecord
    | undefined;
  if (!row) return { ok: false, error: 'Template not found' };
  if (row.is_default) return { ok: false, error: 'Default template cannot be removed' };
  if (row.file_path) {
    const abs = path.join(getSubFilesDir('templates'), path.basename(row.file_path));
    if (fs.existsSync(abs)) {
      try {
        fs.unlinkSync(abs);
      } catch {
        // ignore
      }
    }
  }
  db.prepare('DELETE FROM templates WHERE id = ?').run(id);
  addAudit(`Admin removed template ${row.name}`, row.business_id, db);
  return { ok: true };
}

export function setNextInvoiceNumber(
  businessId: number,
  nextNo: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const n = Math.floor(Number(nextNo));
  if (!Number.isFinite(n) || n < 1) {
    return { ok: false, error: 'Enter a number above 0' };
  }
  db.prepare('UPDATE businesses SET next_invoice_no = ? WHERE id = ?').run(n, businessId);
  const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(businessId) as {
    name: string;
  };
  addAudit(`Admin set next invoice number for ${biz?.name || ''}`, businessId, db);
  return { ok: true };
}

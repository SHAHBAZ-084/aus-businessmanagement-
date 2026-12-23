import Database from 'better-sqlite3';
import { getDb } from '../db';
import { addDaysISO, getTodayISO } from '../../shared/calc';
import { addAudit } from './audit';
import { createInvoice } from './accounts';

export type RepeatingInvoice = {
  id: number;
  business_id: number;
  client_id: number;
  client_name?: string;
  description: string;
  amount_cents: number;
  next_date: string;
  every: 'Weekly' | 'Monthly';
  active: number;
};

function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  // Clamp day if month rolled (e.g. 31 Jan -> Feb)
  const last = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  const day = Math.min(d, last);
  const out = new Date(dt.getFullYear(), dt.getMonth(), day);
  const yy = out.getFullYear();
  const mm = String(out.getMonth() + 1).padStart(2, '0');
  const dd = String(out.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function advanceDate(from: string, every: 'Weekly' | 'Monthly'): string {
  return every === 'Weekly' ? addDaysISO(from, 7) : addMonthsISO(from, 1);
}

export function listRepeatingInvoices(
  businessId: number,
  db: Database.Database = getDb()
): RepeatingInvoice[] {
  return db
    .prepare(
      `SELECT r.*, c.name AS client_name
       FROM repeating_invoices r
       JOIN contacts c ON c.id = r.client_id
       WHERE r.business_id = ?
       ORDER BY r.active DESC, r.next_date ASC, r.id ASC`
    )
    .all(businessId) as RepeatingInvoice[];
}

export function saveRepeatingInvoice(
  input: {
    id?: number;
    business_id: number;
    client_id: number;
    description: string;
    amount_cents: number;
    next_date: string;
    every: 'Weekly' | 'Monthly';
    active?: boolean;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; row?: RepeatingInvoice } {
  const description = (input.description || '').trim();
  if (!input.client_id) return { ok: false, error: 'Choose a client' };
  if (!description) return { ok: false, error: 'Type a description' };
  if (!(input.amount_cents > 0)) return { ok: false, error: 'Enter an amount above 0' };
  if (!input.next_date) return { ok: false, error: 'Choose the next date' };
  if (input.every !== 'Weekly' && input.every !== 'Monthly') {
    return { ok: false, error: 'Choose Weekly or Monthly' };
  }

  if (input.id) {
    db.prepare(
      `UPDATE repeating_invoices
       SET client_id = ?, description = ?, amount_cents = ?, next_date = ?, every = ?, active = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      input.client_id,
      description,
      Math.round(input.amount_cents),
      input.next_date,
      input.every,
      input.active === false ? 0 : 1,
      input.id,
      input.business_id
    );
    addAudit(`Admin saved repeating invoice "${description}"`, input.business_id, db);
  } else {
    db.prepare(
      `INSERT INTO repeating_invoices
       (business_id, client_id, description, amount_cents, next_date, every, active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run(
      input.business_id,
      input.client_id,
      description,
      Math.round(input.amount_cents),
      input.next_date,
      input.every
    );
    addAudit(`Admin added repeating invoice "${description}"`, input.business_id, db);
  }

  const rows = listRepeatingInvoices(input.business_id, db);
  const row = input.id
    ? rows.find((r) => r.id === input.id)
    : rows[rows.length - 1];
  return { ok: true, row };
}

export function setRepeatingInvoiceActive(
  id: number,
  active: boolean,
  db: Database.Database = getDb()
): { ok: boolean } {
  const row = db
    .prepare('SELECT business_id, description FROM repeating_invoices WHERE id = ?')
    .get(id) as { business_id: number; description: string } | undefined;
  if (!row) return { ok: false };
  db.prepare('UPDATE repeating_invoices SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  addAudit(
    `Admin ${active ? 'activated' : 'paused'} repeating invoice "${row.description}"`,
    row.business_id,
    db
  );
  return { ok: true };
}

export function deleteRepeatingInvoice(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean } {
  const row = db
    .prepare('SELECT business_id, description FROM repeating_invoices WHERE id = ?')
    .get(id) as { business_id: number; description: string } | undefined;
  if (!row) return { ok: false };
  db.prepare('DELETE FROM repeating_invoices WHERE id = ?').run(id);
  addAudit(`Admin deleted repeating invoice "${row.description}"`, row.business_id, db);
  return { ok: true };
}

/**
 * Create draft invoices for every active repeating row due on or before today,
 * then advance next_date.
 */
export function generateDueRepeatingInvoices(
  businessId: number,
  db: Database.Database = getDb()
): { ok: boolean; created: number; error?: string } {
  const today = getTodayISO();
  const due = db
    .prepare(
      `SELECT * FROM repeating_invoices
       WHERE business_id = ? AND active = 1 AND next_date <= ?
       ORDER BY next_date ASC, id ASC`
    )
    .all(businessId, today) as RepeatingInvoice[];

  let created = 0;
  const tx = db.transaction(() => {
    for (const r of due) {
      // Safety: don't loop forever if next_date stuck
      let guard = 0;
      let next = r.next_date;
      while (next <= today && guard < 24) {
        const res = createInvoice(
          {
            business_id: businessId,
            client_id: r.client_id,
            reference: 'Recurring',
            issue_date: next,
            is_draft: true,
            allow_unset_due_date: true,
            lines: [
              {
                description: r.description,
                quantity: 1,
                unit_price_cents: r.amount_cents,
              },
            ],
          },
          db
        );
        if (!res.ok) {
          throw new Error(res.error || 'Could not create repeating invoice');
        }
        created++;
        next = advanceDate(next, r.every);
        guard++;
      }
      db.prepare('UPDATE repeating_invoices SET next_date = ? WHERE id = ?').run(next, r.id);
    }
  });

  try {
    tx.immediate();
  } catch (err) {
    return {
      ok: false,
      created: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (created > 0) {
    addAudit(`Admin generated ${created} repeating invoice(s)`, businessId, db);
  }
  return { ok: true, created };
}

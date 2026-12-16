import Database from 'better-sqlite3';
import { getDb } from '../main/db';

export type PagingSeedMarkers = {
  businessId: number;
  contactCount: number;
  clientCount: number;
  jobCount: number;
  payslipCount: number;
  auditCount: number;
  oldestContactFolio: string;
  newestContactFolio: string;
  oldestContactName: string;
  newestContactName: string;
  client201Folio: string;
  client201Name: string;
  oldestJobNo: number;
  newestJobNo: number;
  job201No: number;
  oldestPayslipId: number;
  newestPayslipId: number;
  oldestAuditText: string;
  newestAuditText: string;
  historyContactId: number;
  historyContactName: string;
  historyOldestText: string;
  historyNewestText: string;
};

/**
 * Seed large paging datasets for reachability e2e/unit proofs.
 * Idempotent marker: skips if `PAGING_SEED_V1` audit row already exists.
 */
export function seedPagingReachability(
  db: Database.Database = getDb()
): PagingSeedMarkers & { seeded: boolean } {
  const biz = db
    .prepare(`SELECT id FROM businesses ORDER BY sort ASC, id ASC LIMIT 1`)
    .get() as { id: number } | undefined;
  if (!biz) throw new Error('No business for paging seed');
  const businessId = biz.id;

  const already = db
    .prepare(`SELECT 1 AS ok FROM audit_log WHERE text = 'PAGING_SEED_V1' LIMIT 1`)
    .get() as { ok: number } | undefined;
  if (already) {
    return { ...readMarkers(db, businessId), seeded: false };
  }

  let anyClient = db
    .prepare(
      `SELECT id FROM contacts WHERE business_id = ? AND type = 'Client' ORDER BY id ASC LIMIT 1`
    )
    .get(businessId) as { id: number } | undefined;
  if (!anyClient) {
    const r = db
      .prepare(
        `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
         VALUES ('CLI0001', ?, 'Client', 'Seed Client', 'Seed', 'Client')`
      )
      .run(businessId);
    anyClient = { id: Number(r.lastInsertRowid) };
  }

  const prop = db
    .prepare(`SELECT id FROM properties WHERE business_id = ? ORDER BY id ASC LIMIT 1`)
    .get(businessId) as { id: number } | undefined;
  let propertyId = prop?.id;
  if (!propertyId) {
    const r = db
      .prepare(
        `INSERT INTO properties (business_id, owner_contact_id, address, building_name)
         VALUES (?, ?, '1 Seed St', 'Seed')`
      )
      .run(businessId, anyClient.id);
    propertyId = Number(r.lastInsertRowid);
  }

  const insContact = db.prepare(
    `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const insEmp = db.prepare(
    `INSERT INTO employee_profiles (contact_id, employee_no, rate_cents)
     VALUES (?, ?, 5000)`
  );

  // 1000 contacts: 400 clients, rest contractors/employees. Distinct folios for markers.
  const clientIds: number[] = [];
  let employeeId = 0;
  let historyContactId = 0;
  let historyContactName = '';
  let client201Id = 0;
  let client201Folio = '';
  let client201Name = '';
  let oldestContactFolio = '';
  let oldestContactName = '';
  let newestContactFolio = '';
  let newestContactName = '';

  db.transaction(() => {
    for (let i = 1; i <= 1000; i++) {
      let type: 'Client' | 'Contractor' | 'Employee';
      if (i <= 400) type = 'Client';
      else if (i <= 700) type = 'Contractor';
      else type = 'Employee';

      const folio = `PG${type.slice(0, 1)}${String(i).padStart(5, '0')}`;
      const name =
        i === 1
          ? 'AAA Oldest Paging Contact'
          : i === 1000
            ? 'ZZZ Newest Paging Contact'
            : i === 201 && type === 'Client'
              ? 'Client TwoOhOne Paging'
              : i === 450
                ? 'History Contact Paging'
                : `Paging Person ${i}`;
      const r = insContact.run(folio, businessId, type, name, 'P', String(i));
      const id = Number(r.lastInsertRowid);
      if (type === 'Client') {
        clientIds.push(id);
        if (clientIds.length === 201) {
          client201Id = id;
          client201Folio = folio;
          client201Name = name;
        }
      }
      if (type === 'Employee' && !employeeId) {
        employeeId = id;
        insEmp.run(id, `E${String(i).padStart(4, '0')}`);
      } else if (type === 'Employee') {
        insEmp.run(id, `E${String(i).padStart(4, '0')}`);
      }
      if (i === 450) {
        historyContactId = id;
        historyContactName = name;
      }
      if (i === 1) {
        oldestContactFolio = folio;
        oldestContactName = name;
      }
      if (i === 1000) {
        newestContactFolio = folio;
        newestContactName = name;
      }
    }
  })();

  if (!employeeId) throw new Error('paging seed: no employee');
  if (!historyContactId) throw new Error('paging seed: no history contact');
  if (!client201Id) throw new Error('paging seed: no 201st client');

  const clientId = clientIds[0];
  const insJob = db.prepare(
    `INSERT INTO jobs (job_no, business_id, property_id, client_id, summary, status, priority, due_date)
     VALUES (?, ?, ?, ?, ?, 0, 'Medium', '2026-12-20')`
  );
  const maxJob = (
    db.prepare(`SELECT COALESCE(MAX(job_no), 1000) AS m FROM jobs`).get() as { m: number }
  ).m;
  let oldestJobNo = 0;
  let newestJobNo = 0;
  let job201No = 0;

  db.transaction(() => {
    for (let i = 1; i <= 1000; i++) {
      const jobNo = maxJob + i;
      const summary =
        i === 1
          ? 'AAA Oldest Paging Job'
          : i === 1000
            ? 'ZZZ Newest Paging Job'
            : i === 201
              ? 'Job TwoOhOne Paging'
              : `Paging Job ${i}`;
      insJob.run(jobNo, businessId, propertyId, clientId, summary);
      if (i === 1) oldestJobNo = jobNo;
      if (i === 1000) newestJobNo = jobNo;
      if (i === 201) job201No = jobNo;
    }
  })();

  const insPay = db.prepare(
    `INSERT INTO payslips
     (business_id, employee_id, template_name, period_start, period_end, date_paid,
      lines_json, gross_cents, ote_cents, tax_cents, tax_method, super_cents, net_cents,
      hours, ytd_gross_cents, ytd_tax_cents, ytd_super_cents, leave_json)
     VALUES (?, ?, 'Default', ?, ?, ?, '[]', 10000, 10000, 1000, 'fallback', 1100, 8900,
             38, 10000, 1000, 1100, '[]')`
  );
  let oldestPayslipId = 0;
  let newestPayslipId = 0;
  db.transaction(() => {
    for (let i = 1; i <= 1000; i++) {
      // Unique period per slip; date_paid ascending with i so DESC list shows newest first
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      const month = String((((i - 1) % 12) + 1)).padStart(2, '0');
      const year = 1990 + Math.floor((i - 1) / 12);
      const start = `${year}-${month}-${day}`;
      const end = start;
      const paid = start;
      const r = insPay.run(businessId, employeeId, start, end, paid);
      const id = Number(r.lastInsertRowid);
      if (i === 1) oldestPayslipId = id;
      if (i === 1000) newestPayslipId = id;
    }
  })();

  const maxAudit = (
    db.prepare(`SELECT COALESCE(MAX(audit_no), 0) AS m FROM audit_log`).get() as { m: number }
  ).m;
  const insAudit = db.prepare(
    `INSERT INTO audit_log (audit_no, at, business_id, text, contact_id) VALUES (?, ?, ?, ?, ?)`
  );
  const oldestAuditText = 'PAGING_AUDIT_OLDEST';
  const newestAuditText = 'PAGING_AUDIT_NEWEST';
  const historyOldestText = 'PAGING_HISTORY_OLDEST';
  const historyNewestText = 'PAGING_HISTORY_NEWEST';

  db.transaction(() => {
    // Marker row so idempotent re-runs detect the seed (not shown as newest)
    insAudit.run(
      maxAudit + 1,
      new Date(2023, 0, 1).toISOString(),
      businessId,
      'PAGING_SEED_V1',
      null
    );
    // 5000 global audit rows — oldest first, but NEWEST marker is written last overall
    for (let i = 1; i <= 4999; i++) {
      const no = maxAudit + 1 + i;
      const text = i === 1 ? oldestAuditText : `PAGING_AUDIT_${i}`;
      insAudit.run(no, new Date(2024, 0, 1, 0, 0, i % 60).toISOString(), businessId, text, null);
    }
    // 250 history rows for one contact (visible via contact_id filter, paged)
    const base = maxAudit + 5000;
    for (let i = 1; i <= 250; i++) {
      const no = base + i;
      const text =
        i === 1 ? historyOldestText : i === 250 ? historyNewestText : `PAGING_HISTORY_${i}`;
      insAudit.run(
        no,
        new Date(2025, 0, 1, 0, 0, i % 60).toISOString(),
        businessId,
        text,
        historyContactId
      );
    }
    // True newest row in the whole audit_log (DESC first page)
    insAudit.run(
      base + 251,
      new Date().toISOString(),
      businessId,
      newestAuditText,
      null
    );
  })();

  // Keep counters ahead of inserted numbers
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('next_job_no', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(newestJobNo + 1));
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('next_audit_no', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(maxAudit + 5000 + 252));

  const markers = readMarkers(db, businessId);
  return {
    ...markers,
    oldestContactFolio,
    oldestContactName,
    newestContactFolio,
    newestContactName,
    client201Folio,
    client201Name,
    oldestJobNo,
    newestJobNo,
    job201No,
    oldestPayslipId,
    newestPayslipId,
    oldestAuditText,
    newestAuditText,
    historyContactId,
    historyContactName,
    historyOldestText,
    historyNewestText,
    seeded: true,
  };
}

function readMarkers(db: Database.Database, businessId: number): PagingSeedMarkers {
  const contactCount = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM contacts WHERE business_id = ? AND archived = 0`)
      .get(businessId) as { c: number }
  ).c;
  const clientCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM contacts WHERE business_id = ? AND archived = 0 AND type = 'Client'`
      )
      .get(businessId) as { c: number }
  ).c;
  const jobCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM jobs WHERE business_id = ?`).get(businessId) as {
      c: number;
    }
  ).c;
  const payslipCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM payslips WHERE business_id = ?`).get(businessId) as {
      c: number;
    }
  ).c;
  const auditCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM audit_log`).get() as { c: number }
  ).c;

  const oldestC = db
    .prepare(
      `SELECT folio_code, name FROM contacts WHERE business_id = ? AND folio_code LIKE 'PG%'
       ORDER BY id ASC LIMIT 1`
    )
    .get(businessId) as { folio_code: string; name: string };
  const newestC = db
    .prepare(
      `SELECT folio_code, name FROM contacts WHERE business_id = ? AND folio_code LIKE 'PG%'
       ORDER BY id DESC LIMIT 1`
    )
    .get(businessId) as { folio_code: string; name: string };
  const c201 = db
    .prepare(
      `SELECT folio_code, name FROM contacts WHERE business_id = ? AND name = 'Client TwoOhOne Paging' LIMIT 1`
    )
    .get(businessId) as { folio_code: string; name: string };
  const oldestJ = db
    .prepare(
      `SELECT job_no FROM jobs WHERE business_id = ? AND summary = 'AAA Oldest Paging Job' LIMIT 1`
    )
    .get(businessId) as { job_no: number };
  const newestJ = db
    .prepare(
      `SELECT job_no FROM jobs WHERE business_id = ? AND summary = 'ZZZ Newest Paging Job' LIMIT 1`
    )
    .get(businessId) as { job_no: number };
  const j201 = db
    .prepare(
      `SELECT job_no FROM jobs WHERE business_id = ? AND summary = 'Job TwoOhOne Paging' LIMIT 1`
    )
    .get(businessId) as { job_no: number };
  const oldestP = db
    .prepare(
      `SELECT id FROM payslips WHERE business_id = ? ORDER BY date_paid ASC, id ASC LIMIT 1`
    )
    .get(businessId) as { id: number };
  const newestP = db
    .prepare(
      `SELECT id FROM payslips WHERE business_id = ? ORDER BY date_paid DESC, id DESC LIMIT 1`
    )
    .get(businessId) as { id: number };
  const hist = db
    .prepare(
      `SELECT id, name FROM contacts WHERE business_id = ? AND name = 'History Contact Paging' LIMIT 1`
    )
    .get(businessId) as { id: number; name: string };

  return {
    businessId,
    contactCount,
    clientCount,
    jobCount,
    payslipCount,
    auditCount,
    oldestContactFolio: oldestC.folio_code,
    newestContactFolio: newestC.folio_code,
    oldestContactName: oldestC.name,
    newestContactName: newestC.name,
    client201Folio: c201.folio_code,
    client201Name: c201.name,
    oldestJobNo: oldestJ.job_no,
    newestJobNo: newestJ.job_no,
    job201No: j201.job_no,
    oldestPayslipId: oldestP.id,
    newestPayslipId: newestP.id,
    oldestAuditText: 'PAGING_AUDIT_OLDEST',
    newestAuditText: 'PAGING_AUDIT_NEWEST',
    historyContactId: hist.id,
    historyContactName: hist.name,
    historyOldestText: 'PAGING_HISTORY_OLDEST',
    historyNewestText: 'PAGING_HISTORY_NEWEST',
  };
}

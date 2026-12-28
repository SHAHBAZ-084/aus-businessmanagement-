import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getSubFilesDir } from '../db';
import { Job, PriceMode, Task } from '../../shared/types';
import { JOB_STATUSES } from '../../shared/constants';
import { addDaysISO, calcDocumentLine, formatMoney, getTodayISO, normalizeJobDueTime } from '../../shared/calc';
import { hourFromDueTime } from '../../shared/inspections';
import {
  decodeCursor,
  encodeCursor,
  offsetPageResult,
  PageQuery,
  PageResult,
  resolveTablePage,
} from '../../shared/paging';
import { addAudit } from './audit';
import { getAllSettings, nextCounter } from './settings';
import { getEffectiveTaxRate } from './tax';
import { isNegativeTypedValue, negativeCustomFieldError } from '../../shared/nonNegative';
import { parseJobSnapshot } from '../../shared/jobTemplates';
import { parseInspectionSnapshot } from '../../shared/inspections';
import { normalizeJobDropdownStored } from '../../shared/jobFormAccess';
import { jobDeleteConfirmationMatches, normalizeJobDeleteConfirmation } from '../../shared/jobDeleteConfirm';

function allocateJobNumber(db: Database.Database): number {
  for (let attempt = 0; attempt < 10_000; attempt++) {
    const no = nextCounter('next_job_no', db);
    const inJobs = db.prepare('SELECT 1 AS x FROM jobs WHERE job_no = ?').get(no);
    const retired = db
      .prepare('SELECT 1 AS x FROM retired_job_numbers WHERE job_no = ?')
      .get(no);
    if (!inJobs && !retired) return no;
  }
  throw new Error('Could not allocate job number');
}

const JOB_LIST_COLS = `j.job_no, j.business_id, j.summary, j.description, j.property_id, j.client_id,
  j.assigned_contact_id, j.created_at, j.created_at AS created_date, j.due_date, j.due_time, j.status, j.priority,
  j.quote_price_mode, j.quote_net_cents, j.quote_gst_cents, j.quote_total_cents, j.cost_cents,
  j.reported_by, j.access, j.work_order_notes, j.completion_report, j.template_name,
  j.start_date, j.estimated_hours, j.quote_needed, j.template_snapshot_json,
  j.hold_from_status, j.cancel_reason, j.inspection_task_no, j.inspection_item_id,
  p.address AS property_address,
  p.building_name AS property_building,
  c.name AS client_name,
  a.name AS assigned_name`;

export function listJobsPage(
  businessId: number,
  query: PageQuery & {
    status?: number;
    activeOnly?: boolean;
    openOnly?: boolean;
    statusLt?: number;
    q?: string;
  } = {},
  db: Database.Database = getDb()
): PageResult<Job> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const whereParams: unknown[] = [businessId];
  let where = `WHERE j.business_id = ?`;
  if (query.activeOnly) {
    where += ' AND j.status IN (0, 1, 2, 3)';
  } else if (query.openOnly) {
    where += ' AND j.status NOT IN (5, 7)';
  } else if (query.status != null) {
    where += ' AND j.status = ?';
    whereParams.push(Number(query.status));
  } else if (query.statusLt != null) {
    where += ' AND j.status < ?';
    whereParams.push(Number(query.statusLt));
  }
  if (query.q && String(query.q).trim()) {
    const raw = String(query.q).trim();
    const q = `%${raw.toLowerCase()}%`;
    where += ` AND (
      lower(j.summary) LIKE ? OR CAST(j.job_no AS TEXT) LIKE ?
      OR lower(COALESCE(p.address, '')) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?
      OR lower(COALESCE(a.name, '')) LIKE ?
    )`;
    whereParams.push(q, `%${raw}%`, q, q, q);
  }
  if (cursor && cursor[0] != null) {
    where += ' AND j.job_no < ?';
    whereParams.push(Number(cursor[0]));
  }

  const fromSql = `FROM jobs j
       LEFT JOIN properties p ON p.id = j.property_id
       LEFT JOIN contacts c ON c.id = j.client_id
       LEFT JOIN contacts a ON a.id = j.assigned_contact_id
       ${where}`;
  const selectSql = `SELECT ${JOB_LIST_COLS}
       ${fromSql}
       ORDER BY j.job_no DESC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Job[];
    return offsetPageResult(rows, total, paging.page, limit);
  }

  const rows = db.prepare(`${selectSql} LIMIT ?`).all(...whereParams, limit + 1) as Job[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    rows: page,
    nextCursor:
      hasMore && page.length ? encodeCursor([page[page.length - 1].job_no]) : null,
  };
}

export function getJob(
  jobNo: number,
  db: Database.Database = getDb()
): (Job & {
  photos: string[];
  photo_rows: Array<{ id: number; file_path: string; kind: string }>;
  linked_bills_total_cents: number;
  linked_bills: Array<{ bill_no: number; total_cents: number; paid_date: string | null }>;
  linked_invoice: { number: string; is_draft: number; total_cents: number } | null;
  warnings: string[];
}) | null {
  const row = db
    .prepare(
      `SELECT j.*,
              p.address AS property_address,
              p.building_name AS property_building,
              c.name AS client_name,
              a.name AS assigned_name
       FROM jobs j
       LEFT JOIN properties p ON p.id = j.property_id
       LEFT JOIN contacts c ON c.id = j.client_id
       LEFT JOIN contacts a ON a.id = j.assigned_contact_id
       WHERE j.job_no = ?`
    )
    .get(jobNo) as Job | undefined;
  if (!row) return null;
  const photoRows = db
    .prepare(
      `SELECT id, file_path, COALESCE(kind, 'before') AS kind
       FROM job_photos WHERE job_no = ? ORDER BY id ASC`
    )
    .all(jobNo) as Array<{ id: number; file_path: string; kind: string }>;
  const photos = photoRows.map((r) => r.file_path);
  const linkedBills = db
    .prepare(
      `SELECT bill_no, total_cents, paid_date FROM bills
       WHERE job_no = ? AND voided_at IS NULL ORDER BY bill_no ASC`
    )
    .all(jobNo) as Array<{ bill_no: number; total_cents: number; paid_date: string | null }>;
  const billSum = linkedBills.reduce((sum, bill) => sum + Number(bill.total_cents || 0), 0);
  const linkedInvoice =
    (db
      .prepare(
        `SELECT number, is_draft, total_cents FROM invoices
         WHERE job_no = ? ORDER BY id DESC LIMIT 1`
      )
      .get(jobNo) as { number: string; is_draft: number; total_cents: number } | undefined) || null;
  return {
    ...row,
    photos,
    photo_rows: photoRows,
    linked_bills_total_cents: billSum,
    linked_bills: linkedBills,
    linked_invoice: linkedInvoice,
    warnings: jobAssignmentWarnings(
      row.assigned_contact_id,
      row.start_date || row.due_date,
      db
    ),
  };
}

export function jobAssignmentWarnings(
  contactId: number | null | undefined,
  day: string | null | undefined,
  db: Database.Database = getDb()
): string[] {
  if (!contactId) return [];
  const person = db
    .prepare('SELECT id, name, type FROM contacts WHERE id = ?')
    .get(contactId) as { id: number; name: string; type: string } | undefined;
  if (!person) return [];
  const onDay = day || getTodayISO();
  const warnings: string[] = [];
  if (person.type === 'Employee') {
    const leave = db
      .prepare(
        `SELECT first_day, last_day FROM leave_entries
         WHERE contact_id = ? AND first_day <= ? AND last_day >= ?
         LIMIT 1`
      )
      .get(contactId, onDay, onDay) as { first_day: string; last_day: string } | undefined;
    if (leave) {
      warnings.push(`${person.name} is on leave on ${onDay}`);
    }
  }
  if (person.type === 'Contractor') {
    const docs = db
      .prepare(
        `SELECT d.expires, li.name AS doc_type_name
         FROM contact_documents d
         JOIN list_items li ON li.id = d.doc_type_item_id
         WHERE d.contact_id = ? AND d.expires != ''`
      )
      .all(contactId) as Array<{ expires: string; doc_type_name: string }>;
    for (const doc of docs) {
      const label = (doc.doc_type_name || '').toLowerCase();
      if (!/(licen[cs]e|insurance)/.test(label)) continue;
      if (doc.expires < onDay) {
        warnings.push(`${person.name}: ${doc.doc_type_name} expired on ${doc.expires}`);
      }
    }
  }
  return warnings;
}

type JobTemplateRecord = {
  id: number;
  name: string;
  job_type: string;
  default_priority: string;
  estimated_hours: number;
  quote_needed: number;
  custom_fields: unknown[];
  checklist: unknown[];
  archived: number;
  payload: Record<string, unknown>;
};

function parseJsonArray(raw: string | null | undefined): unknown[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readJobTemplate(id: number, db: Database.Database): JobTemplateRecord | null {
  const row = db
    .prepare(
      `SELECT id, name, payload_json, archived, job_type, default_priority, estimated_hours,
              quote_needed, custom_fields_json, checklist_json
       FROM preset_templates WHERE id = ? AND kind = 'job'`
    )
    .get(id) as
    | {
        id: number;
        name: string;
        payload_json: string;
        archived: number;
        job_type: string;
        default_priority: string;
        estimated_hours: number;
        quote_needed: number;
        custom_fields_json: string;
        checklist_json: string;
      }
    | undefined;
  if (!row) return null;
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json || '{}') as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    name: row.name,
    job_type: row.job_type || '',
    default_priority: row.default_priority || String(payload.priority || 'Medium'),
    estimated_hours: Number(row.estimated_hours || 0),
    quote_needed: row.quote_needed == null ? 1 : Number(row.quote_needed) ? 1 : 0,
    custom_fields: parseJsonArray(row.custom_fields_json),
    checklist: parseJsonArray(row.checklist_json),
    archived: Number(row.archived || 0),
    payload,
  };
}

function snapshotFromTemplate(template: JobTemplateRecord): Record<string, unknown> {
  return {
    template_id: template.id,
    name: template.name,
    job_type: template.job_type,
    custom_fields: template.custom_fields,
    values: {},
    checklist: template.checklist.map((item, index) => {
      if (item && typeof item === 'object') {
        const row = item as { id?: string; text?: string };
        return { id: row.id || String(index + 1), text: row.text || '', done: false };
      }
      return { id: String(index + 1), text: String(item), done: false };
    }),
  };
}

function taskPriority(priority: string): string {
  if (priority === 'Urgent' || priority === 'High') return 'High';
  if (priority === 'Low') return 'Low';
  return 'Medium';
}

function createLinkedTask(
  input: {
    jobNo: number;
    businessId: number;
    summary: string;
    propertyId: number | null;
    clientId: number | null;
    assigneeId: number;
    dueDate: string;
    dueTime?: string;
    priority: string;
  },
  db: Database.Database
): void {
  const taskNo = nextCounter('next_task_no', db);
  const dueTime = String(input.dueTime || '').trim();
  const dueHour = dueTime ? hourFromDueTime(dueTime) : 9;
  db.prepare(
    `INSERT INTO tasks
     (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
      due_date, due_hour, due_time, status, priority, job_no)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, 0, ?, ?)`
  ).run(
    taskNo,
    input.businessId,
    `Job #${input.jobNo}: ${input.summary}`,
    input.propertyId,
    input.clientId,
    input.assigneeId,
    input.dueDate,
    dueHour,
    dueTime,
    taskPriority(input.priority),
    input.jobNo
  );
}

function syncLinkedTask(jobNo: number, db: Database.Database): void {
  const job = db
    .prepare(
      `SELECT summary, property_id, client_id, assigned_contact_id, due_date, due_time, priority, status
       FROM jobs WHERE job_no = ?`
    )
    .get(jobNo) as
    | {
        summary: string;
        property_id: number | null;
        client_id: number | null;
        assigned_contact_id: number | null;
        due_date: string | null;
        due_time: string;
        priority: string;
        status: number;
      }
    | undefined;
  if (!job) return;
  const task = db
    .prepare('SELECT task_no FROM tasks WHERE job_no = ? ORDER BY task_no DESC LIMIT 1')
    .get(jobNo) as { task_no: number } | undefined;
  if (!task) {
    if (job.status === 3 && job.assigned_contact_id) {
      createLinkedTask(
        {
          jobNo,
          businessId: (
            db.prepare('SELECT business_id FROM jobs WHERE job_no = ?').get(jobNo) as {
              business_id: number;
            }
          ).business_id,
          summary: job.summary,
          propertyId: job.property_id,
          clientId: job.client_id,
          assigneeId: job.assigned_contact_id,
          dueDate: job.due_date || getTodayISO(),
          dueTime: job.due_time || '',
          priority: job.priority,
        },
        db
      );
    }
    return;
  }
  db.prepare(
    `UPDATE tasks
     SET summary = ?, property_id = ?, contact_id = ?, assignee_contact_id = ?,
         due_date = ?, due_hour = ?, due_time = ?, priority = ?
     WHERE task_no = ?`
  ).run(
    `Job #${jobNo}: ${job.summary}`,
    job.property_id,
    job.client_id,
    job.assigned_contact_id,
    job.due_date,
    job.due_time ? hourFromDueTime(job.due_time) : 9,
    job.due_time || '',
    taskPriority(job.priority),
    task.task_no
  );
}

export function createJob(
  input: {
    business_id?: number;
    property_id?: number | null;
    assigned_contact_id?: number | null;
    due_date?: string | null;
    due_time?: string | null;
    priority?: string;
    summary: string;
    description?: string;
    reported_by?: string;
    access?: string;
    work_order_notes?: string;
    template_name?: string;
    template_id?: number | null;
    start_date?: string | null;
    estimated_hours?: number;
    quote_needed?: boolean | number;
    template_snapshot_json?: string;
    photos?: Array<{ fileName: string; fileBytes: Uint8Array; kind?: string }>;
    inspection_task_no?: number | null;
    inspection_item_id?: string;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: Job; warnings?: string[] } {
  const summary = (input.summary || '').trim();
  const access =
    input.access === undefined || input.access === null
      ? ''
      : normalizeJobDropdownStored(String(input.access));
  const reportedBy =
    input.reported_by === undefined || input.reported_by === null
      ? ''
      : normalizeJobDropdownStored(String(input.reported_by));
  const propertyId = input.property_id ? Number(input.property_id) : null;
  let businessId = Number(input.business_id || 0);
  let clientId: number | null = null;
  if (propertyId) {
    const prop = db
      .prepare('SELECT id, business_id, owner_contact_id FROM properties WHERE id = ?')
      .get(propertyId) as
      | { id: number; business_id: number; owner_contact_id: number }
      | undefined;
    if (!prop) return { ok: false, error: 'Property not found' };
    businessId = prop.business_id;
    clientId = prop.owner_contact_id;
  } else if (!businessId) {
    return { ok: false, error: 'Business not set' };
  } else {
    const biz = db.prepare('SELECT id FROM businesses WHERE id = ?').get(businessId) as
      | { id: number }
      | undefined;
    if (!biz) return { ok: false, error: 'Business not found' };
  }
  const dueTimeNorm = normalizeJobDueTime(input.due_date, input.due_time);
  if (!dueTimeNorm.ok) return { ok: false, error: dueTimeNorm.error };

  const settings = getAllSettings(db);
  const template = input.template_id
    ? readJobTemplate(Number(input.template_id), db)
    : null;
  const priority =
    input.priority || template?.default_priority || settings.default_job_priority || 'Medium';
  const quoteNeeded =
    input.quote_needed === undefined || input.quote_needed === null
      ? template
        ? template.quote_needed
        : 1
      : input.quote_needed === true || Number(input.quote_needed) === 1
        ? 1
        : 0;
  const estimatedHours = Number(
    input.estimated_hours ?? template?.estimated_hours ?? 0
  );
  if (!Number.isFinite(estimatedHours) || estimatedHours < 0 || isNegativeTypedValue(input.estimated_hours)) {
    return { ok: false, error: 'Estimated hours must be 0 or more' };
  }
  if (input.template_snapshot_json) {
    const snap = parseJobSnapshot(input.template_snapshot_json);
    const fieldError = negativeCustomFieldError(snap.custom_fields, snap.values);
    if (fieldError) return { ok: false, error: fieldError };
  }
  const snapshot =
    input.template_snapshot_json ||
    (template ? JSON.stringify(snapshotFromTemplate(template)) : '');
  const templateName = input.template_name || template?.name || '';
  let status = 0;
  if (!quoteNeeded) {
    status = input.assigned_contact_id ? 3 : 2;
  }
  if (status === 3 && !input.assigned_contact_id) {
    return { ok: false, error: 'Choose who does the job' };
  }

  // File I/O outside the DB transaction
  const pendingPhotos: string[] = [];
  if (input.photos && input.photos.length > 0) {
    for (const ph of input.photos) {
      if (!isSafeJobPhotoName(ph.fileName)) {
        return { ok: false, error: 'Only photo files can be attached' };
      }
    }
    const dir = path.join(getSubFilesDir('photos'), '..', 'jobs', `pending-${Date.now()}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const ph of input.photos) {
      const fullPath = path.join(dir, `${Date.now()}-${path.basename(ph.fileName)}`);
      fs.writeFileSync(fullPath, Buffer.from(ph.fileBytes));
      pendingPhotos.push(fullPath);
    }
  }

  const jobNo = db.transaction(() => {
    const no = allocateJobNumber(db);
    db.prepare(
      `INSERT INTO jobs
       (job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
        due_date, due_time, priority, status, quote_price_mode, quote_net_cents, quote_gst_cents,
        quote_total_cents, cost_cents, reported_by, access, work_order_notes, completion_report, template_name,
        start_date, estimated_hours, quote_needed, template_snapshot_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, '', ?, ?, ?, ?, ?)`
    ).run(
      no,
      businessId,
      summary,
      input.description || '',
      propertyId,
      clientId,
      input.assigned_contact_id || null,
      input.due_date || null,
      dueTimeNorm.dueTime,
      priority,
      status,
      settings.default_price_mode || 'inclusive',
      reportedBy,
      access,
      input.work_order_notes || '',
      templateName,
      input.start_date || null,
      Number.isFinite(estimatedHours) && estimatedHours >= 0 ? estimatedHours : 0,
      quoteNeeded,
      snapshot
    );
    if (input.inspection_task_no) {
      db.prepare(
        'UPDATE jobs SET inspection_task_no = ?, inspection_item_id = ? WHERE job_no = ?'
      ).run(input.inspection_task_no, String(input.inspection_item_id || ''), no);
    }
    if (status === 3 && input.assigned_contact_id) {
      createLinkedTask(
        {
          jobNo: no,
          businessId,
          summary,
          propertyId,
          clientId,
          assigneeId: input.assigned_contact_id,
          dueDate: input.due_date || getTodayISO(),
          dueTime: dueTimeNorm.dueTime,
          priority,
        },
        db
      );
    }
    if (pendingPhotos.length) {
      const insPhoto = db.prepare(
        'INSERT INTO job_photos (job_no, file_path, kind) VALUES (?, ?, ?)'
      );
      pendingPhotos.forEach((fullPath, index) => {
        const kind = input.photos?.[index]?.kind === 'after' ? 'after' : 'before';
        insPhoto.run(no, fullPath, kind);
      });
    }
    addAudit(`Admin created job #${no}`, businessId, db);
    return no;
  }).immediate();

  const job = getJob(jobNo, db)!;
  return { ok: true, job, warnings: job.warnings };
}

export function advanceJob(
  jobNo: number,
  payload: {
    quote_amount_cents?: number;
    quote_price_mode?: PriceMode;
    assigned_contact_id?: number;
    due_date?: string;
    due_time?: string;
    completion_report?: string;
    cost_cents?: number;
    no_charge?: boolean;
    invoice_amount_cents?: number;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: Job; createdInvoiceNumber?: string; warnings?: string[] } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status === 6) return { ok: false, error: 'Resume the job before moving it on' };
  if (job.status === 7) return { ok: false, error: 'This job is cancelled' };

  const settings = getAllSettings(db);
  const today = getTodayISO();
  const fromStatus = JOB_STATUSES[job.status];

  if (job.status === 0) {
    const entered = Math.round(Number(payload.quote_amount_cents || 0));
    if (!(entered > 0)) return { ok: false, error: 'Type the quote amount' };
    const mode: PriceMode = payload.quote_price_mode || settings.default_price_mode || 'inclusive';
    const gstPct = Number(settings.gst_pct ?? 10);
    const calc = calcDocumentLine(1, entered, gstPct, mode);

    db.prepare(
      `UPDATE jobs
       SET status = 1, quote_price_mode = ?, quote_net_cents = ?, quote_gst_cents = ?, quote_total_cents = ?
       WHERE job_no = ?`
    ).run(mode, calc.net_cents, calc.gst_cents, calc.total_cents, jobNo);

    addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[1]}`, job.business_id, db);
    return { ok: true, job: getJob(jobNo, db)! };
  }

  if (job.status === 1) {
    db.prepare('UPDATE jobs SET status = 2 WHERE job_no = ?').run(jobNo);
    addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[2]}`, job.business_id, db);
    return { ok: true, job: getJob(jobNo, db)! };
  }

  if (job.status === 2) {
    if (!payload.assigned_contact_id) {
      return { ok: false, error: 'Choose who does the job' };
    }
    const assignee = db
      .prepare('SELECT id, name FROM contacts WHERE id = ?')
      .get(payload.assigned_contact_id) as { id: number; name: string } | undefined;
    if (!assignee) return { ok: false, error: 'Choose who does the job' };
    const dueDate = payload.due_date || today;
    const dueTimeNorm = normalizeJobDueTime(
      dueDate,
      payload.due_time === undefined ? job.due_time : payload.due_time
    );
    if (!dueTimeNorm.ok) return { ok: false, error: dueTimeNorm.error };
    const dueHour = dueTimeNorm.dueTime ? hourFromDueTime(dueTimeNorm.dueTime) : 9;

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE jobs SET status = 3, assigned_contact_id = ?, due_date = ?, due_time = ? WHERE job_no = ?'
      ).run(assignee.id, dueDate, dueTimeNorm.dueTime, jobNo);

      const taskNo = nextCounter('next_task_no', db);
      db.prepare(
        `INSERT INTO tasks
         (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
          due_date, due_hour, due_time, status, priority, job_no)
         VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        taskNo,
        job.business_id,
        `Job #${jobNo}: ${job.summary}`,
        job.property_id,
        job.client_id,
        assignee.id,
        dueDate,
        dueHour,
        dueTimeNorm.dueTime,
        taskPriority(job.priority),
        jobNo
      );

      addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[3]}`, job.business_id, db);
    });
    tx();
    const assigned = getJob(jobNo, db)!;
    return { ok: true, job: assigned, warnings: assigned.warnings };
  }

  if (job.status === 3) {
    const linkedBillTotal = (
      db
        .prepare('SELECT COALESCE(SUM(total_cents), 0) as s FROM bills WHERE job_no = ?')
        .get(jobNo) as { s: number }
    ).s;
    if (payload.cost_cents !== undefined && payload.cost_cents !== null && isNegativeTypedValue(payload.cost_cents)) {
      return { ok: false, error: 'Job cost must be 0 or more' };
    }
    const costCents =
      payload.cost_cents !== undefined && payload.cost_cents !== null
        ? Math.round(Number(payload.cost_cents))
        : linkedBillTotal;

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE jobs SET status = 4, completion_report = ?, cost_cents = ? WHERE job_no = ?'
      ).run(payload.completion_report || '', costCents, jobNo);
      db.prepare('UPDATE tasks SET status = 3 WHERE job_no = ?').run(jobNo);
      addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[4]}`, job.business_id, db);
    });
    tx();
    return { ok: true, job: getJob(jobNo, db)! };
  }

  if (job.status === 4) {
    const quoteNeeded = Number(job.quote_needed ?? 1) === 1;
    if (!quoteNeeded && !payload.no_charge) {
      if (!job.client_id || !job.property_id) {
        return {
          ok: false,
          error: 'Set a property on this job before creating an invoice',
        };
      }
    }
    if (quoteNeeded && (!job.client_id || !job.property_id)) {
      return {
        ok: false,
        error: 'Set a property on this job before creating an invoice',
      };
    }
    if (!quoteNeeded && payload.no_charge) {
      db.prepare('UPDATE jobs SET status = 5 WHERE job_no = ?').run(jobNo);
      addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[5]}`, job.business_id, db);
      return { ok: true, job: getJob(jobNo, db)! };
    }

    let priceMode = job.quote_price_mode;
    let netCents = job.quote_net_cents;
    let gstCents = job.quote_gst_cents;
    let totalCents = job.quote_total_cents;
    if (!quoteNeeded) {
      const entered = Math.round(Number(payload.invoice_amount_cents || 0));
      if (!(entered > 0)) return { ok: false, error: 'Type the invoice amount or choose No charge' };
      priceMode = payload.quote_price_mode || settings.default_price_mode || 'inclusive';
      const gstPct = Number(settings.gst_pct ?? 10);
      const calc = calcDocumentLine(1, entered, gstPct, priceMode);
      netCents = calc.net_cents;
      gstCents = calc.gst_cents;
      totalCents = calc.total_cents;
      db.prepare(
        `UPDATE jobs SET quote_price_mode = ?, quote_net_cents = ?, quote_gst_cents = ?, quote_total_cents = ?
         WHERE job_no = ?`
      ).run(priceMode, netCents, gstCents, totalCents, jobNo);
    }

    const biz = db
      .prepare('SELECT next_invoice_no FROM businesses WHERE id = ?')
      .get(job.business_id) as { next_invoice_no: number };
    const invNum = String(biz.next_invoice_no).padStart(7, '0');
    const dueDate = '';

    const gstCode = db
      .prepare("SELECT id FROM tax_codes WHERE name = 'GST' LIMIT 1")
      .get() as { id: number } | undefined;
    const gstFreeCode = db
      .prepare("SELECT id FROM tax_codes WHERE name = 'GST free' LIMIT 1")
      .get() as { id: number } | undefined;
    const rateUsed = priceMode === 'inclusive' ? getEffectiveTaxRate(gstCode?.id, db) : 0;
    const taxCodeId = priceMode === 'inclusive' ? gstCode?.id || null : gstFreeCode?.id || null;

    const tx = db.transaction(() => {
      db.prepare('UPDATE businesses SET next_invoice_no = next_invoice_no + 1 WHERE id = ?').run(
        job.business_id
      );
      const res = db
        .prepare(
          `INSERT INTO invoices
           (business_id, number, client_id, property_id, reference, issue_date, due_date, is_draft, paid_date, job_no, price_mode, net_cents, gst_cents, total_cents)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?, ?, ?)`
        )
        .run(
          job.business_id,
          invNum,
          job.client_id,
          job.property_id,
          `Job ${jobNo}`,
          today,
          dueDate,
          jobNo,
          priceMode,
          netCents,
          gstCents,
          totalCents
        );
      const invId = Number(res.lastInsertRowid);
      db.prepare(
        `INSERT INTO invoice_lines
         (invoice_id, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
      ).run(
        invId,
        job.summary,
        netCents,
        taxCodeId,
        rateUsed,
        netCents,
        gstCents,
        totalCents
      );

      db.prepare('UPDATE jobs SET status = 5 WHERE job_no = ?').run(jobNo);
      addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[5]}`, job.business_id, db);
    });
    tx();
    return { ok: true, job: getJob(jobNo, db)!, createdInvoiceNumber: invNum };
  }

  return { ok: false, error: 'This job is closed.' };
}

const TASK_LIST_COLS = `t.task_no, t.business_id, t.summary, t.property_id, t.contact_id,
  t.assignee_contact_id, t.due_date, t.due_hour, t.status, t.priority, t.notes, t.job_no,
  t.kind, t.template_id, t.template_name, t.template_snapshot_json, t.repeat_rule,
  t.series_id, t.next_created, t.due_time, t.cancel_reason,
  t.series_stopped, t.complete_without_jobs_reason,
  j.status AS job_status,
  COALESCE(ac.name, CASE WHEN t.assignee_contact_id IS NULL THEN 'Admin' ELSE t.assignee END) AS assignee,
  p.address AS property_address,
  c.name AS contact_name`;

export function listTasksPage(
  businessId: number,
  query: PageQuery & {
    status?: number;
    activeOnly?: boolean;
    contactId?: number;
    q?: string;
    kind?: string;
    due?: string;
  } = {},
  db: Database.Database = getDb()
): PageResult<Task> {
  const paging = resolveTablePage(query);
  const limit = paging.limit;
  const cursor = paging.useOffset ? null : decodeCursor(query.cursor);
  const whereParams: unknown[] = [businessId];
  let where = `WHERE t.business_id = ?`;
  if (query.contactId != null) {
    where += ' AND t.contact_id = ?';
    whereParams.push(Number(query.contactId));
  }
  if (query.activeOnly) {
    where += ' AND t.status < 3';
  } else if (query.status != null) {
    where += ' AND t.status = ?';
    whereParams.push(Number(query.status));
  }
  if (query.kind === 'inspection' || query.kind === 'task') {
    where += ' AND t.kind = ?';
    whereParams.push(query.kind);
  }
  if (query.due === 'overdue' || query.due === 'today' || query.due === 'week') {
    const today = getTodayISO();
    where += ' AND t.status < 3 AND t.due_date IS NOT NULL';
    if (query.due === 'overdue') {
      where += ' AND t.due_date < ?';
      whereParams.push(today);
    } else if (query.due === 'today') {
      where += ' AND t.due_date = ?';
      whereParams.push(today);
    } else {
      where += ' AND t.due_date > ? AND t.due_date <= ?';
      whereParams.push(today, addDaysISO(today, 7));
    }
  }
  if (query.q && String(query.q).trim()) {
    const q = `%${String(query.q).trim().toLowerCase()}%`;
    where += ` AND (
      lower(t.summary) LIKE ? OR CAST(t.task_no AS TEXT) LIKE ?
      OR lower(COALESCE(p.address, '')) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?
      OR lower(COALESCE(ac.name, '')) LIKE ?
    )`;
    whereParams.push(q, `%${String(query.q).trim()}%`, q, q, q);
  }
  // Keyset on (due_date ASC NULLS LAST, task_no ASC)
  if (cursor && cursor.length >= 2) {
    const due = cursor[0] == null ? null : String(cursor[0]);
    const no = Number(cursor[1]);
    if (due == null) {
      where += ` AND t.due_date IS NULL AND t.task_no > ?`;
      whereParams.push(no);
    } else {
      where += ` AND (
        (t.due_date IS NOT NULL AND t.due_date > ?)
        OR (t.due_date = ? AND t.task_no > ?)
        OR t.due_date IS NULL
      )`;
      whereParams.push(due, due, no);
    }
  }

  const fromSql = `FROM tasks t
       LEFT JOIN properties p ON p.id = t.property_id
       LEFT JOIN contacts c ON c.id = t.contact_id
       LEFT JOIN contacts ac ON ac.id = t.assignee_contact_id
       LEFT JOIN jobs j ON j.job_no = t.job_no
       ${where}`;
  const selectSql = `SELECT ${TASK_LIST_COLS}
       ${fromSql}
       ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date ASC, t.task_no ASC`;

  if (paging.useOffset) {
    const total = (
      db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...whereParams) as { n: number }
    ).n;
    const rows = db
      .prepare(`${selectSql} LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, paging.offset) as Task[];
    return offsetPageResult(rows, total, paging.page, limit);
  }

  const rows = db.prepare(`${selectSql} LIMIT ?`).all(...whereParams, limit + 1) as Task[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor:
      hasMore && last
        ? encodeCursor([last.due_date ?? null, last.task_no])
        : null,
  };
}

function resolveAssigneeContactId(
  businessId: number,
  assigneeContactId: number | null | undefined,
  assigneeName: string | undefined,
  db: Database.Database
): number | null {
  if (assigneeContactId != null) return Number(assigneeContactId);
  const name = (assigneeName || '').trim();
  if (!name || name.toLowerCase() === 'admin') return null;
  const row = db
    .prepare(
      `SELECT id FROM contacts WHERE business_id = ? AND name = ? AND archived = 0 LIMIT 1`
    )
    .get(businessId, name) as { id: number } | undefined;
  return row?.id ?? null;
}

export function saveTask(
  input: {
    task_no?: number;
    business_id: number;
    summary: string;
    property_id?: number | null;
    contact_id?: number | null;
    assignee?: string;
    assignee_contact_id?: number | null;
    due_date?: string | null;
    due_hour?: number | null;
    status: number;
    priority: string;
    notes?: string;
    job_no?: number | null;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  const summary = (input.summary || '').trim();
  if (!summary) return { ok: false, error: 'Type a summary' };
  const notes = String(input.notes || '');
  const status = Number(input.status ?? 0);
  if (status !== 0 && status !== 1 && status !== 3 && status !== 4) {
    return { ok: false, error: 'Choose a task status' };
  }
  const assigneeContactId = resolveAssigneeContactId(
    input.business_id,
    input.assignee_contact_id,
    input.assignee,
    db
  );

  if (input.task_no) {
    const existing = db.prepare('SELECT kind FROM tasks WHERE task_no = ?').get(input.task_no) as
      | { kind?: string }
      | undefined;
    if (existing?.kind === 'inspection') {
      return { ok: false, error: 'Use the inspection form to edit this inspection' };
    }
    db.prepare(
      `UPDATE tasks
       SET summary = ?, property_id = ?, contact_id = ?, assignee = '',
           assignee_contact_id = ?,
           due_date = ?, due_hour = ?, status = ?, priority = ?, notes = ?
       WHERE task_no = ?`
    ).run(
      summary,
      input.property_id || null,
      input.contact_id || null,
      assigneeContactId,
      input.due_date || null,
      input.due_hour || null,
      status,
      input.priority || 'Medium',
      notes,
      input.task_no
    );
    addAudit(`Admin updated task #${input.task_no}`, input.business_id, db);
    return { ok: true, task: listTasksPage(input.business_id, { q: summary, limit: 1 }, db).rows[0] };
  }

  const taskNo = nextCounter('next_task_no', db);
  db.prepare(
    `INSERT INTO tasks
     (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
      due_date, due_hour, status, priority, notes, job_no)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    taskNo,
    input.business_id,
    summary,
    input.property_id || null,
    input.contact_id || null,
    assigneeContactId,
    input.due_date || null,
    input.due_hour || null,
    status,
    input.priority || 'Medium',
    notes,
    input.job_no || null
  );
  addAudit(`Admin created task: ${summary}`, input.business_id, db);
  const page = listTasksPage(input.business_id, { limit: 1 }, db);
  const t =
    page.rows.find((r) => r.task_no === taskNo) ||
    (db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task);
  return { ok: true, task: t };
}

export function setTaskStatus(
  taskNo: number,
  status: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  const current = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task | undefined;
  if (!current) return { ok: false, error: 'Task not found' };
  if (current.kind === 'inspection') {
    return { ok: false, error: 'Use the inspection actions to complete or cancel this inspection' };
  }
  if (status !== 0 && status !== 1 && status !== 3) {
    return { ok: false, error: 'Choose a task status' };
  }
  db.prepare('UPDATE tasks SET status = ? WHERE task_no = ?').run(status, taskNo);
  const t = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task;
  if (t) {
    addAudit(`Admin updated task #${taskNo} status`, t.business_id, db);
  }
  return { ok: true, task: t };
}

export function deleteTask(
  taskNo: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const current = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task | undefined;
  if (!current) return { ok: false, error: 'Task not found' };
  if (current.kind === 'inspection') {
    return { ok: false, error: 'Use the inspection actions to cancel this inspection' };
  }
  if (current.job_no) {
    return { ok: false, error: 'Job-linked tasks cannot be deleted' };
  }
  db.prepare('DELETE FROM tasks WHERE task_no = ?').run(taskNo);
  addAudit(`Admin deleted task #${taskNo}`, current.business_id, db);
  return { ok: true };
}

function stripTemplatePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const next = { ...payload };
  delete next.property_id;
  delete next.assigned_contact_id;
  delete next.due_date;
  delete next.start_date;
  delete next.quote_amount;
  delete next.price;
  delete next.quote_total_cents;
  return next;
}

export function listPresetTemplates(
  businessId: number,
  kind: 'task' | 'job',
  db: Database.Database = getDb()
): Array<{
  id: number;
  name: string;
  payload: Record<string, unknown>;
  archived?: number;
  job_type?: string;
  default_priority?: string;
  estimated_hours?: number;
  quote_needed?: number;
  custom_fields?: unknown[];
  checklist?: unknown[];
}> {
  const rows = db
    .prepare(
      `SELECT id, name, payload_json, archived, job_type, default_priority, estimated_hours,
              quote_needed, custom_fields_json, checklist_json
       FROM preset_templates
       WHERE business_id = ? AND kind = ? AND archived = 0
       ORDER BY id ASC`
    )
    .all(businessId, kind) as Array<{
    id: number;
    name: string;
    payload_json: string;
    archived: number;
    job_type: string;
    default_priority: string;
    estimated_hours: number;
    quote_needed: number;
    custom_fields_json: string;
    checklist_json: string;
  }>;
  return rows.map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.payload_json || '{}') as Record<string, unknown>;
    } catch {
      payload = {};
    }
    return {
      id: r.id,
      name: r.name,
      payload,
      archived: Number(r.archived || 0),
      job_type: r.job_type || '',
      default_priority: r.default_priority || String(payload.priority || 'Medium'),
      estimated_hours: Number(r.estimated_hours || 0),
      quote_needed: r.quote_needed == null ? 1 : Number(r.quote_needed) ? 1 : 0,
      custom_fields: parseJsonArray(r.custom_fields_json),
      checklist: parseJsonArray(r.checklist_json),
    };
  });
}

export function savePresetTemplate(
  businessId: number,
  kind: 'task' | 'job',
  name: string,
  payload: Record<string, unknown>,
  db: Database.Database = getDb()
): { ok: boolean } {
  if (!name.trim()) return { ok: false };
  const stored = kind === 'job' ? stripTemplatePayload(payload) : payload;
  db.prepare(
    `INSERT INTO preset_templates
     (business_id, kind, name, payload_json, default_priority)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    businessId,
    kind,
    name.trim(),
    JSON.stringify(stored),
    String(stored.priority || 'Medium')
  );
  return { ok: true };
}

export function saveJobTemplate(
  input: {
    id?: number;
    business_id: number;
    name: string;
    job_type?: string;
    default_priority?: string;
    estimated_hours?: number;
    quote_needed?: boolean | number;
    custom_fields?: unknown[];
    checklist?: unknown[];
    payload?: Record<string, unknown>;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; id?: number } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Type a template name' };
  const priority = input.default_priority || 'Medium';
  const quoteNeeded = input.quote_needed === false || Number(input.quote_needed) === 0 ? 0 : 1;
  const hours = Number(input.estimated_hours || 0);
  if (input.estimated_hours != null && (isNegativeTypedValue(input.estimated_hours) || hours < 0)) {
    return { ok: false, error: 'Estimated hours must be 0 or more' };
  }
  const payload = stripTemplatePayload(input.payload || { summary: name, priority });
  if (input.id) {
    const existing = readJobTemplate(input.id, db);
    if (!existing) return { ok: false, error: 'Template not found' };
    db.prepare(
      `UPDATE preset_templates
       SET name = ?, job_type = ?, default_priority = ?, estimated_hours = ?, quote_needed = ?,
           custom_fields_json = ?, checklist_json = ?, payload_json = ?
       WHERE id = ? AND kind = 'job'`
    ).run(
      name,
      input.job_type || '',
      priority,
      Number.isFinite(hours) && hours >= 0 ? hours : 0,
      quoteNeeded,
      JSON.stringify(input.custom_fields || []),
      JSON.stringify(input.checklist || []),
      JSON.stringify(payload),
      input.id
    );
    return { ok: true, id: input.id };
  }
  const res = db
    .prepare(
      `INSERT INTO preset_templates
       (business_id, kind, name, payload_json, job_type, default_priority, estimated_hours,
        quote_needed, custom_fields_json, checklist_json)
       VALUES (?, 'job', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.business_id,
      name,
      JSON.stringify(payload),
      input.job_type || '',
      priority,
      Number.isFinite(hours) && hours >= 0 ? hours : 0,
      quoteNeeded,
      JSON.stringify(input.custom_fields || []),
      JSON.stringify(input.checklist || [])
    );
  return { ok: true, id: Number(res.lastInsertRowid) };
}

export function copyJobTemplate(
  id: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; id?: number } {
  const src = db
    .prepare(`SELECT * FROM preset_templates WHERE id = ? AND kind = 'job'`)
    .get(id) as Record<string, unknown> | undefined;
  if (!src) return { ok: false, error: 'Template not found' };
  return saveJobTemplate(
    {
      business_id: Number(src.business_id),
      name: `${String(src.name)} copy`,
      job_type: String(src.job_type || ''),
      default_priority: String(src.default_priority || 'Medium'),
      estimated_hours: Number(src.estimated_hours || 0),
      quote_needed: Number(src.quote_needed ?? 1),
      custom_fields: parseJsonArray(String(src.custom_fields_json || '[]')),
      checklist: parseJsonArray(String(src.checklist_json || '[]')),
      payload: JSON.parse(String(src.payload_json || '{}')) as Record<string, unknown>,
    },
    db
  );
}

export function archiveJobTemplate(id: number, db: Database.Database = getDb()): { ok: boolean } {
  db.prepare(`UPDATE preset_templates SET archived = 1 WHERE id = ? AND kind = 'job'`).run(id);
  return { ok: true };
}

export function deletePresetTemplate(id: number, db: Database.Database = getDb()): { ok: boolean } {
  db.prepare('DELETE FROM preset_templates WHERE id = ?').run(id);
  return { ok: true };
}

export function updateJob(
  jobNo: number,
  input: {
    summary?: string;
    description?: string;
    property_id?: number | null;
    priority?: string;
    reported_by?: string;
    access?: string;
    work_order_notes?: string;
    assigned_contact_id?: number | null;
    start_date?: string | null;
    due_date?: string | null;
    due_time?: string | null;
    estimated_hours?: number;
    quote_needed?: boolean | number;
    completion_report?: string;
    template_snapshot_json?: string;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: Job; warnings?: string[] } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status === 5 || job.status === 7) return { ok: false, error: 'This job is closed' };
  const summary = (input.summary ?? job.summary ?? '').trim();
  const access =
    input.access === undefined
      ? normalizeJobDropdownStored(job.access)
      : normalizeJobDropdownStored(input.access);
  const reportedBy =
    input.reported_by === undefined
      ? normalizeJobDropdownStored(job.reported_by)
      : normalizeJobDropdownStored(input.reported_by);
  if (input.estimated_hours != null && (isNegativeTypedValue(input.estimated_hours) || Number(input.estimated_hours) < 0)) {
    return { ok: false, error: 'Estimated hours must be 0 or more' };
  }
  if (input.template_snapshot_json) {
    const snap = parseJobSnapshot(input.template_snapshot_json);
    const fieldError = negativeCustomFieldError(snap.custom_fields, snap.values);
    if (fieldError) return { ok: false, error: fieldError };
  }
  const propertyId =
    input.property_id !== undefined
      ? input.property_id
        ? Number(input.property_id)
        : null
      : job.property_id;
  let clientId: number | null = null;
  let resolvedPropertyId: number | null = propertyId;
  if (propertyId) {
    const prop = db
      .prepare('SELECT id, owner_contact_id FROM properties WHERE id = ?')
      .get(propertyId) as { id: number; owner_contact_id: number } | undefined;
    if (!prop) return { ok: false, error: 'Property not found' };
    clientId = prop.owner_contact_id;
    resolvedPropertyId = prop.id;
  }
  const assigned =
    input.assigned_contact_id === undefined ? job.assigned_contact_id : input.assigned_contact_id;
  const nextDueDate = input.due_date === undefined ? job.due_date : input.due_date;
  const dueTimeNorm = normalizeJobDueTime(
    nextDueDate,
    input.due_time === undefined ? job.due_time : input.due_time
  );
  if (!dueTimeNorm.ok) return { ok: false, error: dueTimeNorm.error };
  db.transaction(() => {
    db.prepare(
      `UPDATE jobs SET summary = ?, description = ?, property_id = ?, client_id = ?, priority = ?,
         reported_by = ?, access = ?, work_order_notes = ?, assigned_contact_id = ?,
         start_date = ?, due_date = ?, due_time = ?, estimated_hours = ?, quote_needed = ?,
         completion_report = ?, template_snapshot_json = ?
       WHERE job_no = ?`
    ).run(
      summary,
      input.description ?? job.description,
      resolvedPropertyId,
      clientId,
      input.priority || job.priority,
      reportedBy,
      access,
      input.work_order_notes ?? job.work_order_notes,
      assigned || null,
      input.start_date === undefined ? job.start_date || null : input.start_date,
      nextDueDate,
      dueTimeNorm.dueTime,
      input.estimated_hours == null ? Number(job.estimated_hours || 0) : Number(input.estimated_hours),
      input.quote_needed === undefined
        ? Number(job.quote_needed ?? 1)
        : input.quote_needed === true || Number(input.quote_needed) === 1
          ? 1
          : 0,
      input.completion_report ?? job.completion_report,
      input.template_snapshot_json ?? job.template_snapshot_json ?? '',
      jobNo
    );
    syncLinkedTask(jobNo, db);
    addAudit(`Admin updated job #${jobNo}`, job.business_id, db);
  })();
  const updated = getJob(jobNo, db)!;
  return { ok: true, job: updated, warnings: updated.warnings };
}

export function updateJobQuote(
  jobNo: number,
  payload: {
    quote_amount_cents?: number;
    quote_price_mode?: PriceMode;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: Job } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status !== 1 && job.status !== 2 && job.status !== 3 && job.status !== 4) {
    return { ok: false, error: 'This quote cannot be changed' };
  }
  if (!(Number(job.quote_total_cents) > 0)) return { ok: false, error: 'This job has no quote' };
  const entered = Math.round(Number(payload.quote_amount_cents || 0));
  if (!(entered > 0)) return { ok: false, error: 'Type the quote amount' };
  const settings = getAllSettings(db);
  const mode: PriceMode = payload.quote_price_mode || job.quote_price_mode || 'inclusive';
  const gstPct = Number(settings.gst_pct ?? 10);
  const calc = calcDocumentLine(1, entered, gstPct, mode);
  const oldTotal = Number(job.quote_total_cents) || 0;
  db.prepare(
    `UPDATE jobs
     SET quote_price_mode = ?, quote_net_cents = ?, quote_gst_cents = ?, quote_total_cents = ?
     WHERE job_no = ?`
  ).run(mode, calc.net_cents, calc.gst_cents, calc.total_cents, jobNo);
  addAudit(
    `Job #${jobNo} quote changed from ${formatMoney(oldTotal)} to ${formatMoney(calc.total_cents)}`,
    job.business_id,
    db
  );
  return { ok: true, job: getJob(jobNo, db)! };
}

export function holdJob(jobNo: number, db: Database.Database = getDb()): { ok: boolean; error?: string; job?: Job } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status === 5 || job.status === 6 || job.status === 7) {
    return { ok: false, error: 'This job cannot be put on hold' };
  }
  db.prepare('UPDATE jobs SET hold_from_status = ?, status = 6 WHERE job_no = ?').run(job.status, jobNo);
  addAudit(`Job "${job.summary}": ${JOB_STATUSES[job.status]} -> On hold`, job.business_id, db);
  return { ok: true, job: getJob(jobNo, db)! };
}

export function resumeJob(jobNo: number, db: Database.Database = getDb()): { ok: boolean; error?: string; job?: Job } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status !== 6) return { ok: false, error: 'This job is not on hold' };
  const restored = job.hold_from_status == null ? 0 : Number(job.hold_from_status);
  db.prepare('UPDATE jobs SET status = ?, hold_from_status = NULL WHERE job_no = ?').run(restored, jobNo);
  addAudit(`Job "${job.summary}": On hold -> ${JOB_STATUSES[restored]}`, job.business_id, db);
  return { ok: true, job: getJob(jobNo, db)! };
}

export function cancelJob(
  jobNo: number,
  reason: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; warning?: string; job?: Job } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status === 5 || job.status === 7) return { ok: false, error: 'This job is closed' };
  const text = (reason || '').trim();
  if (!text) return { ok: false, error: 'Type a reason' };
  const billCount = (
    db.prepare('SELECT COUNT(*) AS n FROM bills WHERE job_no = ? AND voided_at IS NULL').get(jobNo) as {
      n: number;
    }
  ).n;
  db.transaction(() => {
    db.prepare('UPDATE jobs SET status = 7, cancel_reason = ? WHERE job_no = ?').run(text, jobNo);
    db.prepare('UPDATE tasks SET status = 3 WHERE job_no = ?').run(jobNo);
    addAudit(`Job "${job.summary}" cancelled: ${text}`, job.business_id, db);
  })();
  return {
    ok: true,
    job: getJob(jobNo, db)!,
    warning: billCount ? 'This job has linked bills. The bills were kept.' : undefined,
  };
}

const SAFE_JOB_PHOTO = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);

function isSafeJobPhotoName(fileName: string): boolean {
  return SAFE_JOB_PHOTO.has(path.extname(fileName || '').toLowerCase());
}

export function addJobPhotos(
  jobNo: number,
  photos: Array<{ fileName: string; fileBytes: Uint8Array; kind?: string }>,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: ReturnType<typeof getJob> } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (!photos.length) return { ok: true, job };
  for (const ph of photos) {
    if (!isSafeJobPhotoName(ph.fileName)) {
      return { ok: false, error: 'Only photo files can be attached' };
    }
  }
  const dir = path.join(getSubFilesDir('photos'), '..', 'jobs', String(jobNo));
  fs.mkdirSync(dir, { recursive: true });
  const ins = db.prepare('INSERT INTO job_photos (job_no, file_path, kind) VALUES (?, ?, ?)');
  for (const ph of photos) {
    const fullPath = path.join(dir, `${Date.now()}-${path.basename(ph.fileName)}`);
    fs.writeFileSync(fullPath, Buffer.from(ph.fileBytes));
    ins.run(jobNo, fullPath, ph.kind === 'after' ? 'after' : 'before');
  }
  return { ok: true, job: getJob(jobNo, db) };
}

export function openJobPhoto(
  photoId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; path?: string } {
  const row = db
    .prepare('SELECT file_path FROM job_photos WHERE id = ?')
    .get(photoId) as { file_path: string } | undefined;
  if (!row) return { ok: false, error: 'Photo not found' };
  const ext = path.extname(row.file_path).toLowerCase();
  if (!SAFE_JOB_PHOTO.has(ext)) return { ok: false, error: 'This file type cannot be opened' };
  if (!fs.existsSync(row.file_path)) return { ok: false, error: 'Photo is missing' };
  return { ok: true, path: row.file_path };
}

export function collectJobDeleteLinks(
  jobNo: number,
  db: Database.Database = getDb()
): string[] {
  const links: string[] = [];
  const invoices = db
    .prepare(
      `SELECT number FROM invoices WHERE job_no = ? ORDER BY id ASC`
    )
    .all(jobNo) as Array<{ number: string }>;
  for (const inv of invoices) {
    links.push(`Invoice ${inv.number}`);
  }
  const bills = db
    .prepare(`SELECT bill_no FROM bills WHERE job_no = ? ORDER BY bill_no ASC`)
    .all(jobNo) as Array<{ bill_no: number }>;
  for (const b of bills) {
    links.push(`Bill #${b.bill_no}`);
  }
  const tasks = db
    .prepare(
      `SELECT task_no, kind FROM tasks WHERE job_no = ? ORDER BY task_no ASC`
    )
    .all(jobNo) as Array<{ task_no: number; kind: string }>;
  for (const t of tasks) {
    links.push(t.kind === 'inspection' ? `Inspection task #${t.task_no}` : `Task #${t.task_no}`);
  }
  const jobRow = db
    .prepare(
      `SELECT inspection_task_no FROM jobs WHERE job_no = ?`
    )
    .get(jobNo) as { inspection_task_no: number | null } | undefined;
  if (jobRow?.inspection_task_no) {
    links.push(`Inspection #${jobRow.inspection_task_no} (created this job)`);
  }
  const txnViaInvoice = db
    .prepare(
      `SELECT DISTINCT t.audit_no, t.type
       FROM transactions t
       INNER JOIN invoices i ON i.id = t.invoice_id
       WHERE i.job_no = ?
       ORDER BY t.audit_no ASC`
    )
    .all(jobNo) as Array<{ audit_no: number; type: string }>;
  for (const t of txnViaInvoice) {
    links.push(`Transaction #${t.audit_no} (${t.type})`);
  }
  const txnViaBill = db
    .prepare(
      `SELECT DISTINCT t.audit_no, t.type
       FROM transactions t
       INNER JOIN bills b ON b.bill_no = t.bill_no
       WHERE b.job_no = ?
       ORDER BY t.audit_no ASC`
    )
    .all(jobNo) as Array<{ audit_no: number; type: string }>;
  for (const t of txnViaBill) {
    links.push(`Transaction #${t.audit_no} (${t.type})`);
  }
  const inspections = db
    .prepare(
      `SELECT task_no, template_snapshot_json FROM tasks WHERE kind = 'inspection'`
    )
    .all() as Array<{ task_no: number; template_snapshot_json: string }>;
  for (const insp of inspections) {
    try {
      const snap = parseInspectionSnapshot(insp.template_snapshot_json);
      for (const item of snap.checklist || []) {
        if (Number(item.job_no) === jobNo) {
          links.push(`Inspection #${insp.task_no} (item links this job)`);
          break;
        }
      }
    } catch {
      // ignore bad snapshot
    }
  }
  return links;
}

export function assessJobDelete(
  jobNo: number,
  db: Database.Database = getDb()
): { can_delete: boolean; links: string[]; message: string | null } {
  const job = getJob(jobNo, db);
  if (!job) {
    return { can_delete: false, links: [], message: 'Job not found' };
  }
  const links = collectJobDeleteLinks(jobNo, db);
  const unique = [...new Set(links)];
  if (unique.length) {
    return {
      can_delete: false,
      links: unique,
      message:
        'This job is linked to other records. Use Cancel job to close it instead of deleting.',
    };
  }
  return { can_delete: true, links: [], message: null };
}

export function deleteJob(
  jobNo: number,
  typedJobNo: string,
  db: Database.Database = getDb()
): {
  ok: boolean;
  error?: string;
  links?: string[];
  suggest_cancel?: boolean;
} {
  const no = Number(jobNo);
  if (!Number.isInteger(no) || no <= 0) return { ok: false, error: 'Job not found' };
  const job = getJob(no, db);
  if (!job) return { ok: false, error: 'Job not found' };
  if (!normalizeJobDeleteConfirmation(typedJobNo)) {
    return { ok: false, error: 'Type the job number to confirm' };
  }
  if (!jobDeleteConfirmationMatches(typedJobNo, no)) {
    return { ok: false, error: 'Job number does not match' };
  }
  const assessment = assessJobDelete(no, db);
  if (!assessment.can_delete) {
    return {
      ok: false,
      error: assessment.message || 'This job cannot be deleted',
      links: assessment.links,
      suggest_cancel: true,
    };
  }
  const photoPaths = (
    db.prepare('SELECT file_path FROM job_photos WHERE job_no = ?').all(no) as Array<{
      file_path: string;
    }>
  ).map((p) => p.file_path);
  const summary = job.summary || '';
  const quote = formatMoney(job.quote_total_cents || 0);

  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO retired_job_numbers (job_no) VALUES (?)').run(no);
    db.prepare('DELETE FROM jobs WHERE job_no = ?').run(no);
    addAudit(
      `Admin deleted job #${no} "${summary}" (quote ${quote})`,
      job.business_id,
      db
    );
  })();

  for (const fp of photoPaths) {
    try {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {
      // best-effort file cleanup
    }
  }
  return { ok: true };
}

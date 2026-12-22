import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getSubFilesDir } from '../db';
import { Job, PriceMode, Task } from '../../shared/types';
import { JOB_STATUSES } from '../../shared/constants';
import { addDaysISO, calcDocumentLine, getTodayISO } from '../../shared/calc';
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

const JOB_LIST_COLS = `j.job_no, j.business_id, j.summary, j.description, j.property_id, j.client_id,
  j.assigned_contact_id, j.created_at, j.created_at AS created_date, j.due_date, j.status, j.priority,
  j.quote_price_mode, j.quote_net_cents, j.quote_gst_cents, j.quote_total_cents, j.cost_cents,
  j.reported_by, j.access, j.work_order_notes, j.completion_report, j.template_name,
  p.address AS property_address,
  p.building_name AS property_building,
  c.name AS client_name,
  a.name AS assigned_name`;

export function listJobsPage(
  businessId: number,
  query: PageQuery & {
    status?: number;
    activeOnly?: boolean;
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
    where += ' AND j.status < 4';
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

export function getJob(jobNo: number, db: Database.Database = getDb()): (Job & { photos: string[]; linked_bills_total_cents: number }) | null {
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
  const photos = (
    db.prepare('SELECT file_path FROM job_photos WHERE job_no = ? ORDER BY id ASC').all(jobNo) as Array<{
      file_path: string;
    }>
  ).map((r) => r.file_path);
  const billSum = (
    db
      .prepare('SELECT COALESCE(SUM(total_cents), 0) as s FROM bills WHERE job_no = ?')
      .get(jobNo) as { s: number }
  ).s;
  return { ...row, photos, linked_bills_total_cents: billSum };
}

export function createJob(
  input: {
    property_id: number;
    assigned_contact_id?: number | null;
    due_date?: string | null;
    priority?: string;
    summary: string;
    description?: string;
    reported_by?: string;
    access?: string;
    work_order_notes?: string;
    template_name?: string;
    photos?: Array<{ fileName: string; fileBytes: Uint8Array }>;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: Job } {
  const summary = (input.summary || '').trim();
  if (!input.property_id || !summary) {
    return { ok: false, error: 'Choose a property and type a summary' };
  }
  const prop = db
    .prepare('SELECT id, business_id, owner_contact_id FROM properties WHERE id = ?')
    .get(input.property_id) as
    | { id: number; business_id: number; owner_contact_id: number }
    | undefined;
  if (!prop) return { ok: false, error: 'Choose a property and type a summary' };

  const settings = getAllSettings(db);
  const priority = input.priority || settings.default_job_priority || 'Medium';

  // File I/O outside the DB transaction
  const pendingPhotos: string[] = [];
  if (input.photos && input.photos.length > 0) {
    const dir = path.join(getSubFilesDir('photos'), '..', 'jobs', `pending-${Date.now()}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const ph of input.photos) {
      const fullPath = path.join(dir, `${Date.now()}-${path.basename(ph.fileName)}`);
      fs.writeFileSync(fullPath, Buffer.from(ph.fileBytes));
      pendingPhotos.push(fullPath);
    }
  }

  const jobNo = db.transaction(() => {
    const no = nextCounter('next_job_no', db);
    db.prepare(
      `INSERT INTO jobs
       (job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
        due_date, priority, status, quote_price_mode, quote_net_cents, quote_gst_cents,
        quote_total_cents, cost_cents, reported_by, access, work_order_notes, completion_report, template_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, 0, 0, ?, ?, ?, '', ?)`
    ).run(
      no,
      prop.business_id,
      summary,
      input.description || '',
      prop.id,
      prop.owner_contact_id,
      input.assigned_contact_id || null,
      input.due_date || null,
      priority,
      settings.default_price_mode || 'inclusive',
      input.reported_by || 'Client',
      input.access || 'Client',
      input.work_order_notes || '',
      input.template_name || ''
    );
    if (pendingPhotos.length) {
      const insPhoto = db.prepare('INSERT INTO job_photos (job_no, file_path) VALUES (?, ?)');
      for (const fullPath of pendingPhotos) {
        insPhoto.run(no, fullPath);
      }
    }
    addAudit(`Admin created job #${no}`, prop.business_id, db);
    return no;
  }).immediate();

  return { ok: true, job: getJob(jobNo, db)! };
}

export function advanceJob(
  jobNo: number,
  payload: {
    quote_amount_cents?: number;
    quote_price_mode?: PriceMode;
    assigned_contact_id?: number;
    due_date?: string;
    completion_report?: string;
    cost_cents?: number;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job?: Job; createdInvoiceNumber?: string } {
  const job = getJob(jobNo, db);
  if (!job) return { ok: false, error: 'Job not found' };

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

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE jobs SET status = 3, assigned_contact_id = ?, due_date = ? WHERE job_no = ?'
      ).run(assignee.id, dueDate, jobNo);

      const taskNo = nextCounter('next_task_no', db);
      db.prepare(
        `INSERT INTO tasks
         (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
          due_date, due_hour, status, priority, job_no)
         VALUES (?, ?, ?, ?, ?, '', ?, ?, 9, 0, ?, ?)`
      ).run(
        taskNo,
        job.business_id,
        `Job #${jobNo}: ${job.summary}`,
        job.property_id,
        job.client_id,
        assignee.id,
        dueDate,
        job.priority,
        jobNo
      );

      addAudit(`Job "${job.summary}": ${fromStatus} -> ${JOB_STATUSES[3]}`, job.business_id, db);
    });
    tx();
    return { ok: true, job: getJob(jobNo, db)! };
  }

  if (job.status === 3) {
    const linkedBillTotal = (
      db
        .prepare('SELECT COALESCE(SUM(total_cents), 0) as s FROM bills WHERE job_no = ?')
        .get(jobNo) as { s: number }
    ).s;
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
    const biz = db
      .prepare('SELECT next_invoice_no FROM businesses WHERE id = ?')
      .get(job.business_id) as { next_invoice_no: number };
    const invNum = String(biz.next_invoice_no).padStart(7, '0');
    const client = db
      .prepare('SELECT payment_terms_days FROM contacts WHERE id = ?')
      .get(job.client_id) as { payment_terms_days: number | null } | undefined;
    const termsDays = client?.payment_terms_days ?? Number(settings.payment_terms_days || 14);
    const dueDate = addDaysISO(today, termsDays);

    const gstCode = db
      .prepare("SELECT id FROM tax_codes WHERE name = 'GST' LIMIT 1")
      .get() as { id: number } | undefined;
    const gstFreeCode = db
      .prepare("SELECT id FROM tax_codes WHERE name = 'GST free' LIMIT 1")
      .get() as { id: number } | undefined;
    const rateUsed =
      job.quote_price_mode === 'inclusive' ? getEffectiveTaxRate(gstCode?.id, db) : 0;
    const taxCodeId =
      job.quote_price_mode === 'inclusive' ? gstCode?.id || null : gstFreeCode?.id || null;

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
          job.quote_price_mode,
          job.quote_net_cents,
          job.quote_gst_cents,
          job.quote_total_cents
        );
      const invId = Number(res.lastInsertRowid);
      db.prepare(
        `INSERT INTO invoice_lines
         (invoice_id, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
      ).run(
        invId,
        job.summary,
        job.quote_net_cents,
        taxCodeId,
        rateUsed,
        job.quote_net_cents,
        job.quote_gst_cents,
        job.quote_total_cents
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
  t.assignee_contact_id, t.due_date, t.due_hour, t.status, t.priority, t.job_no,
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
    job_no?: number | null;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  const summary = (input.summary || '').trim();
  if (!summary) return { ok: false, error: 'Type a summary' };
  const assigneeContactId = resolveAssigneeContactId(
    input.business_id,
    input.assignee_contact_id,
    input.assignee,
    db
  );

  if (input.task_no) {
    db.prepare(
      `UPDATE tasks
       SET summary = ?, property_id = ?, contact_id = ?, assignee = '',
           assignee_contact_id = ?,
           due_date = ?, due_hour = ?, status = ?, priority = ?
       WHERE task_no = ?`
    ).run(
      summary,
      input.property_id || null,
      input.contact_id || null,
      assigneeContactId,
      input.due_date || null,
      input.due_hour || null,
      input.status ?? 0,
      input.priority || 'Medium',
      input.task_no
    );
    addAudit(`Admin updated task #${input.task_no}`, input.business_id, db);
    return { ok: true, task: listTasksPage(input.business_id, { q: summary, limit: 1 }, db).rows[0] };
  }

  const taskNo = nextCounter('next_task_no', db);
  db.prepare(
    `INSERT INTO tasks
     (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
      due_date, due_hour, status, priority, job_no)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)`
  ).run(
    taskNo,
    input.business_id,
    summary,
    input.property_id || null,
    input.contact_id || null,
    assigneeContactId,
    input.due_date || null,
    input.due_hour || null,
    input.status ?? 0,
    input.priority || 'Medium',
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
): { ok: boolean; task?: Task } {
  db.prepare('UPDATE tasks SET status = ? WHERE task_no = ?').run(status, taskNo);
  const t = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task;
  if (t) {
    addAudit(`Admin updated task #${taskNo} status`, t.business_id, db);
  }
  return { ok: true, task: t };
}

export function listPresetTemplates(
  businessId: number,
  kind: 'task' | 'job',
  db: Database.Database = getDb()
): Array<{ id: number; name: string; payload: Record<string, unknown> }> {
  const rows = db
    .prepare(
      'SELECT id, name, payload_json FROM preset_templates WHERE business_id = ? AND kind = ? ORDER BY id ASC'
    )
    .all(businessId, kind) as Array<{ id: number; name: string; payload_json: string }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    payload: JSON.parse(r.payload_json || '{}'),
  }));
}

export function savePresetTemplate(
  businessId: number,
  kind: 'task' | 'job',
  name: string,
  payload: Record<string, unknown>,
  db: Database.Database = getDb()
): { ok: boolean } {
  if (!name.trim()) return { ok: false };
  db.prepare(
    'INSERT INTO preset_templates (business_id, kind, name, payload_json) VALUES (?, ?, ?, ?)'
  ).run(businessId, kind, name.trim(), JSON.stringify(payload));
  return { ok: true };
}

export function deletePresetTemplate(id: number, db: Database.Database = getDb()): { ok: boolean } {
  db.prepare('DELETE FROM preset_templates WHERE id = ?').run(id);
  return { ok: true };
}

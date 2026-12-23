import Database from 'better-sqlite3';
import { getDb } from '../db';
import { addDaysISO, formatDateAU, getTodayISO } from '../../shared/calc';
import { escapeCsvCell } from '../../shared/csv';
import {
  HistoryFilters,
  HistoryRow,
  HistoryType,
  inspectionStatusLabel,
  jobStatusLabel,
  weekStartMonday,
} from '../../shared/history';
import { TABLE_PAGE_SIZE } from '../../shared/paging';

const JOB_DATE = `COALESCE(NULLIF(j.due_date, ''), substr(j.created_at, 1, 10))`;
const INSPECTION_DATE = `COALESCE(NULLIF(t.due_date, ''), substr(t.created_at, 1, 10))`;

function asType(value: unknown): HistoryType {
  return value === 'job' || value === 'inspection' ? value : 'all';
}

function jobStatusFilter(status: string | undefined): { sql: string; params: unknown[] } {
  if (!status || status === 'all') return { sql: '', params: [] };
  if (status === 'open') return { sql: ' AND j.status IN (0, 1, 2, 3)', params: [] };
  if (status === 'closed') return { sql: ' AND j.status IN (5, 7)', params: [] };
  const n = Number(status);
  if (Number.isInteger(n)) return { sql: ' AND j.status = ?', params: [n] };
  return { sql: '', params: [] };
}

function inspectionStatusFilter(status: string | undefined): { sql: string; params: unknown[] } {
  if (!status || status === 'all') return { sql: '', params: [] };
  if (status === 'open') return { sql: ' AND t.status < 3', params: [] };
  if (status === 'closed') return { sql: ' AND t.status IN (3, 4)', params: [] };
  const n = Number(status);
  if (Number.isInteger(n)) return { sql: ' AND t.status = ?', params: [n] };
  return { sql: '', params: [] };
}

function historySql(
  businessId: number,
  filters: HistoryFilters
): { sql: string; params: unknown[] } {
  const type = asType(filters.type);
  const parts: string[] = [];
  const params: unknown[] = [];

  if (type !== 'inspection') {
    let where = 'WHERE j.business_id = ?';
    const jobParams: unknown[] = [businessId];
    if (filters.propertyId) {
      where += ' AND j.property_id = ?';
      jobParams.push(Number(filters.propertyId));
    }
    if (filters.contactId) {
      where += ' AND (j.client_id = ? OR j.assigned_contact_id = ?)';
      jobParams.push(Number(filters.contactId), Number(filters.contactId));
    }
    if (filters.personId) {
      where += ' AND j.assigned_contact_id = ?';
      jobParams.push(Number(filters.personId));
    }
    if (filters.from) {
      where += ` AND ${JOB_DATE} >= ?`;
      jobParams.push(filters.from);
    }
    if (filters.to) {
      where += ` AND ${JOB_DATE} <= ?`;
      jobParams.push(filters.to);
    }
    const status = jobStatusFilter(filters.status);
    where += status.sql;
    jobParams.push(...status.params);
    parts.push(
      `SELECT 'job' AS kind, j.job_no AS no, ${JOB_DATE} AS date, j.summary,
              j.property_id, IFNULL(p.address, '') AS property_address,
              j.assigned_contact_id AS person_id, IFNULL(a.name, 'Unassigned') AS person_name,
              j.status
       FROM jobs j
       LEFT JOIN properties p ON p.id = j.property_id
       LEFT JOIN contacts a ON a.id = j.assigned_contact_id
       ${where}`
    );
    params.push(...jobParams);
  }

  if (type !== 'job') {
    let where = `WHERE t.business_id = ? AND t.kind = 'inspection'`;
    const taskParams: unknown[] = [businessId];
    if (filters.propertyId) {
      where += ' AND t.property_id = ?';
      taskParams.push(Number(filters.propertyId));
    }
    if (filters.contactId) {
      where += ' AND (t.contact_id = ? OR t.assignee_contact_id = ?)';
      taskParams.push(Number(filters.contactId), Number(filters.contactId));
    }
    if (filters.personId) {
      where += ' AND t.assignee_contact_id = ?';
      taskParams.push(Number(filters.personId));
    }
    if (filters.from) {
      where += ` AND ${INSPECTION_DATE} >= ?`;
      taskParams.push(filters.from);
    }
    if (filters.to) {
      where += ` AND ${INSPECTION_DATE} <= ?`;
      taskParams.push(filters.to);
    }
    const status = inspectionStatusFilter(filters.status);
    where += status.sql;
    taskParams.push(...status.params);
    parts.push(
      `SELECT 'inspection' AS kind, t.task_no AS no, ${INSPECTION_DATE} AS date, t.summary,
              t.property_id, IFNULL(p.address, '') AS property_address,
              t.assignee_contact_id AS person_id,
              COALESCE(ac.name, 'Unassigned') AS person_name,
              t.status
       FROM tasks t
       LEFT JOIN properties p ON p.id = t.property_id
       LEFT JOIN contacts ac ON ac.id = t.assignee_contact_id
       ${where}`
    );
    params.push(...taskParams);
  }

  return {
    sql: parts.join(' UNION ALL '),
    params,
  };
}

function mapRow(row: Record<string, unknown>): HistoryRow {
  const kind = row.kind === 'inspection' ? 'inspection' : 'job';
  const status = Number(row.status);
  return {
    kind,
    no: Number(row.no),
    date: String(row.date || ''),
    summary: String(row.summary || ''),
    property_id: row.property_id == null ? null : Number(row.property_id),
    property_address: String(row.property_address || ''),
    person_id: row.person_id == null ? null : Number(row.person_id),
    person_name: String(row.person_name || 'Unassigned'),
    status,
    status_label: kind === 'job' ? jobStatusLabel(status) : inspectionStatusLabel(status),
  };
}

export function listHistory(
  businessId: number,
  filters: HistoryFilters = {},
  db: Database.Database = getDb()
): { rows: HistoryRow[]; total: number; page: number } {
  const built = historySql(businessId, filters);
  if (!built.sql) return { rows: [], total: 0, page: 1 };
  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM (${built.sql})`).get(...built.params) as { n: number }
  ).n;
  const page = Math.max(1, Number(filters.page || 1));
  const limit = filters.exportAll ? 1_000_000 : Math.max(1, Number(filters.limit || TABLE_PAGE_SIZE));
  const offset = filters.exportAll ? 0 : (page - 1) * limit;
  const rows = db
    .prepare(
      `SELECT * FROM (${built.sql})
       ORDER BY date DESC, kind ASC, no DESC
       LIMIT ? OFFSET ?`
    )
    .all(...built.params, limit, offset) as Array<Record<string, unknown>>;
  return { rows: rows.map(mapRow), total, page };
}

export function historyCsv(
  businessId: number,
  filters: HistoryFilters = {},
  db: Database.Database = getDb()
): string {
  const { rows } = listHistory(businessId, { ...filters, exportAll: true }, db);
  const header = ['Type', 'No', 'Date', 'Summary', 'Property', 'Person', 'Status'];
  const lines = [
    header.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [
        row.kind === 'job' ? 'Job' : 'Inspection',
        row.no,
        formatDateAU(row.date),
        row.summary,
        row.property_address,
        row.person_name,
        row.status_label,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return lines.join('\n');
}

export function historyHtml(
  businessId: number,
  filters: HistoryFilters = {},
  title = 'Job and inspection history',
  db: Database.Database = getDb()
): string {
  const { rows, total } = listHistory(businessId, { ...filters, exportAll: true }, db);
  const body = rows
    .map(
      (row) =>
        `<tr><td>${row.kind === 'job' ? 'Job' : 'Inspection'}</td><td>${row.no}</td><td>${formatDateAU(row.date)}</td><td>${escapeHtml(row.summary)}</td><td>${escapeHtml(row.property_address)}</td><td>${escapeHtml(row.person_name)}</td><td>${escapeHtml(row.status_label)}</td></tr>`
    )
    .join('');
  return `<div class="pp"><div class="tt">${escapeHtml(title)}</div>
    <p>${total} matching row(s)</p>
    <table><tr><th>Type</th><th>No</th><th>Date</th><th>Summary</th><th>Property</th><th>Person</th><th>Status</th></tr>${body}</table>
  </div>`;
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function getWorkloadCounts(
  businessId: number,
  db: Database.Database = getDb(),
  today = getTodayISO()
): { unassigned: number; overdue: number } {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN (0, 1, 2, 3) AND assigned_contact_id IS NULL THEN 1 ELSE 0 END), 0) AS unassigned,
         COALESCE(SUM(CASE WHEN status IN (0, 1, 2, 3) AND due_date IS NOT NULL AND due_date <> '' AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue
       FROM jobs WHERE business_id = ?`
    )
    .get(today, businessId) as { unassigned: number; overdue: number };
  return { unassigned: Number(row.unassigned) || 0, overdue: Number(row.overdue) || 0 };
}

export function getWorkload(
  businessId: number,
  weekStart?: string,
  db: Database.Database = getDb()
): {
  week_start: string;
  week_end: string;
  people: Array<{
    person_id: number;
    person_name: string;
    jobs: number;
    inspections: number;
    total: number;
  }>;
  unassigned: number;
  overdue: number;
  unassigned_rows: HistoryRow[];
  overdue_rows: HistoryRow[];
} {
  const today = getTodayISO();
  const start = weekStartMonday(weekStart || today);
  const end = addDaysISO(start, 6);
  const counts = getWorkloadCounts(businessId, db, today);
  const jobPeople = db
    .prepare(
      `SELECT j.assigned_contact_id AS person_id, IFNULL(a.name, 'Unknown') AS person_name, COUNT(*) AS jobs
       FROM jobs j
       LEFT JOIN contacts a ON a.id = j.assigned_contact_id
       WHERE j.business_id = ? AND j.assigned_contact_id IS NOT NULL
         AND j.status NOT IN (6, 7)
         AND ${JOB_DATE} >= ? AND ${JOB_DATE} <= ?
       GROUP BY j.assigned_contact_id`
    )
    .all(businessId, start, end) as Array<{ person_id: number; person_name: string; jobs: number }>;
  const inspectionPeople = db
    .prepare(
      `SELECT t.assignee_contact_id AS person_id, IFNULL(a.name, 'Unknown') AS person_name, COUNT(*) AS inspections
       FROM tasks t
       LEFT JOIN contacts a ON a.id = t.assignee_contact_id
       WHERE t.business_id = ? AND t.kind = 'inspection' AND t.assignee_contact_id IS NOT NULL
         AND t.status <> 4
         AND ${INSPECTION_DATE} >= ? AND ${INSPECTION_DATE} <= ?
       GROUP BY t.assignee_contact_id`
    )
    .all(businessId, start, end) as Array<{
    person_id: number;
    person_name: string;
    inspections: number;
  }>;
  const peopleMap = new Map<
    number,
    { person_id: number; person_name: string; jobs: number; inspections: number; total: number }
  >();
  for (const row of jobPeople) {
    peopleMap.set(Number(row.person_id), {
      person_id: Number(row.person_id),
      person_name: String(row.person_name),
      jobs: Number(row.jobs) || 0,
      inspections: 0,
      total: Number(row.jobs) || 0,
    });
  }
  for (const row of inspectionPeople) {
    const id = Number(row.person_id);
    const current = peopleMap.get(id) || {
      person_id: id,
      person_name: String(row.person_name),
      jobs: 0,
      inspections: 0,
      total: 0,
    };
    current.inspections = Number(row.inspections) || 0;
    current.total = current.jobs + current.inspections;
    if (!current.person_name || current.person_name === 'Unknown') {
      current.person_name = String(row.person_name);
    }
    peopleMap.set(id, current);
  }
  const people = [...peopleMap.values()].sort((a, b) => a.person_name.localeCompare(b.person_name));
  const unassignedRows = listHistory(
    businessId,
    { type: 'job', status: 'open', exportAll: true },
    db
  ).rows.filter((row) => !row.person_id);
  const overdueRows = (
    db
      .prepare(
        `SELECT 'job' AS kind, j.job_no AS no, j.due_date AS date, j.summary,
                j.property_id, IFNULL(p.address, '') AS property_address,
                j.assigned_contact_id AS person_id, IFNULL(a.name, 'Unassigned') AS person_name,
                j.status
         FROM jobs j
         LEFT JOIN properties p ON p.id = j.property_id
         LEFT JOIN contacts a ON a.id = j.assigned_contact_id
         WHERE j.business_id = ? AND j.status IN (0, 1, 2, 3)
           AND j.due_date IS NOT NULL AND j.due_date <> '' AND j.due_date < ?
         ORDER BY j.due_date ASC, j.job_no ASC`
      )
      .all(businessId, today) as Array<Record<string, unknown>>
  ).map(mapRow);
  return {
    week_start: start,
    week_end: end,
    people,
    unassigned: counts.unassigned,
    overdue: counts.overdue,
    unassigned_rows: unassignedRows,
    overdue_rows: overdueRows,
  };
}

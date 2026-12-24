import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getFilesDir } from '../db';
import { Task } from '../../shared/types';
import { getTodayISO } from '../../shared/calc';
import {
  InspectionRepeat,
  InspectionSnapshot,
  buildInspectionSnapshot,
  failedInspectionItems,
  hourFromDueTime,
  isInspectionRepeat,
  missingFailedItemProof,
  missingInspectionResults,
  nextInspectionDate,
  parseInspectionSnapshot,
} from '../../shared/inspections';
import { missingRequiredFields } from '../../shared/jobTemplates';
import { negativeCustomFieldError } from '../../shared/nonNegative';
import { addAudit } from './audit';
import { nextCounter } from './settings';
import { createJob, listPresetTemplates, listTasksPage } from './jobs';

const SAFE_PHOTO = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);

export type InspectionPhoto = {
  id: number;
  item_id: string;
  file_path: string;
  created_at: string;
  missing?: boolean;
  thumb_data_url?: string;
};

function isSafePhotoName(fileName: string): boolean {
  return SAFE_PHOTO.has(path.extname(fileName || '').toLowerCase());
}

function inspectionDir(taskNo: number): string {
  return path.join(getFilesDir(), 'inspections', String(taskNo));
}

function loadTask(taskNo: number, db: Database.Database): Task | undefined {
  return listTasksPage(
    (
      db.prepare('SELECT business_id FROM tasks WHERE task_no = ?').get(taskNo) as
        | { business_id: number }
        | undefined
    )?.business_id || 0,
    { q: String(taskNo), limit: 20 },
    db
  ).rows.find((row) => row.task_no === taskNo);
}

function listInspectionPhotos(taskNo: number, db: Database.Database): InspectionPhoto[] {
  const rows = db
    .prepare(
      `SELECT id, item_id, file_path, created_at
       FROM inspection_photos WHERE task_no = ? ORDER BY id ASC`
    )
    .all(taskNo) as Array<{ id: number; item_id: string; file_path: string; created_at: string }>;
  return rows.map((row) => ({
    ...row,
    missing: !fs.existsSync(row.file_path),
  }));
}

function photoCountsByItem(photos: InspectionPhoto[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const photo of photos) {
    if (photo.missing) continue;
    counts[photo.item_id] = (counts[photo.item_id] || 0) + 1;
  }
  return counts;
}

function syncItemPhotoId(snapshot: InspectionSnapshot, itemId: string, photos: InspectionPhoto[]): void {
  const item = snapshot.checklist.find((row) => row.id === itemId);
  if (!item) return;
  const first = photos.find((photo) => photo.item_id === itemId && !photo.missing);
  item.photo_id = first ? first.id : null;
}

export function resizeInspectionPhoto(
  filePath: string,
  maxWidth: number,
  quality = 55
): { dataUrl?: string; missing?: boolean } {
  if (!filePath || !fs.existsSync(filePath)) return { missing: true };
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      nativeImage?: {
        createFromPath: (p: string) => {
          isEmpty: () => boolean;
          getSize: () => { width: number; height: number };
          resize: (opts: { width: number; quality?: string }) => { toJPEG: (q: number) => Buffer };
          toJPEG: (q: number) => Buffer;
        };
      };
    };
    const nativeImage = electron?.nativeImage;
    if (nativeImage) {
      const img = nativeImage.createFromPath(filePath);
      if (!img.isEmpty()) {
        const size = img.getSize();
        const resized = size.width > maxWidth ? img.resize({ width: maxWidth, quality: 'good' }) : img;
        const jpeg = resized.toJPEG(quality);
        if (jpeg?.length) {
          return { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` };
        }
      }
    }
  } catch {
    // Tests and non-Electron runs fall back to the original bytes.
  }
  try {
    const buf = fs.readFileSync(filePath);
    const ext = path.extname(filePath).replace('.', '').toLowerCase() || 'jpeg';
    const mime = ext === 'jpg' ? 'jpeg' : ext;
    return { dataUrl: `data:image/${mime};base64,${buf.toString('base64')}` };
  } catch {
    return { missing: true };
  }
}

export function getInspection(
  taskNo: number,
  db: Database.Database = getDb()
): (Task & { snapshot: InspectionSnapshot; photos: InspectionPhoto[] }) | null {
  const row = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task | undefined;
  if (!row || row.kind !== 'inspection') return null;
  const listed = loadTask(taskNo, db) || row;
  const photos = listInspectionPhotos(taskNo, db).map((photo) => {
    if (photo.missing) return photo;
    const thumb = resizeInspectionPhoto(photo.file_path, 96, 45);
    return { ...photo, thumb_data_url: thumb.dataUrl, missing: Boolean(thumb.missing) };
  });
  return {
    ...listed,
    snapshot: parseInspectionSnapshot(row.template_snapshot_json),
    photos,
  };
}

function requireOpenInspection(taskNo: number, db: Database.Database): Task | { error: string } {
  const row = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task | undefined;
  if (!row || row.kind !== 'inspection') return { error: 'Inspection not found' };
  if (row.status === 3) return { error: 'This inspection is complete' };
  if (row.status === 4) return { error: 'This inspection is cancelled' };
  return row;
}

function resolveInspector(
  businessId: number,
  inspectorId: number | null | undefined,
  db: Database.Database
): { id: number; name: string } | null {
  if (!inspectorId) return null;
  const row = db
    .prepare(
      `SELECT id, name FROM contacts
       WHERE id = ? AND business_id = ? AND archived = 0 AND type IN ('Employee', 'Contractor')`
    )
    .get(inspectorId, businessId) as { id: number; name: string } | undefined;
  return row || null;
}

export function saveInspection(
  input: {
    business_id: number;
    template_id: number;
    property_id: number;
    inspector_contact_id: number;
    due_date: string;
    due_time?: string;
    repeat_rule?: string;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  if (!input.template_id) return { ok: false, error: 'Choose a template' };
  if (!input.property_id) return { ok: false, error: 'Choose a property' };
  if (!input.due_date) return { ok: false, error: 'Choose a date' };
  const repeat: InspectionRepeat = isInspectionRepeat(input.repeat_rule) ? input.repeat_rule : 'once';
  const inspector = resolveInspector(input.business_id, input.inspector_contact_id, db);
  if (!inspector) return { ok: false, error: 'Choose an inspector' };
  const property = db
    .prepare('SELECT id, owner_contact_id, address FROM properties WHERE id = ? AND business_id = ?')
    .get(input.property_id, input.business_id) as
    | { id: number; owner_contact_id: number; address: string }
    | undefined;
  if (!property) return { ok: false, error: 'Choose a property' };
  const template = listPresetTemplates(input.business_id, 'job', db).find((row) => row.id === input.template_id);
  if (!template) return { ok: false, error: 'Choose a template' };
  const snapshot = buildInspectionSnapshot({
    id: template.id,
    name: template.name,
    job_type: template.job_type,
    custom_fields: template.custom_fields,
    checklist: template.checklist,
  });
  const dueTime = String(input.due_time || '').trim();
  const dueHour = hourFromDueTime(dueTime);
  const taskNo = nextCounter('next_task_no', db);
  db.prepare(
    `INSERT INTO tasks
     (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
      due_date, due_hour, status, priority, job_no, kind, template_id, template_name,
      template_snapshot_json, repeat_rule, series_id, next_created, due_time, cancel_reason)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, 0, 'Medium', NULL, 'inspection', ?, ?, ?, ?, ?, 0, ?, '')`
  ).run(
    taskNo,
    input.business_id,
    template.name,
    property.id,
    property.owner_contact_id,
    inspector.id,
    input.due_date,
    dueHour,
    template.id,
    template.name,
    JSON.stringify(snapshot),
    repeat,
    taskNo,
    dueTime
  );
  addAudit(`Admin scheduled inspection #${taskNo}`, input.business_id, db);
  return { ok: true, task: loadTask(taskNo, db) };
}

export function updateInspection(
  taskNo: number,
  input: {
    template_id?: number;
    property_id?: number;
    inspector_contact_id?: number;
    due_date?: string;
    due_time?: string;
    repeat_rule?: string;
  },
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  const current = requireOpenInspection(taskNo, db);
  if ('error' in current) return { ok: false, error: current.error };
  const propertyId = input.property_id ?? current.property_id;
  const inspectorId = input.inspector_contact_id ?? current.assignee_contact_id;
  const dueDate = input.due_date ?? current.due_date;
  const dueTime = input.due_time !== undefined ? String(input.due_time || '').trim() : current.due_time || '';
  const repeat: InspectionRepeat = isInspectionRepeat(input.repeat_rule)
    ? input.repeat_rule
    : isInspectionRepeat(current.repeat_rule)
      ? current.repeat_rule
      : 'once';
  if (!propertyId) return { ok: false, error: 'Choose a property' };
  if (!dueDate) return { ok: false, error: 'Choose a date' };
  const inspector = resolveInspector(current.business_id, inspectorId, db);
  if (!inspector) return { ok: false, error: 'Choose an inspector' };
  const property = db
    .prepare('SELECT id, owner_contact_id FROM properties WHERE id = ? AND business_id = ?')
    .get(propertyId, current.business_id) as { id: number; owner_contact_id: number } | undefined;
  if (!property) return { ok: false, error: 'Choose a property' };

  let templateId = current.template_id || null;
  let templateName = current.template_name || current.summary;
  let snapshotJson = current.template_snapshot_json || '';
  let summary = current.summary;
  if (input.template_id && input.template_id !== current.template_id) {
    const template = listPresetTemplates(current.business_id, 'job', db).find(
      (row) => row.id === input.template_id
    );
    if (!template) return { ok: false, error: 'Choose a template' };
    const snapshot = buildInspectionSnapshot({
      id: template.id,
      name: template.name,
      job_type: template.job_type,
      custom_fields: template.custom_fields,
      checklist: template.checklist,
    });
    templateId = template.id;
    templateName = template.name;
    snapshotJson = JSON.stringify(snapshot);
    summary = template.name;
  }

  db.prepare(
    `UPDATE tasks
     SET summary = ?, property_id = ?, contact_id = ?, assignee_contact_id = ?,
         due_date = ?, due_hour = ?, due_time = ?, repeat_rule = ?,
         template_id = ?, template_name = ?, template_snapshot_json = ?
     WHERE task_no = ?`
  ).run(
    summary,
    property.id,
    property.owner_contact_id,
    inspector.id,
    dueDate,
    hourFromDueTime(dueTime),
    dueTime,
    repeat,
    templateId,
    templateName,
    snapshotJson,
    taskNo
  );
  addAudit(`Admin updated inspection #${taskNo}`, current.business_id, db);
  return { ok: true, task: loadTask(taskNo, db) };
}

export function rescheduleInspection(
  taskNo: number,
  dueDate: string,
  dueTime: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  return updateInspection(taskNo, { due_date: dueDate, due_time: dueTime }, db);
}

export function saveInspectionChecklist(
  taskNo: number,
  snapshot: InspectionSnapshot,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  const current = requireOpenInspection(taskNo, db);
  if ('error' in current) return { ok: false, error: current.error };
  const existing = parseInspectionSnapshot(current.template_snapshot_json);
  const fieldError = negativeCustomFieldError(existing.custom_fields, snapshot.values || existing.values);
  if (fieldError) return { ok: false, error: fieldError };
  const photos = listInspectionPhotos(taskNo, db);
  const next: InspectionSnapshot = {
    ...existing,
    values: snapshot.values || existing.values,
    checklist: existing.checklist.map((item) => {
      const incoming = (snapshot.checklist || []).find((row) => row.id === item.id);
      if (!incoming) return item;
      const firstPhoto = photos.find((photo) => photo.item_id === item.id && !photo.missing);
      return {
        ...item,
        result: incoming.result === 'Pass' || incoming.result === 'Fail' || incoming.result === 'N/A' ? incoming.result : '',
        note: String(incoming.note || ''),
        photo_id: firstPhoto ? firstPhoto.id : item.photo_id,
        job_no: item.job_no,
      };
    }),
  };
  db.prepare('UPDATE tasks SET template_snapshot_json = ?, status = CASE WHEN status = 0 THEN 1 ELSE status END WHERE task_no = ?').run(
    JSON.stringify(next),
    taskNo
  );
  return { ok: true, task: loadTask(taskNo, db) };
}

function existingNextInspection(current: Task, db: Database.Database): number | undefined {
  const seriesId = current.series_id || current.task_no;
  const row = db
    .prepare(
      `SELECT task_no FROM tasks
       WHERE series_id = ? AND task_no <> ? AND kind = 'inspection' AND status < 3
       ORDER BY task_no ASC LIMIT 1`
    )
    .get(seriesId, current.task_no) as { task_no: number } | undefined;
  return row?.task_no;
}

function createNextInspection(current: Task, db: Database.Database): number | undefined {
  if (Number(current.series_stopped) === 1) {
    db.prepare('UPDATE tasks SET next_created = 1 WHERE task_no = ?').run(current.task_no);
    return undefined;
  }
  const already = existingNextInspection(current, db);
  if (already) {
    db.prepare('UPDATE tasks SET next_created = 1 WHERE task_no = ?').run(current.task_no);
    return already;
  }
  if (current.next_created) return undefined;
  const repeat = isInspectionRepeat(current.repeat_rule) ? current.repeat_rule : 'once';
  const nextDate = current.due_date ? nextInspectionDate(current.due_date, repeat) : null;
  if (!nextDate) {
    db.prepare('UPDATE tasks SET next_created = 1 WHERE task_no = ?').run(current.task_no);
    return undefined;
  }
  const source = parseInspectionSnapshot(current.template_snapshot_json);
  const snapshot = buildInspectionSnapshot({
    id: current.template_id,
    name: current.template_name || current.summary,
    job_type: source.job_type,
    custom_fields: source.custom_fields,
    checklist: source.checklist.map((item) => ({ id: item.id, text: item.text })),
  });
  const taskNo = nextCounter('next_task_no', db);
  db.prepare(
    `INSERT INTO tasks
     (task_no, business_id, summary, property_id, contact_id, assignee, assignee_contact_id,
      due_date, due_hour, status, priority, job_no, kind, template_id, template_name,
      template_snapshot_json, repeat_rule, series_id, next_created, due_time, cancel_reason)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, 0, ?, NULL, 'inspection', ?, ?, ?, ?, ?, 0, ?, '')`
  ).run(
    taskNo,
    current.business_id,
    current.summary,
    current.property_id,
    current.contact_id,
    current.assignee_contact_id,
    nextDate,
    current.due_hour,
    current.priority || 'Medium',
    current.template_id,
    current.template_name || current.summary,
    JSON.stringify(snapshot),
    repeat,
    current.series_id || current.task_no,
    current.due_time || ''
  );
  db.prepare('UPDATE tasks SET next_created = 1 WHERE task_no = ?').run(current.task_no);
  addAudit(`Admin scheduled next inspection #${taskNo} from #${current.task_no}`, current.business_id, db);
  return taskNo;
}

function jobDueDate(inspectionDue: string | null | undefined): string | null {
  const today = getTodayISO();
  if (!inspectionDue) return today;
  return inspectionDue < today ? today : inspectionDue;
}

function copyInspectionPhotosToJob(
  taskNo: number,
  itemId: string,
  db: Database.Database
): Array<{ fileName: string; fileBytes: Uint8Array; kind?: string }> {
  const photos = listInspectionPhotos(taskNo, db).filter(
    (photo) => photo.item_id === itemId && !photo.missing
  );
  const copied: Array<{ fileName: string; fileBytes: Uint8Array; kind?: string }> = [];
  for (const photo of photos) {
    try {
      copied.push({
        fileName: path.basename(photo.file_path),
        fileBytes: new Uint8Array(fs.readFileSync(photo.file_path)),
        kind: 'before',
      });
    } catch {
      // Skip a missing file and keep the job.
    }
  }
  return copied;
}

export function completeInspection(
  taskNo: number,
  snapshot?: InspectionSnapshot,
  options?: { createJobs?: boolean; skipJobsReason?: string },
  db: Database.Database = getDb()
): {
  ok: boolean;
  error?: string;
  task?: Task;
  next_task_no?: number;
  needs_job_decision?: boolean;
  failed_without_jobs?: Array<{ id: string; text: string; note: string }>;
} {
  const current = requireOpenInspection(taskNo, db);
  if ('error' in current) return { ok: false, error: current.error };
  if (snapshot) {
    const saved = saveInspectionChecklist(taskNo, snapshot, db);
    if (!saved.ok) return saved;
  }
  const fresh = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task;
  const parsed = parseInspectionSnapshot(fresh.template_snapshot_json);
  const missing = missingInspectionResults(parsed.checklist);
  if (missing) return { ok: false, error: missing };
  const required = missingRequiredFields(parsed.custom_fields, parsed.values);
  if (required) return { ok: false, error: required };
  const photos = listInspectionPhotos(taskNo, db);
  const proof = missingFailedItemProof(parsed.checklist, photoCountsByItem(photos));
  if (proof) return { ok: false, error: proof };

  const failed = failedInspectionItems(parsed.checklist);
  const withoutJobs = failed.filter((item) => {
    if (item.job_no) return false;
    const linked = db
      .prepare(
        `SELECT job_no FROM jobs
         WHERE inspection_task_no = ? AND inspection_item_id = ?
         ORDER BY job_no DESC LIMIT 1`
      )
      .get(taskNo, item.id) as { job_no: number } | undefined;
    return !linked;
  });

  if (withoutJobs.length) {
    if (options?.createJobs) {
      for (const item of withoutJobs) {
        const created = createJobFromFailedItem(taskNo, item.id, db);
        if (!created.ok) return { ok: false, error: created.error || 'Could not create job' };
      }
    } else if (String(options?.skipJobsReason || '').trim()) {
      db.prepare('UPDATE tasks SET complete_without_jobs_reason = ? WHERE task_no = ?').run(
        String(options?.skipJobsReason || '').trim(),
        taskNo
      );
    } else {
      return {
        ok: false,
        needs_job_decision: true,
        error: 'Failed items have no job yet',
        failed_without_jobs: withoutJobs.map((item) => ({
          id: item.id,
          text: item.text,
          note: item.note,
        })),
      };
    }
  }

  const latest = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task;
  let nextNo: number | undefined;
  const tx = db.transaction(() => {
    db.prepare('UPDATE tasks SET status = 3 WHERE task_no = ?').run(taskNo);
    nextNo = createNextInspection(latest, db);
    addAudit(`Admin completed inspection #${taskNo}`, latest.business_id, db);
  });
  tx();
  return { ok: true, task: loadTask(taskNo, db), next_task_no: nextNo };
}

export function cancelInspection(
  taskNo: number,
  reason: string,
  stopSeries = false,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task; next_task_no?: number } {
  const current = requireOpenInspection(taskNo, db);
  if ('error' in current) return { ok: false, error: current.error };
  const repeating = isInspectionRepeat(current.repeat_rule) && current.repeat_rule !== 'once';
  let nextNo: number | undefined;
  const tx = db.transaction(() => {
    db.prepare(`UPDATE tasks SET status = 4, cancel_reason = ? WHERE task_no = ?`).run(
      String(reason || '').trim(),
      taskNo
    );
    if (repeating && stopSeries) {
      const seriesId = current.series_id || current.task_no;
      db.prepare(
        `UPDATE tasks SET series_stopped = 1, next_created = 1
         WHERE series_id = ? AND kind = 'inspection'`
      ).run(seriesId);
      db.prepare(
        `UPDATE tasks SET status = 4, cancel_reason = CASE WHEN cancel_reason = '' THEN ? ELSE cancel_reason END
         WHERE series_id = ? AND kind = 'inspection' AND status < 3`
      ).run(String(reason || '').trim() || 'Series stopped', seriesId);
    } else if (repeating) {
      nextNo = createNextInspection(current, db);
    } else {
      db.prepare('UPDATE tasks SET next_created = 1 WHERE task_no = ?').run(taskNo);
    }
    addAudit(`Admin cancelled inspection #${taskNo}`, current.business_id, db);
  });
  tx();
  return { ok: true, task: loadTask(taskNo, db), next_task_no: nextNo };
}

export function addInspectionPhoto(
  taskNo: number,
  itemId: string,
  fileName: string,
  fileBytes: Uint8Array,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; photo_id?: number; task?: Task } {
  const current = requireOpenInspection(taskNo, db);
  if ('error' in current) return { ok: false, error: current.error };
  if (!isSafePhotoName(fileName)) return { ok: false, error: 'Only photo files can be attached' };
  const snapshot = parseInspectionSnapshot(current.template_snapshot_json);
  const item = snapshot.checklist.find((row) => row.id === itemId);
  if (!item) return { ok: false, error: 'Checklist item not found' };
  const dir = inspectionDir(taskNo);
  fs.mkdirSync(dir, { recursive: true });
  const fullPath = path.join(dir, `${Date.now()}-${path.basename(fileName)}`);
  fs.writeFileSync(fullPath, Buffer.from(fileBytes));
  const photoId = Number(
    db.prepare('INSERT INTO inspection_photos (task_no, item_id, file_path) VALUES (?, ?, ?)').run(
      taskNo,
      itemId,
      fullPath
    ).lastInsertRowid
  );
  const photos = listInspectionPhotos(taskNo, db);
  syncItemPhotoId(snapshot, itemId, photos);
  db.prepare('UPDATE tasks SET template_snapshot_json = ? WHERE task_no = ?').run(
    JSON.stringify(snapshot),
    taskNo
  );
  return { ok: true, photo_id: photoId, task: loadTask(taskNo, db) };
}

export function removeInspectionPhoto(
  photoId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; task?: Task } {
  const row = db
    .prepare('SELECT id, task_no, item_id, file_path FROM inspection_photos WHERE id = ?')
    .get(photoId) as { id: number; task_no: number; item_id: string; file_path: string } | undefined;
  if (!row) return { ok: false, error: 'Photo not found' };
  const current = requireOpenInspection(row.task_no, db);
  if ('error' in current) return { ok: false, error: current.error };
  db.prepare('DELETE FROM inspection_photos WHERE id = ?').run(photoId);
  try {
    if (row.file_path && fs.existsSync(row.file_path)) fs.unlinkSync(row.file_path);
  } catch {
    // Keep going if the file is already gone.
  }
  const snapshot = parseInspectionSnapshot(current.template_snapshot_json);
  syncItemPhotoId(snapshot, row.item_id, listInspectionPhotos(row.task_no, db));
  db.prepare('UPDATE tasks SET template_snapshot_json = ? WHERE task_no = ?').run(
    JSON.stringify(snapshot),
    row.task_no
  );
  return { ok: true, task: loadTask(row.task_no, db) };
}

export function openInspectionPhoto(
  photoId: number,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; path?: string } {
  const row = db
    .prepare('SELECT file_path FROM inspection_photos WHERE id = ?')
    .get(photoId) as { file_path: string } | undefined;
  if (!row) return { ok: false, error: 'Photo not found' };
  const ext = path.extname(row.file_path).toLowerCase();
  if (!SAFE_PHOTO.has(ext)) return { ok: false, error: 'This file type cannot be opened' };
  if (!fs.existsSync(row.file_path)) return { ok: false, error: 'Photo is missing' };
  return { ok: true, path: row.file_path };
}

export function createJobFromFailedItem(
  taskNo: number,
  itemId: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string; job_no?: number; task?: Task } {
  const current = db.prepare('SELECT * FROM tasks WHERE task_no = ?').get(taskNo) as Task | undefined;
  if (!current || current.kind !== 'inspection') return { ok: false, error: 'Inspection not found' };
  if (current.status === 4) return { ok: false, error: 'This inspection is cancelled' };
  if (!current.property_id) return { ok: false, error: 'Choose a property' };
  const snapshot = parseInspectionSnapshot(current.template_snapshot_json);
  const item = snapshot.checklist.find((row) => row.id === itemId);
  if (!item) return { ok: false, error: 'Checklist item not found' };
  if (item.result !== 'Fail') return { ok: false, error: 'Only a failed item can create a job' };
  const linked = db
    .prepare(
      `SELECT job_no FROM jobs
       WHERE inspection_task_no = ? AND inspection_item_id = ?
       ORDER BY job_no DESC LIMIT 1`
    )
    .get(taskNo, itemId) as { job_no: number } | undefined;
  if (item.job_no || linked) return { ok: false, error: 'A job is already linked to this item' };

  const description = [
    `From inspection #${taskNo}${current.template_name ? ` (${current.template_name})` : ''}.`,
    item.note ? `Note: ${item.note}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const created = createJob(
    {
      property_id: current.property_id,
      assigned_contact_id: current.assignee_contact_id || null,
      due_date: jobDueDate(current.due_date),
      summary: item.text,
      description,
      reported_by: 'Staff',
      access: 'Client',
      work_order_notes: item.note || '',
      quote_needed: 1,
      inspection_task_no: taskNo,
      inspection_item_id: itemId,
      photos: copyInspectionPhotosToJob(taskNo, itemId, db),
    },
    db
  );
  if (!created.ok || !created.job) return { ok: false, error: created.error || 'Could not create job' };

  item.job_no = created.job.job_no;
  db.prepare('UPDATE tasks SET template_snapshot_json = ? WHERE task_no = ?').run(
    JSON.stringify(snapshot),
    taskNo
  );
  addAudit(`Admin created job #${created.job.job_no} from inspection #${taskNo}`, current.business_id, db);
  return { ok: true, job_no: created.job.job_no, task: loadTask(taskNo, db) };
}

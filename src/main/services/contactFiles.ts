import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { getDb, getFilesDir } from '../db';

const SAFE_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.txt',
]);

export function isSafeContactFile(filePath: string): boolean {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return SAFE_EXTENSIONS.has(ext);
}

export function resolveInsideFilesDir(
  filePath: string,
  filesDir: string = getFilesDir()
): string | null {
  if (!filePath || !filesDir) return null;
  const root = path.resolve(filesDir);
  const resolved = path.resolve(filePath);
  const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

export function checkContactFileOpen(
  storedPath: string | null | undefined,
  filesDir: string = getFilesDir()
): { ok: true; path: string } | { ok: false; error: string } {
  if (!storedPath) return { ok: false, error: 'File is missing' };
  if (!isSafeContactFile(storedPath)) {
    return { ok: false, error: 'This file type cannot be opened' };
  }
  const resolved = resolveInsideFilesDir(storedPath, filesDir);
  if (!resolved) return { ok: false, error: 'File is outside the app files folder' };
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return { ok: false, error: 'File is missing' };
  }
  let realFile = resolved;
  let realRoot = path.resolve(filesDir);
  try {
    realRoot = fs.realpathSync(realRoot);
    realFile = fs.realpathSync(resolved);
  } catch {
    return { ok: false, error: 'File is missing' };
  }
  if (!resolveInsideFilesDir(realFile, realRoot)) {
    return { ok: false, error: 'File is outside the app files folder' };
  }
  if (!isSafeContactFile(realFile)) {
    return { ok: false, error: 'This file type cannot be opened' };
  }
  return { ok: true, path: realFile };
}

async function openCheckedFile(
  storedPath: string | null | undefined
): Promise<{ ok: boolean; error?: string }> {
  const checked = checkContactFileOpen(storedPath);
  if (!checked.ok) return checked;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { shell } = require('electron') as { shell: { openPath: (p: string) => Promise<string> } };
    const err = await shell.openPath(checked.path);
    if (err) return { ok: false, error: 'Could not open file' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not open file' };
  }
}

function asRecordId(id: unknown): number | null {
  let n = NaN;
  if (typeof id === 'number') n = id;
  else if (typeof id === 'string' && /^\d+$/.test(id)) n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function lookupContactFilePath(
  kind: unknown,
  id: unknown,
  db: Database.Database = getDb()
): { ok: true; path: string | null } | { ok: false; error: string } {
  const recordId = asRecordId(id);
  if (!recordId) return { ok: false, error: 'File is missing' };
  if (kind === 'attachment') {
    const row = db
      .prepare('SELECT file_path FROM contact_attachments WHERE id = ?')
      .get(recordId) as { file_path: string } | undefined;
    if (!row) return { ok: false, error: 'File is missing' };
    return { ok: true, path: row.file_path };
  }
  if (kind === 'document') {
    const row = db
      .prepare('SELECT file_path FROM contact_documents WHERE id = ?')
      .get(recordId) as { file_path: string | null } | undefined;
    if (!row) return { ok: false, error: 'File is missing' };
    return { ok: true, path: row.file_path };
  }
  return { ok: false, error: 'File is missing' };
}

export async function openContactFile(
  kind: unknown,
  id: unknown,
  db: Database.Database = getDb()
): Promise<{ ok: boolean; error?: string }> {
  const lookedUp = lookupContactFilePath(kind, id, db);
  if (!lookedUp.ok) return lookedUp;
  return openCheckedFile(lookedUp.path);
}

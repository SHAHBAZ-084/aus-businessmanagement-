import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';

export function normalizeZipEntryName(name: string): string {
  return String(name || '').replace(/\\/g, '/');
}

export function zipEntryIsUnsafe(name: string): boolean {
  const normalized = normalizeZipEntryName(name);
  if (!normalized || normalized.includes('\0')) return true;
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return true;
  return normalized.split('/').some((part) => part === '..');
}

export function resolveInside(baseDir: string, entryName: string): string {
  if (zipEntryIsUnsafe(entryName)) {
    throw new Error(`Backup entry is outside the data folder: ${entryName}`);
  }
  const parts = normalizeZipEntryName(entryName).split('/').filter(Boolean);
  const dest = path.resolve(baseDir, ...parts);
  const root = path.resolve(baseDir);
  if (dest !== root && !dest.startsWith(root + path.sep)) {
    throw new Error(`Backup entry is outside the data folder: ${entryName}`);
  }
  return dest;
}

function listFilesRecursive(dir: string, prefix = ''): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(abs, rel));
    else if (entry.isFile()) out.push(rel.replace(/\\/g, '/'));
  }
  return out;
}

export function writeBackupZip(dbFile: string, filesDir: string, zipPath: string): void {
  const zip = new AdmZip();
  zip.addFile('data.db', fs.readFileSync(dbFile));
  for (const rel of listFilesRecursive(filesDir)) {
    zip.addFile(`files/${rel}`, fs.readFileSync(path.join(filesDir, rel)));
  }
  zip.writeZip(zipPath);
}

function findEntry(zip: AdmZip, wanted: string) {
  return zip.getEntries().find((entry) => normalizeZipEntryName(entry.entryName) === wanted);
}

export function verifyBackupZip(
  zipPath: string,
  filesDir: string
): { ok: true } | { ok: false; error: string } {
  if (!fs.existsSync(zipPath)) return { ok: false, error: 'Backup zip was not written' };
  let zip: AdmZip;
  try {
    zip = new AdmZip(zipPath);
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Could not open backup zip' };
  }

  const entries = zip.getEntries();
  for (const entry of entries) {
    if (entry.entryName.includes('\\')) {
      return { ok: false, error: 'Backup zip entry names must use /' };
    }
    if (zipEntryIsUnsafe(entry.entryName)) {
      return { ok: false, error: `Unsafe backup entry: ${entry.entryName}` };
    }
  }

  const dbEntry = findEntry(zip, 'data.db');
  if (!dbEntry || dbEntry.isDirectory) {
    return { ok: false, error: 'Backup zip is missing data.db' };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-backup-check-'));
  const tempDb = path.join(tempDir, 'data.db');
  try {
    fs.writeFileSync(tempDb, dbEntry.getData());
    const checkDb = new Database(tempDb, { readonly: true, fileMustExist: true });
    try {
      const row = checkDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
      const detail = row.map((r) => r.integrity_check).join('; ');
      if (detail !== 'ok') {
        return { ok: false, error: `Backup database failed integrity check: ${detail}` };
      }
    } finally {
      checkDb.close();
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Backup database could not be checked' };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const names = new Set(entries.map((entry) => normalizeZipEntryName(entry.entryName)));
  for (const rel of listFilesRecursive(filesDir)) {
    if (!names.has(`files/${rel}`)) {
      return { ok: false, error: `Backup zip is missing attachment ${rel}` };
    }
  }
  return { ok: true };
}

export function extractBackupZip(
  zipPath: string,
  destDir: string
): { ok: true } | { ok: false; error: string } {
  let zip: AdmZip;
  try {
    zip = new AdmZip(zipPath);
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Could not open backup zip' };
  }

  fs.mkdirSync(destDir, { recursive: true });
  try {
    for (const entry of zip.getEntries()) {
      const name = normalizeZipEntryName(entry.entryName);
      if (!name || name.endsWith('/')) continue;
      if (name !== 'data.db' && !name.startsWith('files/')) {
        throw new Error(`Unexpected backup entry: ${entry.entryName}`);
      }
      const dest = resolveInside(destDir, name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }

  const dbPath = path.join(destDir, 'data.db');
  if (!fs.existsSync(dbPath)) {
    return { ok: false, error: 'Invalid backup archive (missing data.db)' };
  }
  for (const entry of zip.getEntries()) {
    const name = normalizeZipEntryName(entry.entryName);
    if (!name || name.endsWith('/') || entry.isDirectory) continue;
    if (name !== 'data.db' && !name.startsWith('files/')) continue;
    const dest = resolveInside(destDir, name);
    if (!fs.existsSync(dest)) {
      return { ok: false, error: `Backup zip is missing extracted file ${name}` };
    }
  }
  try {
    const checkDb = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const row = checkDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
      const detail = row.map((r) => r.integrity_check).join('; ');
      if (detail !== 'ok') {
        return { ok: false, error: `Backup database failed integrity check: ${detail}` };
      }
    } finally {
      checkDb.close();
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Backup database could not be checked' };
  }
  return { ok: true };
}

export function fileMd5(filePath: string): string {
  const hash = crypto.createHash('md5');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function removeIfExists(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

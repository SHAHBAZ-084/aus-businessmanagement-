import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import {
  closeDb,
  getDataDir,
  getDb,
  getDbPath,
  getFilesDir,
  initDatabase,
  integrityCheck,
} from '../db';
import { BackupRow, BackupStatus } from '../../shared/types';
import { addAudit } from './audit';
import { getAllSettings, saveSettings } from './settings';
import { addDaysISO, formatDateAU, getTodayISO } from '../../shared/calc';
import { clampLimit, decodeCursor, encodeCursor, PageQuery, PageResult } from '../../shared/paging';

const INTERVAL_HOURS: Record<string, number> = {
  Daily: 24,
  Weekly: 168,
  'Every 6 hours': 6,
};

const FAILED_RETRY_HOURS = 1;

function parseBackupAt(at: string): number {
  return new Date(at.replace(' ', 'T')).getTime();
}

function getLastBackup(db: Database.Database): BackupRow | undefined {
  return db.prepare('SELECT * FROM backups ORDER BY id DESC LIMIT 1').get() as BackupRow | undefined;
}

function getLastSuccessfulBackup(db: Database.Database): BackupRow | undefined {
  return db
    .prepare(`SELECT * FROM backups WHERE result = 'Success' ORDER BY id DESC LIMIT 1`)
    .get() as BackupRow | undefined;
}

function formatNowLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function formatStamp(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}${m}${day}-${hh}${mm}`;
}

function admZipFallback(dbFile: string, filesDir: string, zipPath: string): void {
  const zip = new AdmZip();
  zip.addLocalFile(dbFile, '', 'data.db');
  if (filesDir && fs.existsSync(filesDir)) zip.addLocalFolder(filesDir, 'files');
  zip.writeZip(zipPath);
}

/** Build a zip off-thread via PowerShell (disk-based, not full in-memory AdmZip). */
async function zipFolderStreaming(
  dbFile: string,
  filesDir: string,
  zipPath: string
): Promise<void> {
  const staging = path.join(path.dirname(dbFile), `zip-stage-${Date.now()}`);
  try {
    await fs.promises.mkdir(staging, { recursive: true });
    await fs.promises.copyFile(dbFile, path.join(staging, 'data.db'));
    if (filesDir && fs.existsSync(filesDir)) {
      await fs.promises.cp(filesDir, path.join(staging, 'files'), { recursive: true });
    }
  } catch (err) {
    try {
      await fs.promises.rm(staging, { recursive: true, force: true });
    } catch {
      // ignore
    }
    throw err;
  }

  if (fs.existsSync(zipPath)) {
    try {
      await fs.promises.unlink(zipPath);
    } catch {
      // ignore
    }
  }

  const esc = (p: string) => p.replace(/'/g, "''");
  await new Promise<void>((resolve, reject) => {
    const ps = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path (Join-Path '${esc(staging)}' '*') -DestinationPath '${esc(zipPath)}' -Force`,
      ],
      { windowsHide: true }
    );
    let err = '';
    ps.stderr.on('data', (d) => {
      err += String(d);
    });
    ps.on('error', () => {
      try {
        admZipFallback(dbFile, filesDir, zipPath);
        resolve();
      } catch (fallbackErr) {
        reject(fallbackErr);
      }
    });
    ps.on('close', (code) => {
      void fs.promises.rm(staging, { recursive: true, force: true }).finally(() => {
        if (code === 0 && fs.existsSync(zipPath)) {
          resolve();
          return;
        }
        try {
          admZipFallback(dbFile, filesDir, zipPath);
          resolve();
        } catch (fallbackErr) {
          reject(new Error(err || (fallbackErr as Error).message || `zip exit ${code}`));
        }
      });
    });
  });
}

export function listBackupHistory(db: Database.Database = getDb()): BackupRow[] {
  return listBackupHistoryPage({ limit: 50 }, db).rows;
}

export function listBackupHistoryPage(
  query: PageQuery = {},
  db: Database.Database = getDb()
): PageResult<BackupRow> {
  const limit = clampLimit(query.limit);
  const cursor = decodeCursor(query.cursor);
  const params: unknown[] = [];
  let sql = `SELECT id, at, size_bytes, result, file_path FROM backups`;
  if (cursor && cursor[0] != null) {
    sql += ` WHERE id < ?`;
    params.push(Number(cursor[0]));
  }
  sql += ` ORDER BY id DESC LIMIT ?`;
  params.push(limit + 1);
  const rows = db.prepare(sql).all(...params) as BackupRow[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    rows: page,
    nextCursor: hasMore && page.length ? encodeCursor([page[page.length - 1].id]) : null,
  };
}

export function getBackupStatus(db: Database.Database = getDb()): BackupStatus {
  const settings = getAllSettings(db);
  const last = getLastBackup(db);
  const lastSuccess = getLastSuccessfulBackup(db);
  const driveLinked = Boolean((settings.backup_drive_link || '').trim());
  const scheduleAt = lastSuccess?.at || null;

  if (last && last.result === 'Failed') {
    return {
      status: 'Failed',
      colour: 'r',
      text: 'The last backup did not finish',
      lastAt: last.at,
      nextText: settings.backup_auto
        ? computeNextText(settings, scheduleAt)
        : 'automatic backup is off',
      driveLinked,
    };
  }

  if (!settings.backup_auto) {
    return {
      status: 'Off',
      colour: 'n',
      text: 'Automatic backup is off',
      lastAt: lastSuccess?.at || last?.at || null,
      nextText: 'automatic backup is off',
      driveLinked,
    };
  }

  const interval = INTERVAL_HOURS[settings.backup_freq] || 24;
  if (!lastSuccess) {
    return {
      status: 'Due',
      colour: 'o',
      text: 'Backup is due',
      lastAt: null,
      nextText: computeNextText(settings, null),
      driveLinked,
    };
  }

  const lastTimeMs = parseBackupAt(lastSuccess.at);
  const nowMs = Date.now();
  const hoursSince = Math.max(0, (nowMs - lastTimeMs) / 3600000);

  if (hoursSince > interval * 1.5) {
    return {
      status: 'Overdue',
      colour: 'r',
      text: 'Backup is overdue',
      lastAt: lastSuccess.at,
      nextText: computeNextText(settings, lastSuccess.at),
      driveLinked,
    };
  }
  if (hoursSince > interval) {
    return {
      status: 'Due',
      colour: 'o',
      text: 'Backup is due',
      lastAt: lastSuccess.at,
      nextText: computeNextText(settings, lastSuccess.at),
      driveLinked,
    };
  }

  return {
    status: 'Backed up',
    colour: 'g',
    text: 'All up to date',
    lastAt: lastSuccess.at,
    nextText: computeNextText(settings, lastSuccess.at),
    driveLinked,
  };
}

export function shouldRunScheduledBackup(db: Database.Database = getDb()): boolean {
  const settings = getAllSettings(db);
  if (!settings.backup_auto || !(settings.backup_folder || '').trim()) return false;

  const status = getBackupStatus(db);
  if (status.status === 'Due' || status.status === 'Overdue') return true;
  if (status.status !== 'Failed' || !status.lastAt) return false;

  const failedAt = parseBackupAt(status.lastAt);
  if (!Number.isFinite(failedAt)) return true;
  return Date.now() - failedAt >= FAILED_RETRY_HOURS * 3600000;
}

function computeNextText(
  settings: ReturnType<typeof getAllSettings>,
  lastAt: string | null
): string {
  if (!settings.backup_auto) return 'automatic backup is off';
  const t = settings.backup_time || '18:00';
  if (settings.backup_freq === 'Every 6 hours') {
    return '6 hours after the last backup';
  }
  if (settings.backup_freq === 'Weekly') {
    if (!lastAt) return `today ${t}`;
    return `${formatDateAU(addDaysISO(lastAt.slice(0, 10), 7))} ${t}`;
  }
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const todayStr = getTodayISO();
  const lastDay = lastAt ? lastAt.slice(0, 10) : '';
  return lastDay < todayStr || t > hhmm ? `today ${t}` : `tomorrow ${t}`;
}

export async function runBackupNow(
  manual = true,
  db: Database.Database = getDb()
): Promise<{ ok: boolean; error?: string; folder?: string; filePath?: string }> {
  const settings = getAllSettings(db);
  const folder = (settings.backup_folder || '').trim();
  if (!folder) {
    return { ok: false, error: 'Choose a backup folder first' };
  }

  const at = formatNowLocal();
  try {
    fs.mkdirSync(folder, { recursive: true });
    // Online backup API (does not block writers for long)
    const tempDb = path.join(getDataDir(), `backup-tmp-${Date.now()}.db`);
    await db.backup(tempDb);
    db.pragma('wal_checkpoint(PASSIVE)');

    const zipName = `CityNest-backup-${formatStamp()}.zip`;
    const zipPath = path.join(folder, zipName);
    const filesDir = getFilesDir();
    // Stream zip off the main thread via PowerShell (avoids AdmZip freezing UI / RAM spike)
    await zipFolderStreaming(tempDb, filesDir, zipPath);

    try {
      fs.unlinkSync(tempDb);
    } catch {
      // ignore
    }

    const sizeBytes = fs.statSync(zipPath).size;
    db.transaction(() => {
      db.prepare(
        'INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, ?, ?, ?)'
      ).run(at, sizeBytes, 'Success', zipPath);
      addAudit(manual ? 'Admin made a backup (manual)' : 'Automatic backup made', null, db);
    })();

    // Enforce retention
    const keep = Math.max(1, Number(settings.backup_keep || 7));
    const existingFiles = fs
      .readdirSync(folder)
      .filter((f) => f.startsWith('CityNest-backup-') && f.endsWith('.zip'))
      .sort()
      .reverse();
    for (let i = keep; i < existingFiles.length; i++) {
      try {
        fs.unlinkSync(path.join(folder, existingFiles[i]));
      } catch {
        // ignore
      }
    }

    return { ok: true, folder, filePath: zipPath };
  } catch (err) {
    db.prepare('INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, 0, ?, ?)').run(
      at,
      'Failed',
      ''
    );
    return { ok: false, error: (err as Error).message };
  }
}

export async function restoreBackupFromZip(
  zipPath: string
): Promise<{ ok: boolean; error?: string }> {
  if (!zipPath || !fs.existsSync(zipPath)) {
    return { ok: false, error: 'Backup file not found' };
  }
  const db = getDb();
  const dataDir = getDataDir();
  const dbPath = getDbPath();
  const filesDir = getFilesDir();

  // Safety backup of current data first
  const safetyDir = path.join(dataDir, 'safety-backups');
  fs.mkdirSync(safetyDir, { recursive: true });
  const safetyZip = path.join(safetyDir, `safety-${formatStamp()}.zip`);
  const safetyTmp = path.join(dataDir, `safety-tmp-${Date.now()}.db`);
  await db.backup(safetyTmp);
  const sz = new AdmZip();
  sz.addLocalFile(safetyTmp, '', 'data.db');
  if (fs.existsSync(filesDir)) sz.addLocalFolder(filesDir, 'files');
  sz.writeZip(safetyZip);
  try {
    fs.unlinkSync(safetyTmp);
  } catch {
    // ignore
  }

  const zip = new AdmZip(zipPath);
  const dbEntry = zip.getEntry('data.db');
  if (!dbEntry) {
    return { ok: false, error: 'Invalid backup archive (missing data.db)' };
  }

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore
  }
  closeDb();

  // Remove WAL/SHM files before replacing data.db
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) {
      try {
        fs.unlinkSync(dbPath + suffix);
      } catch {
        // ignore
      }
    }
  }

  fs.writeFileSync(dbPath, dbEntry.getData());

  // Extract files/
  fs.mkdirSync(filesDir, { recursive: true });
  for (const entry of zip.getEntries()) {
    if (entry.entryName.startsWith('files/') && !entry.isDirectory) {
      const rel = entry.entryName.slice('files/'.length);
      const dest = path.join(filesDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
    }
  }

  const restoredDb = initDatabase();
  const check = integrityCheck(restoredDb);
  if (!check.ok) {
    return {
      ok: false,
      error: `Restored database failed integrity check: ${check.detail}`,
    };
  }
  addAudit('Admin restored a backup', null, restoredDb);
  return { ok: true };
}

export function saveBackupSettings(
  input: {
    backup_folder: string;
    backup_drive_link?: string;
    backup_auto: boolean;
    backup_freq: 'Daily' | 'Weekly' | 'Every 6 hours';
    backup_time: string;
    backup_keep: number;
  },
  db: Database.Database = getDb()
) {
  saveSettings(input, db);
  addAudit('Admin saved backup settings', null, db);
  return getBackupStatus(db);
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startBackupScheduler(): void {
  if (schedulerTimer) return;
  const checkAndRun = () => {
    try {
      const db = getDb();
      if (shouldRunScheduledBackup(db)) {
        void runBackupNow(false, db);
      }
    } catch {
      // ignore scheduler errors
    }
  };
  checkAndRun();
  schedulerTimer = setInterval(checkAndRun, 60000);
}

export function stopBackupScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

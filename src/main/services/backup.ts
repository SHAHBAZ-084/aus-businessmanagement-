import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import {
  closeDb,
  getDataDir,
  getDb,
  getDbPath,
  getFilesDir,
  initDatabase,
} from '../db';
import { BackupRow, BackupStatus } from '../../shared/types';
import { addAudit } from './audit';
import { getAllSettings, saveSettings } from './settings';
import { addDaysISO, formatDateAU, getTodayISO } from '../../shared/calc';
import { clampLimit, decodeCursor, encodeCursor, PageQuery, PageResult } from '../../shared/paging';
import {
  extractBackupZip,
  removeIfExists,
  verifyBackupZip,
  writeBackupZip,
} from './backupZip';
import {
  getDrivePublicStatus,
  retryPendingDriveUpload,
  uploadBackupToDrive,
} from './driveBackup';

const INTERVAL_HOURS: Record<string, number> = {
  Daily: 24,
  Weekly: 168,
  'Every 6 hours': 6,
};

const FAILED_RETRY_HOURS = 1;

let backupRunning = false;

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

function parseTimeParts(value: string): { hours: number; minutes: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value || '18:00').trim());
  if (!match) return { hours: 18, minutes: 0 };
  return {
    hours: Math.min(23, Number(match[1])),
    minutes: Math.min(59, Number(match[2])),
  };
}

function atLocalTime(day: Date, time: string): Date {
  const parts = parseTimeParts(time);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), parts.hours, parts.minutes, 0, 0);
}

function addLocalDays(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
}

/** Most recent Daily/Weekly slot that should already have run, including a missed slot after restart. */
export function latestDueSlot(
  freq: string,
  backupTime: string,
  lastSuccessAt: string | null,
  now = new Date()
): Date | null {
  if (freq === 'Every 6 hours') return null;
  if (freq === 'Weekly') {
    if (!lastSuccessAt) {
      const todaySlot = atLocalTime(now, backupTime);
      if (now >= todaySlot) return todaySlot;
      return atLocalTime(addLocalDays(now, -1), backupTime);
    }
    const last = new Date(parseBackupAt(lastSuccessAt));
    const due = atLocalTime(addLocalDays(last, 7), backupTime);
    return now >= due ? due : null;
  }
  const todaySlot = atLocalTime(now, backupTime);
  if (now >= todaySlot) return todaySlot;
  return atLocalTime(addLocalDays(now, -1), backupTime);
}

export function scheduledBackupDue(
  settings: { backup_freq: string; backup_time?: string },
  lastSuccess: { at: string } | undefined,
  now = new Date()
): boolean {
  if (settings.backup_freq === 'Every 6 hours') {
    if (!lastSuccess) return true;
    const hoursSince = Math.max(0, (now.getTime() - parseBackupAt(lastSuccess.at)) / 3600000);
    return hoursSince >= 6;
  }
  const backupTime = settings.backup_time || '18:00';
  if (!lastSuccess) {
    return now.getTime() >= atLocalTime(now, backupTime).getTime();
  }
  const slot = latestDueSlot(settings.backup_freq, backupTime, lastSuccess.at, now);
  if (!slot) return false;
  return parseBackupAt(lastSuccess.at) < slot.getTime();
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

function withDrive(
  status: Omit<
    BackupStatus,
    | 'driveLinked'
    | 'driveStatus'
    | 'driveText'
    | 'driveError'
    | 'driveFolderUrl'
    | 'driveClientId'
    | 'driveHasSecret'
  >
): BackupStatus {
  const drive = getDrivePublicStatus();
  return {
    ...status,
    driveLinked: drive.connected,
    driveStatus: drive.status,
    driveText: drive.text,
    driveError: drive.error,
    driveFolderUrl: drive.folderUrl,
    driveClientId: drive.clientId,
    driveHasSecret: drive.hasSecret,
  };
}

export function getBackupStatus(db: Database.Database = getDb()): BackupStatus {
  const settings = getAllSettings(db);
  const last = getLastBackup(db);
  const lastSuccess = getLastSuccessfulBackup(db);
  const scheduleAt = lastSuccess?.at || null;

  if (last && last.result === 'Failed') {
    return withDrive({
      status: 'Failed',
      colour: 'r',
      text: 'The last backup did not finish',
      lastAt: last.at,
      nextText: settings.backup_auto
        ? computeNextText(settings, scheduleAt)
        : 'automatic backup is off',
    });
  }

  if (!settings.backup_auto) {
    return withDrive({
      status: 'Off',
      colour: 'n',
      text: 'Automatic backup is off',
      lastAt: lastSuccess?.at || last?.at || null,
      nextText: 'automatic backup is off',
    });
  }

  if (!lastSuccess) {
    return withDrive({
      status: 'Due',
      colour: 'o',
      text: 'Backup is due',
      lastAt: null,
      nextText: computeNextText(settings, null),
    });
  }

  const due = scheduledBackupDue(settings, lastSuccess);
  const interval = INTERVAL_HOURS[settings.backup_freq] || 24;
  const hoursSince = Math.max(0, (Date.now() - parseBackupAt(lastSuccess.at)) / 3600000);
  if (due && hoursSince > interval * 1.5) {
    return withDrive({
      status: 'Overdue',
      colour: 'r',
      text: 'Backup is overdue',
      lastAt: lastSuccess.at,
      nextText: computeNextText(settings, lastSuccess.at),
    });
  }
  if (due) {
    return withDrive({
      status: 'Due',
      colour: 'o',
      text: 'Backup is due',
      lastAt: lastSuccess.at,
      nextText: computeNextText(settings, lastSuccess.at),
    });
  }

  return withDrive({
    status: 'Backed up',
    colour: 'g',
    text: 'All up to date',
    lastAt: lastSuccess.at,
    nextText: computeNextText(settings, lastSuccess.at),
  });
}

export function shouldRunScheduledBackup(
  db: Database.Database = getDb(),
  now = new Date()
): boolean {
  const settings = getAllSettings(db);
  if (!settings.backup_auto || !(settings.backup_folder || '').trim()) return false;

  const last = getLastBackup(db);
  if (last && last.result === 'Failed') {
    const failedAt = parseBackupAt(last.at);
    if (!Number.isFinite(failedAt)) return true;
    return now.getTime() - failedAt >= FAILED_RETRY_HOURS * 3600000;
  }

  return scheduledBackupDue(settings, getLastSuccessfulBackup(db), now);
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

function pruneLocalBackups(folder: string, keep: number, keepPath: string): void {
  const existingFiles = fs
    .readdirSync(folder)
    .filter((f) => f.startsWith('CityNest-backup-') && f.endsWith('.zip'))
    .sort()
    .reverse();
  for (const name of existingFiles.slice(Math.max(1, keep))) {
    const full = path.join(folder, name);
    if (path.resolve(full) === path.resolve(keepPath)) continue;
    removeIfExists(full);
  }
}

export async function runBackupNow(
  manual = true,
  db: Database.Database = getDb()
): Promise<{ ok: boolean; error?: string; folder?: string; filePath?: string }> {
  if (backupRunning) {
    return { ok: false, error: 'A backup is already running' };
  }
  backupRunning = true;
  const settings = getAllSettings(db);
  const folder = (settings.backup_folder || '').trim();
  const at = formatNowLocal();
  const tempDb = path.join(getDataDir(), `backup-tmp-${Date.now()}.db`);
  const stamp = formatStamp();
  const partialPath = folder ? path.join(folder, `CityNest-backup-${stamp}.zip.partial`) : '';
  const zipPath = folder ? path.join(folder, `CityNest-backup-${stamp}.zip`) : '';
  let markedSuccess = false;

  try {
    if (!folder) {
      return { ok: false, error: 'Choose a backup folder first' };
    }

    fs.mkdirSync(folder, { recursive: true });
    await db.backup(tempDb);
    db.pragma('wal_checkpoint(PASSIVE)');

    const filesDir = getFilesDir();
    writeBackupZip(tempDb, filesDir, partialPath);
    const verified = verifyBackupZip(partialPath, filesDir);
    if (!verified.ok) {
      throw new Error(verified.error);
    }
    if (fs.existsSync(zipPath)) removeIfExists(zipPath);
    fs.renameSync(partialPath, zipPath);

    const sizeBytes = fs.statSync(zipPath).size;
    db.transaction(() => {
      db.prepare(
        'INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, ?, ?, ?)'
      ).run(at, sizeBytes, 'Success', zipPath);
      addAudit(manual ? 'Admin made a backup (manual)' : 'Automatic backup made', null, db);
    })();
    markedSuccess = true;

    try {
      pruneLocalBackups(folder, Math.max(1, Number(settings.backup_keep || 7)), zipPath);
    } catch {
      // keep the verified backup even if an old copy cannot be removed
    }
    await uploadBackupToDrive(zipPath, Math.max(1, Number(settings.backup_keep || 7)));
    return { ok: true, folder, filePath: zipPath };
  } catch (err) {
    removeIfExists(partialPath);
    removeIfExists(tempDb);
    if (!markedSuccess && zipPath) removeIfExists(zipPath);
    if (!markedSuccess) {
      try {
        db.prepare('INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, 0, ?, ?)').run(
          at,
          'Failed',
          ''
        );
      } catch {
        // ignore history write failures
      }
    }
    return { ok: false, error: (err as Error).message };
  } finally {
    removeIfExists(tempDb);
    if (!markedSuccess) removeIfExists(partialPath);
    backupRunning = false;
  }
}

function copyDir(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true });
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, to, { recursive: true });
}

export async function restoreBackupFromZip(
  zipPath: string,
  db?: Database.Database
): Promise<{ ok: boolean; error?: string }> {
  const targetDb = db ?? getDb();
  if (!zipPath || !fs.existsSync(zipPath)) {
    return { ok: false, error: 'Backup file not found' };
  }

  const dataDir = getDataDir();
  const dbPath = getDbPath();
  const filesDir = getFilesDir();
  const stamp = `${Date.now()}`;
  const extractDir = path.join(dataDir, `restore-check-${stamp}`);
  const rollbackDir = path.join(dataDir, `restore-rollback-${stamp}`);

  const extracted = extractBackupZip(zipPath, extractDir);
  if (!extracted.ok) {
    removeIfExists(extractDir);
    return extracted;
  }

  fs.mkdirSync(rollbackDir, { recursive: true });
  try {
    targetDb.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore
  }

  const usingGlobal = !db;
  if (usingGlobal) closeDb();
  else targetDb.close();

  try {
    if (fs.existsSync(dbPath)) fs.copyFileSync(dbPath, path.join(rollbackDir, 'data.db'));
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(dbPath + suffix)) {
        fs.copyFileSync(dbPath + suffix, path.join(rollbackDir, `data.db${suffix}`));
      }
    }
    copyDir(filesDir, path.join(rollbackDir, 'files'));

    for (const suffix of ['', '-wal', '-shm']) {
      removeIfExists(dbPath + suffix);
    }
    fs.copyFileSync(path.join(extractDir, 'data.db'), dbPath);
    removeIfExists(filesDir);
    copyDir(path.join(extractDir, 'files'), filesDir);

    const restoredDb = usingGlobal ? initDatabase() : new Database(dbPath);
    const row = restoredDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    const detail = row.map((r) => r.integrity_check).join('; ');
    if (detail !== 'ok') {
      throw new Error(`Restored database failed integrity check: ${detail}`);
    }
    addAudit('Admin restored a backup', null, restoredDb);
    if (!usingGlobal) restoredDb.close();
    removeIfExists(extractDir);
    removeIfExists(rollbackDir);
    return { ok: true };
  } catch (err) {
    try {
      if (usingGlobal) closeDb();
    } catch {
      // ignore
    }
    try {
      for (const suffix of ['', '-wal', '-shm']) removeIfExists(dbPath + suffix);
      if (fs.existsSync(path.join(rollbackDir, 'data.db'))) {
        fs.copyFileSync(path.join(rollbackDir, 'data.db'), dbPath);
      }
      for (const suffix of ['-wal', '-shm']) {
        const saved = path.join(rollbackDir, `data.db${suffix}`);
        if (fs.existsSync(saved)) fs.copyFileSync(saved, dbPath + suffix);
      }
      removeIfExists(filesDir);
      copyDir(path.join(rollbackDir, 'files'), filesDir);
      if (usingGlobal) initDatabase();
    } catch {
      // rollback best effort
    }
    removeIfExists(extractDir);
    removeIfExists(rollbackDir);
    return { ok: false, error: (err as Error).message || 'Restore failed' };
  }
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
      const settings = getAllSettings(db);
      void retryPendingDriveUpload(Math.max(1, Number(settings.backup_keep || 7)));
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

export function isBackupRunning(): boolean {
  return backupRunning;
}

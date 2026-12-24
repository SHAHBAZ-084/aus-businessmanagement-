import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import { createTestDb } from './helpers/testDb';
import { closeDb } from '../src/main/db';
import { saveSettings } from '../src/main/services/settings';
import {
  restoreBackupFromZip,
  runBackupNow,
  scheduledBackupDue,
  shouldRunScheduledBackup,
} from '../src/main/services/backup';
import {
  extractBackupZip,
  verifyBackupZip,
  writeBackupZip,
} from '../src/main/services/backupZip';

const previousDataDir = process.env.PBM_DATA_DIR;

afterEach(() => {
  try {
    closeDb();
  } catch {
    // ignore
  }
  if (previousDataDir === undefined) delete process.env.PBM_DATA_DIR;
  else process.env.PBM_DATA_DIR = previousDataDir;
});

function stamp(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function prepareLiveData(label: string) {
  const ctx = createTestDb(label);
  process.env.PBM_DATA_DIR = ctx.dir;
  const filesDir = path.join(ctx.dir, 'files', 'attachments');
  fs.mkdirSync(filesDir, { recursive: true });
  fs.writeFileSync(path.join(filesDir, 'note.txt'), 'keep-me');
  const backupDir = path.join(ctx.dir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  saveSettings(
    {
      backup_auto: true,
      backup_folder: backupDir,
      backup_freq: 'Daily',
      backup_time: '18:00',
      backup_keep: 2,
    },
    ctx.db
  );
  return { ...ctx, backupDir, filesDir };
}

describe('backup schedule', () => {
  it('runs Daily at the set time and catches up once after a closed app', () => {
    const last = { at: '2026-12-23 18:05' };
    const settings = { backup_freq: 'Daily', backup_time: '18:00' };
    expect(scheduledBackupDue(settings, last, new Date(2026, 11, 24, 17, 59))).toBe(false);
    expect(scheduledBackupDue(settings, last, new Date(2026, 11, 24, 18, 0))).toBe(true);
    expect(scheduledBackupDue(settings, last, new Date(2026, 11, 25, 9, 0))).toBe(true);
    expect(
      scheduledBackupDue(settings, { at: '2026-12-24 18:01' }, new Date(2026, 11, 24, 19, 0))
    ).toBe(false);
  });

  it('waits for the Daily backup time on the first run, then catches up if that time passed', () => {
    const settings = { backup_freq: 'Daily', backup_time: '18:00' };
    expect(scheduledBackupDue(settings, undefined, new Date(2026, 11, 24, 10, 0))).toBe(false);
    expect(scheduledBackupDue(settings, undefined, new Date(2026, 11, 24, 18, 0))).toBe(true);
  });

  it('runs Weekly at the set time and catches up after a missed slot', () => {
    const last = { at: '2026-12-17 18:05' };
    const settings = { backup_freq: 'Weekly', backup_time: '18:00' };
    expect(scheduledBackupDue(settings, last, new Date(2026, 11, 24, 17, 0))).toBe(false);
    expect(scheduledBackupDue(settings, last, new Date(2026, 11, 24, 18, 0))).toBe(true);
    expect(scheduledBackupDue(settings, last, new Date(2026, 11, 25, 9, 0))).toBe(true);
  });

  it('retries a failed backup after 1 hour', () => {
    const ctx = createTestDb('bkfail');
    try {
      saveSettings(
        {
          backup_auto: true,
          backup_folder: ctx.dir,
          backup_freq: 'Daily',
          backup_time: '18:00',
        },
        ctx.db
      );
      const failedAt = new Date(Date.now() - 20 * 60 * 1000);
      ctx.db
        .prepare('INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, 0, ?, ?)')
        .run(stamp(failedAt), 'Failed', '');
      expect(shouldRunScheduledBackup(ctx.db, new Date())).toBe(false);
      expect(shouldRunScheduledBackup(ctx.db, new Date(failedAt.getTime() + 61 * 60 * 1000))).toBe(
        true
      );
    } finally {
      ctx.close();
    }
  });
});

describe('backup zip paths and restore', () => {
  it('writes slash entry names and includes every attachment', () => {
    const ctx = prepareLiveData('bkzip');
    try {
      const zipPath = path.join(ctx.dir, 'out.zip');
      writeBackupZip(ctx.dbPath, path.join(ctx.dir, 'files'), zipPath);
      const zip = new AdmZip(zipPath);
      const names = zip.getEntries().map((entry) => entry.entryName);
      expect(names.every((name) => !name.includes('\\'))).toBe(true);
      expect(names).toContain('data.db');
      expect(names).toContain('files/attachments/note.txt');
      expect(verifyBackupZip(zipPath, path.join(ctx.dir, 'files'))).toEqual({ ok: true });
    } finally {
      ctx.close();
    }
  });

  it('restore accepts old Compress-Archive zips that store files\\ paths', () => {
    const ctx = prepareLiveData('bkold');
    try {
      const staging = path.join(ctx.dir, 'stage');
      fs.mkdirSync(path.join(staging, 'files', 'attachments'), { recursive: true });
      fs.copyFileSync(ctx.dbPath, path.join(staging, 'data.db'));
      fs.writeFileSync(path.join(staging, 'files', 'attachments', 'note.txt'), 'from-old-zip');
      const zipPath = path.join(ctx.dir, 'legacy.zip');
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Compress-Archive -Path '${staging}\\*' -DestinationPath '${zipPath}' -Force`,
        ],
        { windowsHide: true }
      );
      const names = new AdmZip(zipPath).getEntries().map((entry) => entry.entryName);
      expect(names.length).toBeGreaterThan(0);

      ctx.db.close();
      const extracted = extractBackupZip(zipPath, path.join(ctx.dir, 'legacy-out'));
      expect(extracted).toEqual({ ok: true });
      expect(
        fs.readFileSync(path.join(ctx.dir, 'legacy-out', 'files', 'attachments', 'note.txt'), 'utf8')
      ).toBe('from-old-zip');
    } finally {
      ctx.close();
    }
  });

  it('rejects zip entries that escape the data folder and leaves current data alone', async () => {
    const ctx = prepareLiveData('bkslip');
    try {
      const zip = new AdmZip();
      zip.addFile('data.db', fs.readFileSync(ctx.dbPath));
      zip.addFile('../escape.txt', Buffer.from('nope'));
      const zipPath = path.join(ctx.dir, 'slip.zip');
      zip.writeZip(zipPath);
      const before = fs.readFileSync(path.join(ctx.filesDir, 'note.txt'), 'utf8');
      const res = await restoreBackupFromZip(zipPath, ctx.db);
      expect(res.ok).toBe(false);
      expect(fs.readFileSync(path.join(ctx.filesDir, 'note.txt'), 'utf8')).toBe(before);
      const reopened = new Database(ctx.dbPath);
      expect(reopened.prepare('SELECT name FROM businesses WHERE id = 1').get()).toEqual({
        name: 'Test Biz',
      });
      reopened.close();
    } finally {
      ctx.close();
    }
  });

  it('backs up once at a time, verifies the zip, then keeps only the requested copies', async () => {
    const ctx = prepareLiveData('bkrun');
    try {
      fs.writeFileSync(path.join(ctx.backupDir, 'CityNest-backup-20200101-0101.zip'), 'old');
      fs.writeFileSync(path.join(ctx.backupDir, 'CityNest-backup-20200102-0101.zip'), 'old');
      const first = runBackupNow(true, ctx.db);
      const second = runBackupNow(true, ctx.db);
      const [a, b] = await Promise.all([first, second]);
      const results = [a, b];
      expect(results.filter((row) => row.ok)).toHaveLength(1);
      expect(results.some((row) => row.error === 'A backup is already running')).toBe(true);

      const zips = fs
        .readdirSync(ctx.backupDir)
        .filter((name) => name.startsWith('CityNest-backup-') && name.endsWith('.zip'));
      expect(zips.length).toBeLessThanOrEqual(2);
      const newest = zips.sort().reverse()[0];
      const verified = verifyBackupZip(path.join(ctx.backupDir, newest), path.join(ctx.dir, 'files'));
      expect(verified).toEqual({ ok: true });
      expect(fs.readdirSync(ctx.backupDir).some((name) => name.endsWith('.partial'))).toBe(false);

      const names = new AdmZip(path.join(ctx.backupDir, newest))
        .getEntries()
        .map((entry) => entry.entryName);
      expect(names.some((name) => name.includes('drive-oauth'))).toBe(false);
    } finally {
      ctx.close();
    }
  });

  it('does not delete old backups when the new backup fails', async () => {
    const ctx = prepareLiveData('bkkeep');
    try {
      const oldZip = path.join(ctx.backupDir, 'CityNest-backup-20200101-0101.zip');
      fs.writeFileSync(oldZip, 'old');
      const blocked = path.join(ctx.dir, 'blocked-folder');
      fs.writeFileSync(blocked, 'not-a-folder');
      saveSettings({ backup_folder: blocked }, ctx.db);
      const res = await runBackupNow(true, ctx.db);
      expect(res.ok).toBe(false);
      expect(fs.existsSync(oldZip)).toBe(true);
      const failed = ctx.db.prepare(`SELECT result FROM backups ORDER BY id DESC LIMIT 1`).get() as {
        result: string;
      };
      expect(failed.result).toBe('Failed');
    } finally {
      ctx.close();
    }
  });

  it('restores a verified zip and keeps current data if the zip is invalid', async () => {
    const ctx = prepareLiveData('bkrestore');
    try {
      const made = await runBackupNow(true, ctx.db);
      expect(made.ok).toBe(true);
      fs.writeFileSync(path.join(ctx.filesDir, 'note.txt'), 'changed');
      ctx.db.close();
      const restoreDb = new Database(ctx.dbPath);
      const restored = await restoreBackupFromZip(made.filePath!, restoreDb);
      expect(restored.ok).toBe(true);
      expect(fs.readFileSync(path.join(ctx.filesDir, 'note.txt'), 'utf8')).toBe('keep-me');

      const badZip = path.join(ctx.dir, 'bad.zip');
      const zip = new AdmZip();
      zip.addFile('data.db', Buffer.from('not a database'));
      zip.writeZip(badZip);
      const live = new Database(ctx.dbPath);
      const rejected = await restoreBackupFromZip(badZip, live);
      expect(rejected.ok).toBe(false);
      try {
        live.close();
      } catch {
        // extract fails before the live database is closed
      }
      const check = new Database(ctx.dbPath);
      expect(check.prepare('SELECT name FROM businesses WHERE id = 1').get()).toEqual({
        name: 'Test Biz',
      });
      check.close();
      expect(fs.readFileSync(path.join(ctx.filesDir, 'note.txt'), 'utf8')).toBe('keep-me');
    } finally {
      closeDb();
      ctx.close();
    }
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { getBackupStatus, shouldRunScheduledBackup } from '../src/main/services/backup';
import { saveSettings } from '../src/main/services/settings';

function stampHoursAgo(hours: number): string {
  const d = new Date(Date.now() - hours * 3600000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

describe('backup scheduler retry after failure', () => {
  const ctx = createTestDb('bksched');
  afterAll(() => ctx.close());

  function insertBackup(at: string, result: 'Success' | 'Failed') {
    ctx.db
      .prepare('INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, ?, ?, ?)')
      .run(at, result === 'Success' ? 100 : 0, result, result === 'Success' ? 'ok.zip' : '');
  }

  it('retries a failed backup after 1 hour and bases due time on the last success', () => {
    const { db, dir } = ctx;
    saveSettings(
      {
        backup_auto: true,
        backup_folder: dir,
        backup_freq: 'Daily',
        backup_time: '18:00',
      },
      db
    );

    const successAt = stampHoursAgo(30);
    insertBackup(successAt, 'Success');
    insertBackup(stampHoursAgo(0.2), 'Failed');

    const failedRecent = getBackupStatus(db);
    expect(failedRecent.status).toBe('Failed');
    expect(failedRecent.nextText).not.toBe('automatic backup is off');
    expect(shouldRunScheduledBackup(db)).toBe(false);

    db.prepare('DELETE FROM backups WHERE result = ?').run('Failed');
    insertBackup(stampHoursAgo(2), 'Failed');

    const failedReady = getBackupStatus(db);
    expect(failedReady.status).toBe('Failed');
    expect(shouldRunScheduledBackup(db)).toBe(true);

    db.prepare('DELETE FROM backups').run();
    insertBackup(stampHoursAgo(30), 'Success');
    const overdue = getBackupStatus(db);
    expect(overdue.status === 'Due' || overdue.status === 'Overdue').toBe(true);
    expect(overdue.lastAt).toBe(stampHoursAgo(30));
    expect(shouldRunScheduledBackup(db)).toBe(true);
  });
});

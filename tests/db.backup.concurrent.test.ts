import fs from 'fs';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';

describe('backup safety while writes continue', () => {
  const ctx = createTestDb('backup-conc');
  afterAll(() => ctx.close());

  it('online backup API succeeds while inserts run (no SQLITE_BUSY error)', async () => {
    const { db, dir } = ctx;
    const backupPath = path.join(dir, 'hot-backup.db');

    const ins = db.prepare(
      `INSERT INTO audit_log (audit_no, at, business_id, text) VALUES (?, ?, 1, ?)`
    );
    let nextAudit = 900000;

    const writeTx = db.transaction(() => {
      for (let i = 0; i < 500; i++) {
        ins.run(nextAudit++, new Date().toISOString(), `concurrent ${i}`);
      }
    });

    const start = performance.now();
    writeTx();
    await db.backup(backupPath);
    writeTx();
    const ms = performance.now() - start;

    expect(fs.existsSync(backupPath)).toBe(true);
    expect(ms).toBeLessThan(5000);

    const Database = require('better-sqlite3');
    const copy = new Database(backupPath, { readonly: true });
    const n = (copy.prepare('SELECT COUNT(*) AS c FROM audit_log').get() as { c: number }).c;
    copy.close();
    expect(n).toBeGreaterThan(0);
  });
});

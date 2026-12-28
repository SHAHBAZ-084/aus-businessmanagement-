import fs from 'fs';
import os from 'os';
import path from 'path';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  changeAdminPassword,
  changePasswordFromDefault,
  changeUserPassword,
  DEFAULT_LOGIN_PASSWORD,
  verifyAdminPassword,
  verifyLogin,
} from '../src/main/services/auth';
import { createTestDb } from './helpers/testDb';

function insertUser(db: Database.Database, password: string, adminPassword = password): void {
  const hash = bcrypt.hashSync(password, 10);
  const adminHash = bcrypt.hashSync(adminPassword, 10);
  db.prepare(
    'INSERT INTO users (username, password_hash, admin_password_hash) VALUES (?, ?, ?)'
  ).run('admin', hash, adminHash);
}

describe('split user and admin passwords', () => {
  let ctx: ReturnType<typeof createTestDb> | null = null;

  afterEach(() => {
    ctx?.close();
    ctx = null;
  });

  it('migration copies the current password hash so the old password still works', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwd-mig-'));
    const db = new Database(path.join(dir, 'data.db'));
    db.exec(
      `CREATE TABLE IF NOT EXISTS _migrations (
         name TEXT PRIMARY KEY,
         applied_at TEXT NOT NULL DEFAULT (datetime('now'))
       );`
    );
    const migDir = path.join(process.cwd(), 'migrations');
    for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
      if (file === '013_admin_password.sql') continue;
      const sql = fs.readFileSync(path.join(migDir, file), 'utf-8');
      db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
      }).immediate();
    }
    const hash = bcrypt.hashSync('oldpass', 10);
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run('admin', hash);

    const sql = fs.readFileSync(path.join(migDir, '013_admin_password.sql'), 'utf-8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run('013_admin_password.sql');
    }).immediate();

    const row = db
      .prepare('SELECT password_hash, admin_password_hash FROM users WHERE id = 1')
      .get() as { password_hash: string; admin_password_hash: string };
    expect(row.admin_password_hash).toBe(hash);
    expect(verifyLogin('admin', 'oldpass', db).ok).toBe(true);
    expect(verifyAdminPassword('oldpass', db).ok).toBe(true);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('user password cannot open Admin, and admin password cannot unlock the app', () => {
    ctx = createTestDb('pwd-split');
    insertUser(ctx.db, 'user-pass', 'admin-pass');

    expect(verifyLogin('admin', 'user-pass', ctx.db).ok).toBe(true);
    expect(verifyAdminPassword('user-pass', ctx.db).ok).toBe(false);
    expect(verifyLogin('admin', 'admin-pass', ctx.db).ok).toBe(false);
    expect(verifyAdminPassword('admin-pass', ctx.db).ok).toBe(true);
  });

  it('changing the user password does not change the admin password', () => {
    ctx = createTestDb('pwd-user');
    insertUser(ctx.db, 'same-pass', 'same-pass');

    const res = changeUserPassword('same-pass', 'user-new', 'user-new', ctx.db);
    expect(res.ok).toBe(true);
    expect(verifyLogin('admin', 'user-new', ctx.db).ok).toBe(true);
    expect(verifyLogin('admin', 'same-pass', ctx.db).ok).toBe(false);
    expect(verifyAdminPassword('same-pass', ctx.db).ok).toBe(true);
    expect(verifyAdminPassword('user-new', ctx.db).ok).toBe(false);

    const audit = ctx.db
      .prepare(`SELECT text FROM audit_log ORDER BY audit_no DESC LIMIT 1`)
      .get() as { text: string };
    expect(audit.text).toBe('User changed the login password');
    expect(audit.text.toLowerCase()).not.toContain('user-new');
    expect(audit.text.toLowerCase()).not.toContain('same-pass');
  });

  it('changing the admin password does not change the user password', () => {
    ctx = createTestDb('pwd-admin');
    insertUser(ctx.db, 'same-pass', 'same-pass');

    const res = changeAdminPassword('same-pass', 'admin-new', 'admin-new', ctx.db);
    expect(res.ok).toBe(true);
    expect(verifyAdminPassword('admin-new', ctx.db).ok).toBe(true);
    expect(verifyAdminPassword('same-pass', ctx.db).ok).toBe(false);
    expect(verifyLogin('admin', 'same-pass', ctx.db).ok).toBe(true);
    expect(verifyLogin('admin', 'admin-new', ctx.db).ok).toBe(false);

    const audit = ctx.db
      .prepare(`SELECT text FROM audit_log ORDER BY audit_no DESC LIMIT 1`)
      .get() as { text: string };
    expect(audit.text).toBe('Admin changed the admin password');
    expect(audit.text.toLowerCase()).not.toContain('admin-new');
    expect(audit.text.toLowerCase()).not.toContain('same-pass');
  });

  it('requires changing the default password on first sign-in', () => {
    ctx = createTestDb('pwd-default');
    insertUser(ctx.db, DEFAULT_LOGIN_PASSWORD, 'admin-only');

    const login = verifyLogin('admin', DEFAULT_LOGIN_PASSWORD, ctx.db);
    expect(login.ok).toBe(true);
    expect(login.must_change_password).toBe(true);

    const bad = changePasswordFromDefault(
      'admin',
      DEFAULT_LOGIN_PASSWORD,
      DEFAULT_LOGIN_PASSWORD,
      DEFAULT_LOGIN_PASSWORD,
      ctx.db
    );
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/other than the default/i);

    const ok = changePasswordFromDefault(
      'admin',
      DEFAULT_LOGIN_PASSWORD,
      'user-new',
      'user-new',
      ctx.db
    );
    expect(ok.ok).toBe(true);
    expect(verifyLogin('admin', 'user-new', ctx.db).must_change_password).toBeUndefined();
    expect(verifyLogin('admin', DEFAULT_LOGIN_PASSWORD, ctx.db).ok).toBe(false);
  });

  it('rejects a wrong current password, mismatched new passwords, and short passwords', () => {
    ctx = createTestDb('pwd-rules');
    insertUser(ctx.db, 'user-pass', 'admin-pass');

    expect(changeUserPassword('wrong', 'abcd', 'abcd', ctx.db)).toEqual({
      ok: false,
      error: 'Current password is incorrect',
    });
    expect(changeUserPassword('user-pass', 'abcd', 'abce', ctx.db)).toEqual({
      ok: false,
      error: 'The two new passwords do not match',
    });
    expect(changeUserPassword('user-pass', 'ab', 'ab', ctx.db)).toEqual({
      ok: false,
      error: 'New password needs at least 4 characters',
    });
    expect(changeAdminPassword('wrong', 'abcd', 'abcd', ctx.db)).toEqual({
      ok: false,
      error: 'Current admin password is incorrect',
    });
  });
});

import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { getDb } from '../db';
import { addAudit } from './audit';

const MIN_PASSWORD_LENGTH = 4;

type UserRow = {
  id: number;
  username: string;
  password_hash: string;
  admin_password_hash: string;
};

function loadUser(db: Database.Database): UserRow | undefined {
  return db
    .prepare(
      `SELECT id, username, password_hash,
              COALESCE(NULLIF(admin_password_hash, ''), password_hash) AS admin_password_hash
       FROM users ORDER BY id ASC LIMIT 1`
    )
    .get() as UserRow | undefined;
}

function passwordError(newPassword: string, repeatPassword: string): string | null {
  if (newPassword !== repeatPassword) return 'The two new passwords do not match';
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return 'New password needs at least 4 characters';
  }
  return null;
}

export function verifyLogin(
  username: string,
  password: string,
  db: Database.Database = getDb()
): { ok: boolean; username?: string } {
  const cleanUser = (username || '').trim().toLowerCase();
  if (!cleanUser || !password) return { ok: false };
  const rows = db.prepare('SELECT id, username, password_hash FROM users').all() as Array<{
    id: number;
    username: string;
    password_hash: string;
  }>;
  const user = rows.find((u) => u.username.toLowerCase() === cleanUser);
  if (!user) return { ok: false };
  const valid = bcrypt.compareSync(password, user.password_hash);
  if (!valid) return { ok: false };
  return { ok: true, username: user.username };
}

export function verifyAdminPassword(
  password: string,
  db: Database.Database = getDb()
): { ok: boolean } {
  if (!password) return { ok: false };
  const user = loadUser(db);
  if (!user) return { ok: false };
  return { ok: bcrypt.compareSync(password, user.admin_password_hash) };
}

export function getCurrentUsername(db: Database.Database = getDb()): string {
  const row = db.prepare('SELECT username FROM users ORDER BY id ASC LIMIT 1').get() as
    | { username: string }
    | undefined;
  return row ? row.username : 'admin';
}

export function changeUserPassword(
  currentPassword: string,
  newPassword: string,
  repeatPassword: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const user = loadUser(db);
  if (!user) return { ok: false, error: 'User not found' };
  if (!currentPassword || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return { ok: false, error: 'Current password is incorrect' };
  }
  const invalid = passwordError(newPassword, repeatPassword);
  if (invalid) return { ok: false, error: invalid };
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    bcrypt.hashSync(newPassword, 10),
    user.id
  );
  addAudit('User changed the login password', null, db);
  return { ok: true };
}

export function changeAdminPassword(
  currentPassword: string,
  newPassword: string,
  repeatPassword: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const user = loadUser(db);
  if (!user) return { ok: false, error: 'User not found' };
  if (!currentPassword || !bcrypt.compareSync(currentPassword, user.admin_password_hash)) {
    return { ok: false, error: 'Current admin password is incorrect' };
  }
  const invalid = passwordError(newPassword, repeatPassword);
  if (invalid) return { ok: false, error: invalid };
  db.prepare('UPDATE users SET admin_password_hash = ? WHERE id = ?').run(
    bcrypt.hashSync(newPassword, 10),
    user.id
  );
  addAudit('Admin changed the admin password', null, db);
  return { ok: true };
}

export function changeUsername(
  currentAdminPassword: string,
  newUsername: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const user = loadUser(db);
  if (!user) return { ok: false, error: 'User not found' };
  const trimmedUser = (newUsername || '').trim();
  if (!trimmedUser) return { ok: false, error: 'Type a username' };
  if (trimmedUser.toLowerCase() === user.username.toLowerCase()) return { ok: true };
  if (!currentAdminPassword || !bcrypt.compareSync(currentAdminPassword, user.admin_password_hash)) {
    return { ok: false, error: 'Current admin password is incorrect' };
  }
  db.prepare('UPDATE users SET username = ? WHERE id = ?').run(trimmedUser, user.id);
  addAudit('Admin changed the username', null, db);
  return { ok: true };
}

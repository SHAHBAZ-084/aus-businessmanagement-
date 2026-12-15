import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { getDb } from '../db';
import { addAudit } from './audit';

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

export function getCurrentUsername(db: Database.Database = getDb()): string {
  const row = db.prepare('SELECT username FROM users ORDER BY id ASC LIMIT 1').get() as
    | { username: string }
    | undefined;
  return row ? row.username : 'admin';
}

export function changeCredentials(
  currentPassword: string,
  newUsername: string,
  newPassword: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  const user = db.prepare('SELECT id, username, password_hash FROM users ORDER BY id ASC LIMIT 1').get() as
    | { id: number; username: string; password_hash: string }
    | undefined;
  if (!user) return { ok: false, error: 'User not found' };

  const trimmedUser = (newUsername || '').trim();
  if (!trimmedUser) return { ok: false, error: 'Type a username' };

  const wantsUserChange = trimmedUser.toLowerCase() !== user.username.toLowerCase();
  const wantsPassChange = Boolean(newPassword);

  if (wantsUserChange || wantsPassChange) {
    if (!currentPassword || !bcrypt.compareSync(currentPassword, user.password_hash)) {
      return {
        ok: false,
        error: 'Type your current password to change the username or password',
      };
    }
    if (wantsPassChange && newPassword.length < 4) {
      return { ok: false, error: 'New password needs at least 4 characters' };
    }
    const nextHash = wantsPassChange ? bcrypt.hashSync(newPassword, 10) : user.password_hash;
    db.prepare('UPDATE users SET username = ?, password_hash = ? WHERE id = ?').run(
      trimmedUser,
      nextHash,
      user.id
    );
    addAudit('Admin changed the login details', null, db);
  }
  return { ok: true };
}

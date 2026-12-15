import Database from 'better-sqlite3';
import { getDb } from '../db';
import { PublicHoliday } from '../../shared/types';
import { addAudit } from './audit';

export function listPublicHolidays(db: Database.Database = getDb()): PublicHoliday[] {
  return db
    .prepare('SELECT date, name FROM public_holidays ORDER BY date ASC')
    .all() as PublicHoliday[];
}

export function addPublicHoliday(
  date: string,
  name: string,
  db: Database.Database = getDb()
): { ok: boolean; error?: string } {
  if (!date || !name.trim()) return { ok: false, error: 'Enter date and name' };
  db.prepare(
    `INSERT INTO public_holidays (date, name) VALUES (?, ?)
     ON CONFLICT(date) DO UPDATE SET name = excluded.name`
  ).run(date, name.trim());
  addAudit(`Admin added public holiday ${name.trim()} (${date})`, null, db);
  return { ok: true };
}

export function removePublicHoliday(
  date: string,
  db: Database.Database = getDb()
): { ok: boolean } {
  db.prepare('DELETE FROM public_holidays WHERE date = ?').run(date);
  addAudit(`Admin removed public holiday ${date}`, null, db);
  return { ok: true };
}

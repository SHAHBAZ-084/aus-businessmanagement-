import fs from 'fs';
import path from 'path';
import { getDataDir } from './paths';

export function logDbError(context: string, err: unknown): void {
  try {
    const logsDir = path.join(getDataDir(), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const line = `${new Date().toISOString()} [${context}] ${
      err instanceof Error ? `${err.name}: ${err.message}\n${err.stack || ''}` : String(err)
    }\n`;
    fs.appendFileSync(path.join(logsDir, 'db.log'), line, 'utf-8');
  } catch {
    // never throw from logger
  }
}

export function mapSqliteError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  if (code === 'SQLITE_BUSY' || /database is locked/i.test(msg)) {
    return 'The database is busy. Try again in a moment.';
  }
  if (code === 'SQLITE_CONSTRAINT' || /UNIQUE constraint failed/i.test(msg)) {
    if (/invoices\.business_id/i.test(msg) || /invoices\.number/i.test(msg)) {
      return 'Invoice number is already used';
    }
    if (/folio_code/i.test(msg)) return 'Folio code is already used';
    if (/employee_no/i.test(msg)) return 'Employee Id is already used';
    if (/payslips/i.test(msg)) return 'A payslip already exists for that employee and period';
    return 'That record already exists or breaks a rule';
  }
  return msg || 'Something went wrong with the database';
}

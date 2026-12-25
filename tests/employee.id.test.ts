import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { getContact, getNextEmployeeNo, saveContact } from '../src/main/services/contacts';
import { getAllSettings, saveSettings } from '../src/main/services/settings';
import { exportReportCsv, runReport } from '../src/main/services/reports';
import { escapeCsvEmployeeId } from '../src/shared/csv';

function saveEmployee(
  db: Database.Database,
  first: string,
  employeeNo?: string
) {
  return saveContact(
    {
      business_id: 1,
      type: 'Employee',
      first_name: first,
      last_name: 'Staff',
      employee: employeeNo === undefined ? {} : { employee_no: employeeNo },
    },
    db
  );
}

describe('employee id', () => {
  const ctx = createTestDb('employee-id');
  afterAll(() => ctx.close());

  it('starts at 00001 and keeps leading zeros', () => {
    const { db } = ctx;
    expect(getAllSettings(db).employee_id_start).toBe('00001');
    expect(getNextEmployeeNo(db)).toBe('00001');
    expect(getNextEmployeeNo(db)).toBe('00001');
    expect(getAllSettings(db).employee_id_start).toBe('00001');

    const saved = saveEmployee(db, 'Ann', '00001');
    expect(saved.ok, saved.error).toBe(true);
    expect(saved.contact?.employee?.employee_no).toBe('00001');
    expect(getAllSettings(db).employee_id_start).toBe('00002');
    expect(getNextEmployeeNo(db)).toBe('00002');
  });

  it('does not advance when the form is only opened, and a blank box takes the next id', () => {
    const { db } = ctx;
    const before = getAllSettings(db).employee_id_start;
    expect(getNextEmployeeNo(db)).toBe(before);
    expect(getAllSettings(db).employee_id_start).toBe(before);

    const saved = saveEmployee(db, 'Bea', '');
    expect(saved.ok, saved.error).toBe(true);
    expect(saved.contact?.employee?.employee_no).toBe(before);
    expect(getNextEmployeeNo(db)).not.toBe(before);
  });

  it('keeps a manual id and does not move the counter', () => {
    const { db } = ctx;
    const before = getAllSettings(db).employee_id_start;
    const saved = saveEmployee(db, 'Cara', 'Ab 12');
    expect(saved.ok, saved.error).toBe(true);
    expect(saved.contact?.employee?.employee_no).toBe('Ab 12');
    expect(getAllSettings(db).employee_id_start).toBe(before);

    const dup = saveEmployee(db, 'Dee', 'ab12');
    expect(dup.ok).toBe(false);
    expect(dup.error).toBe('Employee Id is already used');

    const bad = saveEmployee(db, 'Eve', 'AB-12');
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe('Employee Id must use letters and numbers');
  });

  it('skips a used id and never reuses one automatically', () => {
    const { db } = ctx;
    saveSettings({ employee_id_start: '00010' }, db);
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('EMP9010', 1, 'Employee', 'Fay Staff', 'Fay', 'Staff')`
    ).run();
    const takenId = (
      db.prepare(`SELECT id FROM contacts WHERE folio_code = 'EMP9010'`).get() as { id: number }
    ).id;
    db.prepare(
      `INSERT INTO employee_profiles (contact_id, employee_no, rate_cents, default_hours)
       VALUES (?, '00010', 0, 0)`
    ).run(takenId);
    expect(getAllSettings(db).employee_id_start).toBe('00010');
    expect(getNextEmployeeNo(db)).toBe('00011');

    const saved = saveEmployee(db, 'Gus', getNextEmployeeNo(db));
    expect(saved.ok, saved.error).toBe(true);
    expect(saved.contact?.employee?.employee_no).toBe('00011');
    expect(getAllSettings(db).employee_id_start).toBe('00012');
  });

  it('uses the digit width from Next Employee ID', () => {
    const { db } = ctx;
    saveSettings({ employee_id_start: '000100' }, db);
    expect(getAllSettings(db).employee_id_start).toBe('000100');
    expect(getNextEmployeeNo(db)).toBe('000100');
    expect(() => saveSettings({ employee_id_start: '12A' }, db)).toThrow(/digits only/);
  });

  it('does not renumber old ids and does not start from the highest old id', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO contacts (folio_code, business_id, type, name, first_name, last_name)
       VALUES ('EMP9001', 1, 'Employee', 'Old Staff', 'Old', 'Staff')`
    ).run();
    const oldId = Number(
      (db.prepare(`SELECT id FROM contacts WHERE folio_code = 'EMP9001'`).get() as { id: number }).id
    );
    db.prepare(
      `INSERT INTO employee_profiles (contact_id, employee_no, rate_cents, default_hours)
       VALUES (?, '14849202', 0, 0)`
    ).run(oldId);

    saveSettings({ employee_id_start: '00020' }, db);
    expect(getNextEmployeeNo(db)).toBe('00020');
    expect(getContact(oldId, db)?.employee?.employee_no).toBe('14849202');
  });

  it('shows the id with zeros on the employee details report and keeps zeros in CSV', () => {
    const { db } = ctx;
    const report = runReport('employee_details', 1, { exportAll: true }, db);
    expect(report.columns[0]).toBe('Employee Id');
    expect(report.rows.some((r) => r.cells[0] === '00001')).toBe(true);
    expect(report.rows.some((r) => r.cells[0] === '14849202')).toBe(true);

    const csv = exportReportCsv('employee_details', 1, {}, db);
    expect(csv).toContain(escapeCsvEmployeeId('00001'));
    expect(csv).toContain('14849202');
    expect(escapeCsvEmployeeId('00001')).toBe('"=""00001"""');
  });
});

describe('employee id migration', () => {
  it('sets Next Employee ID to 00001 and leaves existing employee ids unchanged', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'empid-mig-'));
    const db = new Database(path.join(dir, 'data.db'));
    db.pragma('foreign_keys = ON');
    db.exec(
      `CREATE TABLE IF NOT EXISTS _migrations (
         name TEXT PRIMARY KEY,
         applied_at TEXT NOT NULL DEFAULT (datetime('now'))
       );`
    );
    const migDir = path.join(process.cwd(), 'migrations');
    const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (file === '024_next_employee_id.sql') break;
      db.exec(fs.readFileSync(path.join(migDir, file), 'utf-8'));
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
    }
    db.prepare(`INSERT INTO settings (key, value) VALUES ('employee_id_start', '1')`).run();
    db.prepare(
      `INSERT INTO businesses (id, name, legal_name, next_invoice_no, color_name, sort)
       VALUES (1, 'Biz', 'Biz', 1, 'Blue', 0)`
    ).run();
    db.prepare(
      `INSERT INTO contacts (id, folio_code, business_id, type, name, first_name, last_name)
       VALUES (1, 'EMP0001', 1, 'Employee', 'Old Staff', 'Old', 'Staff')`
    ).run();
    db.prepare(
      `INSERT INTO employee_profiles (contact_id, employee_no, rate_cents, default_hours)
       VALUES (1, '14849202', 0, 0)`
    ).run();

    db.exec(fs.readFileSync(path.join(migDir, '024_next_employee_id.sql'), 'utf-8'));
    const setting = db.prepare(`SELECT value FROM settings WHERE key = 'employee_id_start'`).get() as {
      value: string;
    };
    const emp = db.prepare(`SELECT employee_no FROM employee_profiles WHERE contact_id = 1`).get() as {
      employee_no: string;
    };
    expect(setting.value).toBe('"00001"');
    expect(emp.employee_no).toBe('14849202');
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  checkContactFileOpen,
  isSafeContactFile,
  lookupContactFilePath,
  resolveInsideFilesDir,
} from '../src/main/services/contactFiles';

describe('contact file open checks', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function tempFilesDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-files-'));
    dirs.push(dir);
    return dir;
  }

  it('allows pdf, images, Word, Excel, csv and txt, and blocks executables and scripts', () => {
    for (const name of [
      'a.pdf',
      'a.PNG',
      'a.jpg',
      'a.jpeg',
      'a.gif',
      'a.webp',
      'a.doc',
      'a.docx',
      'a.xls',
      'a.xlsx',
      'a.csv',
      'a.txt',
    ]) {
      expect(isSafeContactFile(name)).toBe(true);
    }
    for (const name of [
      'a.exe',
      'a.bat',
      'a.cmd',
      'a.com',
      'a.msi',
      'a.js',
      'a.vbs',
      'a.ps1',
      'a.scr',
      'a.pdf.exe',
      'a.sh',
    ]) {
      expect(isSafeContactFile(name)).toBe(false);
    }
  });

  it('accepts a file inside the app files folder and rejects paths that escape it', () => {
    const filesDir = tempFilesDir();
    const inside = path.join(filesDir, 'attachments', 'contacts', '1', 'note.pdf');
    fs.mkdirSync(path.dirname(inside), { recursive: true });
    fs.writeFileSync(inside, 'pdf');

    expect(resolveInsideFilesDir(inside, filesDir)).toBe(path.resolve(inside));
    expect(checkContactFileOpen(inside, filesDir)).toEqual({
      ok: true,
      path: fs.realpathSync(inside),
    });

    const outside = path.join(path.dirname(filesDir), 'outside.pdf');
    expect(resolveInsideFilesDir(outside, filesDir)).toBeNull();
    expect(checkContactFileOpen(outside, filesDir).ok).toBe(false);

    const escaped = path.join(filesDir, 'attachments', '..', '..', 'outside.pdf');
    expect(resolveInsideFilesDir(escaped, filesDir)).toBeNull();

    const missing = path.join(filesDir, 'missing.pdf');
    expect(checkContactFileOpen(missing, filesDir)).toEqual({
      ok: false,
      error: 'File is missing',
    });

    const exe = path.join(filesDir, 'run.exe');
    fs.writeFileSync(exe, 'MZ');
    expect(checkContactFileOpen(exe, filesDir)).toEqual({
      ok: false,
      error: 'This file type cannot be opened',
    });
  });
});

describe('contact file lookup by id', () => {
  const ctx = createTestDb('contact-files');
  let attachmentId = 0;
  let documentId = 0;

  beforeAll(() => {
    const att = ctx.db
      .prepare(
        'INSERT INTO contact_attachments (contact_id, file_name, file_path) VALUES (1, ?, ?)'
      )
      .run('note.pdf', 'C:\\stored\\note.pdf');
    attachmentId = Number(att.lastInsertRowid);
    const type = ctx.db
      .prepare(
        `INSERT INTO list_items (list_key, name, active, sort)
         VALUES ('document_types', 'Licence', 1, 1)`
      )
      .run();
    const doc = ctx.db
      .prepare(
        `INSERT INTO contact_documents (contact_id, doc_type_item_id, reference, file_path)
         VALUES (1, ?, 'LIC-1', ?)`
      )
      .run(Number(type.lastInsertRowid), 'C:\\stored\\licence.pdf');
    documentId = Number(doc.lastInsertRowid);
  });

  afterAll(() => {
    ctx.close();
  });

  it('looks up the stored path from an attachment or document id and rejects a file path', () => {
    expect(lookupContactFilePath('attachment', attachmentId, ctx.db)).toEqual({
      ok: true,
      path: 'C:\\stored\\note.pdf',
    });
    expect(lookupContactFilePath('document', documentId, ctx.db)).toEqual({
      ok: true,
      path: 'C:\\stored\\licence.pdf',
    });
    expect(lookupContactFilePath('attachment', 'C:\\stored\\note.pdf', ctx.db)).toEqual({
      ok: false,
      error: 'File is missing',
    });
    expect(lookupContactFilePath('attachment', 999999, ctx.db)).toEqual({
      ok: false,
      error: 'File is missing',
    });
  });
});

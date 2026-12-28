import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { logAppEvent, sanitizeLogText, setAppLogDir } from '../src/main/appLog';

describe('appLog', () => {
  let dir: string;

  afterEach(() => {
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
      dir = '';
    }
  });

  it('redacts passwords and emails from log text', () => {
    const raw = 'login password=secret123 user@example.com "password":"abc"';
    const out = sanitizeLogText(raw);
    expect(out).not.toContain('secret123');
    expect(out).not.toContain('user@example.com');
    expect(out).toContain('[redacted]');
    expect(out).toContain('[email-redacted]');
  });

  it('writes sanitized lines under userData logs', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-log-'));
    setAppLogDir(dir);
    logAppEvent('test', 'hello', { password: 'do-not-log' });
    const file = path.join(dir, 'logs', 'app.log');
    expect(fs.existsSync(file)).toBe(true);
    const text = fs.readFileSync(file, 'utf-8');
    expect(text).toContain('[test]');
    expect(text).toContain('hello');
    expect(text).not.toContain('do-not-log');
  });
});
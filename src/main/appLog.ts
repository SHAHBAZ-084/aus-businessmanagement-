import fs from 'fs';
import path from 'path';

let logDir: string | null = null;

export function setAppLogDir(userDataPath: string): void {
  logDir = path.join(userDataPath, 'logs');
  try {
    fs.mkdirSync(logDir, { recursive: true });
  } catch {
    // ignore
  }
}

const REDACT_PATTERNS: Array<(line: string) => string> = [
  (s) => s.replace(/("password(?:_hash)?"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"'),
  (s) => s.replace(/(password\s*[=:]\s*)\S+/gi, '$1[redacted]'),
  (s) => s.replace(/\b\d{8,9}\b/g, '[id-redacted]'),
  (s) => s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email-redacted]'),
];

export function sanitizeLogText(text: string): string {
  let out = String(text || '');
  for (const fn of REDACT_PATTERNS) {
    out = fn(out);
  }
  if (out.length > 8000) {
    out = `${out.slice(0, 8000)}…[truncated]`;
  }
  return out;
}

export function logAppEvent(
  source: string,
  message: string,
  detail?: unknown
): void {
  try {
    if (!logDir) return;
    const parts = [message];
    if (detail !== undefined) {
      const raw =
        detail instanceof Error
          ? `${detail.name}: ${detail.message}\n${detail.stack || ''}`
          : typeof detail === 'string'
            ? detail
            : JSON.stringify(detail);
      parts.push(sanitizeLogText(raw));
    }
    const line = `${new Date().toISOString()} [${source}] ${sanitizeLogText(parts.join(' | '))}\n`;
    fs.appendFileSync(path.join(logDir, 'app.log'), line, 'utf-8');
  } catch {
    // never throw from logger
  }
}
import fs from 'fs';
import http from 'http';
import path from 'path';

const BRIDGE = 'http://127.0.0.1:17865';

function readTokenFromDisk(): string | null {
  const candidates = [
    path.join(process.cwd(), '.bridge-token'),
    process.env.PBM_DATA_DIR ? path.join(process.env.PBM_DATA_DIR, 'bridge.token') : '',
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const t = fs.readFileSync(p, 'utf8').trim();
        if (t) return t;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function fetchToken(): Promise<string> {
  const fromDisk = readTokenFromDisk();
  if (fromDisk) return fromDisk;
  return new Promise((resolve, reject) => {
    const req = http.get(`${BRIDGE}/token`, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { token?: string };
          if (!parsed.token) reject(new Error('no bridge token'));
          else resolve(parsed.token);
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
  });
}

let sessionReady = false;

async function rawInvoke<T = unknown>(channel: string, args: unknown[] = []): Promise<T> {
  const token = await fetchToken();
  const body = JSON.stringify({ channel, args });
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${BRIDGE}/invoke`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          try {
            const parsed = JSON.parse(raw) as { ok?: boolean; result?: T; error?: string };
            if (!parsed.ok) reject(new Error(parsed.error || raw));
            else resolve(parsed.result as T);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function ensureSession(): Promise<void> {
  if (sessionReady) return;
  const res = await rawInvoke<{ ok: boolean }>('auth:login', ['admin', '1234']);
  if (!res?.ok) throw new Error('E2E bridge auth:login failed');
  // Elevate for Admin-only channels used by paging seed / audit walks
  const admin = await rawInvoke<{ ok: boolean }>('auth:adminLogin', ['1234']);
  if (!admin?.ok) throw new Error('E2E bridge auth:adminLogin failed');
  sessionReady = true;
}

export async function bridgeInvoke<T = unknown>(
  channel: string,
  args: unknown[] = []
): Promise<T> {
  if (channel !== 'auth:login' && channel !== 'auth:lock' && channel !== 'settings:getAll') {
    await ensureSession();
  }
  return rawInvoke<T>(channel, args);
}

export async function walkAllPages<T>(
  fetchPage: (cursor: string | null) => Promise<{ rows: T[]; nextCursor: string | null }>,
  keyOf: (row: T) => string | number
): Promise<T[]> {
  const out: T[] = [];
  const seen = new Set<string | number>();
  let cursor: string | null = null;
  for (let pages = 0; pages < 10_000; pages++) {
    const page = await fetchPage(cursor);
    for (const row of page.rows) {
      const k = keyOf(row);
      if (seen.has(k)) throw new Error(`duplicate key ${String(k)}`);
      seen.add(k);
      out.push(row);
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out;
}

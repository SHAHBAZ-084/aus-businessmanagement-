import http from 'http';

const BRIDGE = 'http://127.0.0.1:17865';

export async function bridgeInvoke<T = unknown>(
  channel: string,
  args: unknown[] = []
): Promise<T> {
  const body = JSON.stringify({ channel, args });
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${BRIDGE}/invoke`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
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

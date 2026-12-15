/**
 * Read-only worker for long-running queries (reports / CSV / heavy search).
 * Opened with openReadonlyDatabase so WAL writers in the main process are not blocked.
 */
import { parentPort, workerData } from 'worker_threads';
import Database from 'better-sqlite3';

type WorkerRequest =
  | { id: number; op: 'explain'; sql: string; params?: unknown[] }
  | { id: number; op: 'query'; sql: string; params?: unknown[] }
  | { id: number; op: 'close' };

const dbPath = String((workerData as { dbPath?: string })?.dbPath || '');
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
db.pragma('busy_timeout = 5000');
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -20000');

parentPort?.on('message', (msg: WorkerRequest) => {
  try {
    if (msg.op === 'close') {
      db.close();
      parentPort?.postMessage({ id: msg.id, ok: true });
      return;
    }
    if (msg.op === 'explain') {
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN ${msg.sql}`)
        .all(...(msg.params || [])) as Array<Record<string, unknown>>;
      parentPort?.postMessage({ id: msg.id, ok: true, plan });
      return;
    }
    if (msg.op === 'query') {
      const rows = db.prepare(msg.sql).all(...(msg.params || []));
      parentPort?.postMessage({ id: msg.id, ok: true, rows });
      return;
    }
  } catch (err) {
    parentPort?.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

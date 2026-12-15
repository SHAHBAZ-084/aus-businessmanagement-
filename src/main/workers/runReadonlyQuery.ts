import path from 'path';
import { Worker } from 'worker_threads';
import { getDbPath } from '../db/paths';

type WorkerReply =
  | { id: number; ok: true; rows?: unknown[]; plan?: unknown[] }
  | { id: number; ok: false; error: string };

let seq = 1;

/**
 * Run a read-only SQL query off the Electron main thread (STEP 2).
 * Uses WAL-compatible readonly connection inside the worker.
 */
export function runReadonlyQuery(
  sql: string,
  params: unknown[] = [],
  dbPath = getDbPath()
): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const id = seq++;
    const workerPath = path.join(__dirname, 'dbWorker.js');
    const worker = new Worker(workerPath, { workerData: { dbPath } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Readonly query timed out'));
    }, 120_000);

    worker.on('message', (msg: WorkerReply) => {
      if (msg.id !== id) return;
      clearTimeout(timer);
      void worker.terminate();
      if (!msg.ok) {
        reject(new Error(msg.error));
        return;
      }
      resolve(msg.rows || []);
    });
    worker.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    worker.postMessage({ id, op: 'query', sql, params });
  });
}

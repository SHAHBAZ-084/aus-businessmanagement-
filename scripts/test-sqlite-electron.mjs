import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const electron = require('electron');

const code = `
try {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  console.log('electron-sqlite-ok', db.prepare('SELECT 1 AS n').get());
  db.close();
} catch (e) {
  console.error('electron-sqlite-fail', e.message);
  process.exit(1);
}
`;

const r = spawnSync(electron, ['-e', code], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});

process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
process.exit(r.status === 0 ? 0 : 1);
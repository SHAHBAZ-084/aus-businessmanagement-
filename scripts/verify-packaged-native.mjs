import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const root = process.cwd();
const unpacked = path.join(root, 'release', 'win-unpacked');

if (!fs.existsSync(unpacked)) {
  console.error('Missing release/win-unpacked — run npm run package:dir first.');
  process.exit(1);
}

const matches = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) walk(full);
    else if (
      name.name === 'win32-x64.node' ||
      name.name.endsWith('better_sqlite3.node')
    ) {
      matches.push(full);
    }
  }
}
walk(unpacked);

if (!matches.length) {
  console.error('SQLite native prebuild (.node) not found under release/win-unpacked');
  process.exit(1);
}
console.log('Found native module:', matches[0]);

const sqliteRoots = [
  path.join(unpacked, 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3'),
  path.join(unpacked, 'resources', 'app', 'node_modules', 'better-sqlite3'),
];
const sqliteRoot = sqliteRoots.find((p) => fs.existsSync(path.join(p, 'package.json')));
if (!sqliteRoot) {
  console.error('better-sqlite3 package folder not found under resources');
  process.exit(1);
}

const req = createRequire(path.join(sqliteRoot, 'package.json'));
try {
  const Database = req(path.join(sqliteRoot, 'lib', 'index.js'));
  const db = new Database(':memory:');
  expectOk(db.prepare('SELECT 1 AS n').get().n === 1);
  db.close();
  console.log('better-sqlite3 loads and queries OK from packaged layout.');
} catch (err) {
  console.error('better-sqlite3 failed to load:', err);
  process.exit(1);
}

function expectOk(ok) {
  if (!ok) process.exit(1);
}
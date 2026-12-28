import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const unpacked = path.join(root, 'release', 'win-unpacked');
const exeName = 'Property Business Management.exe';
const defaultExe = path.join(unpacked, exeName);
const label = process.env.PBM_SMOKE_LABEL || 'win-unpacked';
const exePath = process.env.PBM_SMOKE_EXE || defaultExe;

if (!fs.existsSync(exePath)) {
  console.error('Missing', exePath, '— run npm run package first.');
  process.exit(1);
}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbm-smoke-data-'));
const dataDir = path.join(userDataDir, 'pbm-data');
fs.mkdirSync(dataDir, { recursive: true });
const logPath = path.join(userDataDir, 'logs', 'app.log');
const dbPath = path.join(dataDir, 'data.db');

const child = spawn(exePath, [`--user-data-dir=${userDataDir}`], {
  detached: false,
  stdio: 'ignore',
  env: {
    ...process.env,
    PBM_DATA_DIR: dataDir,
  },
});

const timeoutMs = label === 'portable' ? 90_000 : 60_000;
const started = Date.now();

function killApp() {
  try {
    child.kill();
  } catch {
    // ignore
  }
}

const timer = setInterval(() => {
  if (fs.existsSync(logPath)) {
    const text = fs.readFileSync(logPath, 'utf-8');
    if (text.includes('app ready')) {
      const bad = ['uncaughtException', 'unhandledRejection', 'preload-error'];
      const hit = bad.find((k) => text.includes(k));
      if (hit) {
        clearInterval(timer);
        console.error(`[${label}] app.log contains "${hit}" after startup.`);
        console.error(text);
        killApp();
        process.exit(1);
      }
      if (!fs.existsSync(dbPath)) {
        clearInterval(timer);
        console.error(`[${label}] data.db was not created — database may have failed.`);
        killApp();
        process.exit(1);
      }
      clearInterval(timer);
      console.log(`[${label}] OK — app ready, database created, no fatal log entries.`);
      killApp();
      process.exit(0);
    }
  }
  if (Date.now() - started > timeoutMs) {
    clearInterval(timer);
    console.error('Timed out waiting for app.log. Expected:', logPath);
    if (fs.existsSync(logPath)) {
      console.error(fs.readFileSync(logPath, 'utf-8'));
    } else {
      console.error('Log file was never created under', userDataDir);
      if (fs.existsSync(userDataDir)) {
        for (const f of fs.readdirSync(userDataDir)) {
          console.error(' -', f);
        }
      }
    }
    killApp();
    process.exit(1);
  }
}, 500);

child.on('error', (err) => {
  clearInterval(timer);
  console.error('Failed to spawn exe:', err);
  process.exit(1);
});

child.on('exit', (code) => {
  if (Date.now() - started < timeoutMs && code !== 0) {
    clearInterval(timer);
    console.error('Exe exited early with code', code);
    process.exit(1);
  }
});
import { spawn, type ChildProcess, execSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import waitOn from 'wait-on';

const ROOT = path.resolve(__dirname, '..');
const RUNTIME = path.join(__dirname, '.runtime.json');

type RuntimeState = {
  dataDir: string;
  spawned: boolean;
  vitePid?: number;
  electronPid?: number;
};

async function bridgeHealthy(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:17865/health', (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function spawnDetached(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv
): ChildProcess {
  return spawn(command, args, {
    cwd: ROOT,
    env,
    stdio: 'ignore',
    detached: true,
    shell: process.platform === 'win32',
  });
}

export default async function globalSetup(): Promise<void> {
  process.env.CN_TODAY = process.env.CN_TODAY || '2026-12-10';

  const state: RuntimeState = {
    dataDir: process.env.PBM_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'pbm-e2e-')),
    spawned: false,
  };

  if (await bridgeHealthy()) {
    if (process.env.PBM_E2E_REUSE_DEV === '1') {
      fs.writeFileSync(RUNTIME, JSON.stringify(state));
      return;
    }
    throw new Error(
      'HTTP bridge is already running (npm run dev?). Stop it for isolated E2E, or set PBM_E2E_REUSE_DEV=1 to run smoke tests against that session.'
    );
  }

  if (process.env.PBM_E2E_SKIP_SPAWN === '1') {
    throw new Error(
      'HTTP bridge is not running on 127.0.0.1:17865. Start the app with `npm run dev` or unset PBM_E2E_SKIP_SPAWN.'
    );
  }

  execSync('npx tsc -p tsconfig.electron.json', { cwd: ROOT, stdio: 'inherit' });

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    CN_TODAY: process.env.CN_TODAY,
    PBM_DATA_DIR: state.dataDir,
    PBM_E2E: '1',
    PBM_DEV_BRIDGE: '1',
  };

  const vite = spawnDetached('npx', ['vite', '--host', '127.0.0.1', '--port', '5173'], childEnv);
  vite.unref();
  state.vitePid = vite.pid;

  await waitOn({
    resources: ['http-get://127.0.0.1:5173'],
    timeout: 120_000,
    interval: 500,
    tcpTimeout: 2_000,
    validateStatus: () => true,
  });

  const electron = spawnDetached('npx', ['electron', '.'], childEnv);
  electron.unref();
  state.electronPid = electron.pid;
  state.spawned = true;

  await waitOn({
    resources: ['http-get://127.0.0.1:17865/health'],
    timeout: 120_000,
    interval: 500,
    tcpTimeout: 2_000,
  });

  fs.writeFileSync(RUNTIME, JSON.stringify(state));
}
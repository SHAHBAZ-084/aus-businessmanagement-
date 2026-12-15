import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const RUNTIME = path.join(__dirname, '.runtime.json');

function killPid(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', shell: true });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
    }
  }
}

export default async function globalTeardown(): Promise<void> {
  if (!fs.existsSync(RUNTIME)) return;
  const state = JSON.parse(fs.readFileSync(RUNTIME, 'utf-8')) as {
    spawned?: boolean;
    vitePid?: number;
    electronPid?: number;
  };
  if (!state.spawned) {
    fs.unlinkSync(RUNTIME);
    return;
  }
  killPid(state.electronPid);
  killPid(state.vitePid);
  fs.unlinkSync(RUNTIME);
}
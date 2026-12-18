/**
 * Launch Electron with PBM_DEV_BRIDGE=1 so the Vite browser preview can talk
 * to the local HTTP bridge. Packaged builds never set this flag.
 */
import { spawn } from 'child_process';

process.env.PBM_DEV_BRIDGE = '1';
const child = spawn('npx', ['electron', '.'], {
  stdio: 'inherit',
  shell: true,
  env: process.env,
});
child.on('exit', (code) => process.exit(code ?? 0));

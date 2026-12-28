import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const release = path.join(root, 'release');
const smokeScript = path.join(root, 'scripts', 'smoke-packaged-exe.mjs');

const candidates = [
  {
    label: 'win-unpacked',
    exe: path.join(release, 'win-unpacked', 'Property Business Management.exe'),
  },
  {
    label: 'portable',
    exe: path.join(release, 'Property Business Management-1.0.0-Portable.exe'),
  },
];

let ran = 0;
for (const { label, exe } of candidates) {
  if (!fs.existsSync(exe)) {
    console.warn(`[${label}] skip — not found:`, exe);
    continue;
  }
  const r = spawnSync(process.execPath, [smokeScript], {
    cwd: root,
    env: {
      ...process.env,
      PBM_SMOKE_EXE: exe,
      PBM_SMOKE_LABEL: label,
    },
    stdio: 'inherit',
  });
  if (r.status !== 0) {
    process.exit(r.status ?? 1);
  }
  ran += 1;
}

if (!ran) {
  console.error('No release executables found — run npm run package first.');
  process.exit(1);
}
console.log(`Smoke-tested ${ran} release executable(s).`);
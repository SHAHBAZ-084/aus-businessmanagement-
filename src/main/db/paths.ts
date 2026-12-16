import fs from 'fs';
import path from 'path';

/** Electron `app` is only available inside the main process; plain Node/tsx must not assume it. */
function getElectronApp():
  | { getPath: (name: string) => string; getAppPath: () => string }
  | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as
      | { app?: { getPath: (name: string) => string; getAppPath: () => string } }
      | string;
    if (electron && typeof electron === 'object' && electron.app) {
      return electron.app;
    }
  } catch {
    // ignore — CLI seeds and tests run outside Electron
  }
  return undefined;
}

const electronApp = getElectronApp();

export function getDataDir(): string {
  if (process.env.PBM_DATA_DIR) {
    return process.env.PBM_DATA_DIR;
  }
  const appData =
    electronApp?.getPath?.('appData') ||
    process.env.APPDATA ||
    path.join(process.env.USERPROFILE || process.cwd(), 'AppData', 'Roaming');
  return path.join(appData, 'CityNestBusinessManager');
}

export function getFilesDir(): string {
  return path.join(getDataDir(), 'files');
}

export function getSubFilesDir(
  sub: 'logos' | 'templates' | 'attachments' | 'photos'
): string {
  return path.join(getFilesDir(), sub);
}

export function getDbPath(): string {
  return path.join(getDataDir(), 'data.db');
}

export function getMigrationsDir(): string {
  const candidates = [
    electronApp?.getAppPath ? path.join(electronApp.getAppPath(), 'migrations') : '',
    path.join(__dirname, '..', '..', 'migrations'),
    path.join(process.cwd(), 'migrations'),
    path.join(
      typeof (process as NodeJS.Process & { resourcesPath?: unknown }).resourcesPath === 'string'
        ? ((process as NodeJS.Process & { resourcesPath: string }).resourcesPath)
        : '',
      'migrations'
    ),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error('Migrations folder not found');
}

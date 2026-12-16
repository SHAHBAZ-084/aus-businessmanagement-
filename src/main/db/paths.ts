import fs from 'fs';
import path from 'path';
import { app } from 'electron';

export function getDataDir(): string {
  if (process.env.PBM_DATA_DIR) {
    return process.env.PBM_DATA_DIR;
  }
  const appData =
    app?.getPath?.('appData') ||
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
    path.join(app.getAppPath(), 'migrations'),
    path.join(__dirname, '..', '..', 'migrations'),
    path.join(process.cwd(), 'migrations'),
    path.join(process.resourcesPath || '', 'migrations'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error('Migrations folder not found');
}

import path from 'path';
import { app, WebContents } from 'electron';
import { logAppEvent } from './appLog';

/** True when the webContents is showing the crash-recovery HTML page. */
export function isRecoveryPageUrl(url: string): boolean {
  const u = String(url || '').toLowerCase();
  return u.includes('reload.html') && u.includes('recovery');
}

export function mainAppHtmlPath(): string {
  return path.join(app.getAppPath(), 'dist', 'index.html');
}

export function shouldLoadViteDevServer(): boolean {
  const devUrl = process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://localhost:5173' : '');
  return Boolean(devUrl && process.env.ELECTRON_LOAD_DIST !== '1');
}

export function mainAppDevServerUrl(): string {
  return process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
}

/** Load the real application UI (not the recovery page). */
export function loadMainApplication(wc: WebContents): Promise<void> {
  if (wc.isDestroyed()) {
    return Promise.resolve();
  }
  if (shouldLoadViteDevServer()) {
    return wc.loadURL(mainAppDevServerUrl()).catch((err) => {
      logAppEvent('main', 'loadMainApplication dev URL failed', err);
      throw err;
    });
  }
  const distHtml = mainAppHtmlPath();
  return wc.loadFile(distHtml).catch((err) => {
    logAppEvent('main', 'loadMainApplication loadFile failed', { distHtml, err });
    throw err;
  });
}
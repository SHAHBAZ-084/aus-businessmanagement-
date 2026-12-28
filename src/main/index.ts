import path from 'path';
import { app, BrowserWindow, dialog, session } from 'electron';
import { setAppLogDir, logAppEvent } from './appLog';
import { attachWebContentsRecovery, registerAppProcessRecovery } from './crashRecovery';
import { initDatabase, closeDb } from './db';
import { shouldStartHttpBridge, startHttpBridge } from './httpBridge';
import { registerIpcHandlers } from './ipc';
import { setSessionLockListener } from './sessionGate';
import { startBackupScheduler, stopBackupScheduler } from './services/backup';
import { verifyAuditChainAtStartup } from './services/audit';
import { APP_TITLE } from '../shared/constants';
import { DEV_CSP, PRODUCTION_CSP } from '../shared/csp';

let mainWindow: BrowserWindow | null = null;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createMainWindow(): void {
  const preloadPath = path.join(__dirname, '..', 'preload', 'index.js');

  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'assets', 'icon.png')
    : path.join(__dirname, '..', '..', 'assets', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 700,
    title: APP_TITLE,
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const allowedLocal =
      url.startsWith('http://localhost:5173') ||
      url.startsWith('file://') ||
      url.startsWith('data:text/html');
    if (!allowedLocal) {
      e.preventDefault();
    }
  });

  mainWindow.webContents.on('preload-error', (_event, _path, error) => {
    console.error('Preload failed:', error);
  });

  attachWebContentsRecovery(mainWindow);

  const devUrl = process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://localhost:5173' : '');
  if (devUrl && process.env.ELECTRON_LOAD_DIST !== '1') {
    void mainWindow.loadURL(devUrl).catch((err) => {
      console.error('Failed to load Vite URL:', err);
    });
    if (!app.isPackaged) {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  } else {
    // Packaged: files live inside app.asar at dist/index.html (next to dist-electron/)
    const distHtml = path.join(app.getAppPath(), 'dist', 'index.html');
    void mainWindow.loadFile(distHtml).catch((err) => {
      console.error('Failed to load dist HTML:', distHtml, err);
      dialog.showErrorBox(APP_TITLE, `Could not open the app UI:\n${distHtml}\n\n${err}`);
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
  setAppLogDir(app.getPath('userData'));
  logAppEvent('main', 'app ready');
  registerAppProcessRecovery();
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [app.isPackaged ? PRODUCTION_CSP : DEV_CSP],
      },
    });
  });

  try {
    initDatabase();
    verifyAuditChainAtStartup();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Database init failed:', err);
    dialog.showErrorBox(APP_TITLE, `Database failed to start:\n${message}`);
    app.quit();
    return;
  }
  registerIpcHandlers(() => {
    if (mainWindow) {
      mainWindow.webContents.reload();
    }
  });
  setSessionLockListener(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('session:locked');
    }
  });
  if (shouldStartHttpBridge({ isPackaged: app.isPackaged, env: process.env })) {
    startHttpBridge();
  } else {
    console.log('HTTP API bridge not started (packaged or PBM_DEV_BRIDGE unset)');
  }
  startBackupScheduler();
  createMainWindow();
  });
}

app.on('window-all-closed', () => {
  stopBackupScheduler();
  closeDb();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

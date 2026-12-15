import path from 'path';
import { app, BrowserWindow, session } from 'electron';
import { initDatabase, closeDb } from './db';
import { registerIpcHandlers } from './ipc';
import { startBackupScheduler, stopBackupScheduler } from './services/backup';
import { APP_TITLE } from '../shared/constants';

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): void {
  const preloadPath = path.join(__dirname, '..', 'preload', 'index.js');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 700,
    title: APP_TITLE,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const allowedLocal =
      url.startsWith('http://localhost:5173') || url.startsWith('file://');
    if (!allowedLocal) {
      e.preventDefault();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://localhost:5173' : '');
  if (devUrl && process.env.ELECTRON_LOAD_DIST !== '1') {
    void mainWindow.loadURL(devUrl);
  } else {
    const distHtml = path.join(__dirname, '..', '..', '..', 'dist', 'index.html');
    void mainWindow.loadFile(distHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'none'",
        ],
      },
    });
  });

  initDatabase();
  registerIpcHandlers(() => {
    if (mainWindow) {
      mainWindow.webContents.reload();
    }
  });
  startBackupScheduler();
  createMainWindow();
});

app.on('window-all-closed', () => {
  stopBackupScheduler();
  closeDb();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

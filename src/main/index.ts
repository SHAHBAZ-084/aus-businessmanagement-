import path from 'path';
import { app, BrowserWindow, dialog, session } from 'electron';
import { initDatabase, closeDb } from './db';
import { startHttpBridge } from './httpBridge';
import { registerIpcHandlers } from './ipc';
import { startBackupScheduler, stopBackupScheduler } from './services/backup';
import { APP_TITLE } from '../shared/constants';

let mainWindow: BrowserWindow | null = null;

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
      url.startsWith('http://localhost:5173') || url.startsWith('file://');
    if (!allowedLocal) {
      e.preventDefault();
    }
  });

  mainWindow.webContents.on('preload-error', (_event, _path, error) => {
    console.error('Preload failed:', error);
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('Window failed to load:', code, desc, url);
    dialog.showErrorBox(
      APP_TITLE,
      `The app UI failed to load.\n\n${desc}\n${url || ''}\n(code ${code})`
    );
  });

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

app.whenReady().then(() => {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          app.isPackaged
            ? "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' http://127.0.0.1:17865"
            : "default-src 'self' http://localhost:5173 ws://localhost:5173 ws://127.0.0.1:5173; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' http://localhost:5173; connect-src 'self' http://localhost:5173 ws://localhost:5173 ws://127.0.0.1:5173 http://127.0.0.1:17865",
        ],
      },
    });
  });

  try {
    initDatabase();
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
  startHttpBridge();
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

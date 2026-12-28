import { app, BrowserWindow, dialog, WebContents } from 'electron';
import { APP_TITLE } from '../shared/constants';
import { logAppEvent } from './appLog';

function recoveryHtml(message: string): string {
  const safe = message.replace(/</g, '&lt;');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${APP_TITLE}</title>
<style>body{font-family:Segoe UI,sans-serif;margin:40px;background:#f4f5f7;color:#222}
.box{max-width:520px;margin:auto;padding:24px;background:#fff;border-radius:8px;box-shadow:0 2px 8px #0002}
button{font-size:15px;padding:10px 18px;cursor:pointer}</style></head>
<body><div class="box"><h1>Something went wrong</h1><p>${safe}</p>
<p><button type="button" onclick="location.reload()">Reload</button></p></div></body></html>`;
}

export function showReloadPage(wc: WebContents, message: string): void {
  if (wc.isDestroyed()) return;
  const html = recoveryHtml(message);
  void wc.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {
    // ignore
  });
}

export function attachWebContentsRecovery(win: BrowserWindow): void {
  const wc = win.webContents;

  wc.on('render-process-gone', (_event, details) => {
    logAppEvent('renderer', 'render-process-gone', details);
    showReloadPage(wc, 'The app window stopped. Use Reload to try again.');
    void dialog.showMessageBox(win, {
      type: 'warning',
      title: APP_TITLE,
      message: 'The app window stopped unexpectedly.',
      detail: String(details.reason || 'crashed'),
      buttons: ['Reload', 'Close'],
      defaultId: 0,
    }).then((res) => {
      if (res.response === 0 && !wc.isDestroyed()) {
        wc.reload();
      }
    });
  });

  wc.on('unresponsive', () => {
    logAppEvent('renderer', 'unresponsive');
    void dialog
      .showMessageBox(win, {
        type: 'warning',
        title: APP_TITLE,
        message: 'The app is not responding.',
        buttons: ['Reload', 'Wait'],
        defaultId: 1,
      })
      .then((res) => {
        if (res.response === 0 && !wc.isDestroyed()) {
          wc.reload();
        }
      });
  });

  wc.on('responsive', () => {
    logAppEvent('renderer', 'responsive');
  });

  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame) return;
    logAppEvent('renderer', `did-fail-load ${code}`, { desc, url });
    showReloadPage(wc, `Could not load the app (${desc}).`);
  });
}

export function registerAppProcessRecovery(): void {
  app.on('child-process-gone', (_event, details) => {
    logAppEvent('main', 'child-process-gone', details);
  });

  process.on('uncaughtException', (err) => {
    logAppEvent('main', 'uncaughtException', err);
  });

  process.on('unhandledRejection', (reason) => {
    logAppEvent('main', 'unhandledRejection', reason);
  });
}
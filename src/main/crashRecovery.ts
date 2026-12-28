import fs from 'fs';
import path from 'path';
import { app, BrowserWindow, dialog, WebContents } from 'electron';
import { APP_TITLE } from '../shared/constants';
import { logAppEvent } from './appLog';

/** Chromium net::Error — navigation cancelled; not a real failure. */
const ERR_ABORTED = -3;

function recoveryHtml(message: string): string {
  const safe = message.replace(/</g, '&lt;');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${APP_TITLE}</title>
<style>body{font-family:Segoe UI,sans-serif;margin:40px;background:#f4f5f7;color:#222}
.box{max-width:520px;margin:auto;padding:24px;background:#fff;border-radius:8px;box-shadow:0 2px 8px #0002}
button{font-size:15px;padding:10px 18px;cursor:pointer}</style></head>
<body><div class="box"><h1>Something went wrong</h1><p>${safe}</p>
<p><button type="button" id="pbm-reload">Reload</button></p></div>
<script>document.getElementById('pbm-reload').addEventListener('click',function(){location.reload();});</script>
</body></html>`;
}

let recoveryFilePath: string | null = null;

function recoveryPagePath(message: string): string {
  const dir = path.join(app.getPath('userData'), 'recovery');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'reload.html');
  fs.writeFileSync(file, recoveryHtml(message), 'utf-8');
  recoveryFilePath = file;
  return file;
}

export function showReloadPage(wc: WebContents, message: string): void {
  if (wc.isDestroyed()) return;
  try {
    const file = recoveryPagePath(message);
    void wc.loadFile(file).catch((err) => {
      logAppEvent('main', 'recovery loadFile failed', err);
    });
  } catch (err) {
    logAppEvent('main', 'recovery page write failed', err);
  }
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
    if (code === ERR_ABORTED) return;
    if (recoveryFilePath && url && String(url).startsWith('file://') && url.includes('reload.html')) {
      return;
    }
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
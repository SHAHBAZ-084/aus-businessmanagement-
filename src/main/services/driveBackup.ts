import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { getDataDir } from '../db';
import { fileMd5, removeIfExists } from './backupZip';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'CityNest Backups';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

export type DrivePublicStatus = {
  connected: boolean;
  clientId: string;
  hasSecret: boolean;
  status: 'Not connected' | 'Connected' | 'Pending' | 'Uploaded' | 'Failed';
  text: string;
  error: string | null;
  folderUrl: string | null;
};

type DriveSecrets = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  folderId: string;
  folderUrl: string;
  lastStatus: DrivePublicStatus['status'];
  lastError: string | null;
  lastUploadedName: string;
};

type PendingUpload = {
  filePath: string;
  error: string;
};

function secretsPath(): string {
  return path.join(getDataDir(), 'drive-oauth.safe');
}

function pendingPath(): string {
  return path.join(getDataDir(), 'drive-pending.json');
}

function getSafeStorage():
  | {
      isEncryptionAvailable: () => boolean;
      encryptString: (value: string) => Buffer;
      decryptString: (value: Buffer) => string;
    }
  | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      safeStorage?: {
        isEncryptionAvailable: () => boolean;
        encryptString: (value: string) => Buffer;
        decryptString: (value: Buffer) => string;
      };
    };
    return electron.safeStorage || null;
  } catch {
    return null;
  }
}

function openExternal(url: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as { shell: { openExternal: (url: string) => Promise<void> } };
  return electron.shell.openExternal(url);
}

function emptySecrets(): DriveSecrets {
  return {
    clientId: '',
    clientSecret: '',
    refreshToken: '',
    folderId: '',
    folderUrl: '',
    lastStatus: 'Not connected',
    lastError: null,
    lastUploadedName: '',
  };
}

function readSecrets(): DriveSecrets {
  const file = secretsPath();
  if (!fs.existsSync(file)) return emptySecrets();
  const safe = getSafeStorage();
  if (!safe || !safe.isEncryptionAvailable()) {
    return emptySecrets();
  }
  try {
    const raw = safe.decryptString(fs.readFileSync(file));
    const parsed = JSON.parse(raw) as Partial<DriveSecrets>;
    return { ...emptySecrets(), ...parsed };
  } catch {
    return emptySecrets();
  }
}

function writeSecrets(next: DriveSecrets): void {
  const safe = getSafeStorage();
  if (!safe || !safe.isEncryptionAvailable()) {
    throw new Error('Windows could not encrypt the Google Drive secret');
  }
  fs.mkdirSync(getDataDir(), { recursive: true });
  fs.writeFileSync(secretsPath(), safe.encryptString(JSON.stringify(next)));
}

function readPending(): PendingUpload | null {
  try {
    if (!fs.existsSync(pendingPath())) return null;
    return JSON.parse(fs.readFileSync(pendingPath(), 'utf8')) as PendingUpload;
  } catch {
    return null;
  }
}

function writePending(pending: PendingUpload | null): void {
  if (!pending) {
    removeIfExists(pendingPath());
    return;
  }
  fs.mkdirSync(getDataDir(), { recursive: true });
  fs.writeFileSync(pendingPath(), JSON.stringify(pending));
}

function publicStatus(secrets = readSecrets()): DrivePublicStatus {
  const pending = readPending();
  const connected = Boolean(secrets.refreshToken);
  let status = secrets.lastStatus;
  let text = 'Google Drive is not connected';
  let error = secrets.lastError;
  if (!connected) {
    status = 'Not connected';
    text = 'Google Drive is not connected';
  } else if (secrets.lastStatus === 'Pending' || (pending && secrets.lastStatus !== 'Failed')) {
    status = 'Pending';
    text = 'Google Drive upload is pending';
    error = pending?.error || error;
  } else if (pending || status === 'Failed') {
    status = 'Failed';
    text = 'Google Drive upload failed';
    error = pending?.error || error;
  } else if (status === 'Uploaded') {
    text = secrets.lastUploadedName
      ? `Uploaded ${secrets.lastUploadedName}`
      : 'Google Drive is up to date';
    error = null;
  } else {
    status = 'Connected';
    text = 'Google Drive is connected';
    error = null;
  }
  return {
    connected,
    clientId: secrets.clientId,
    hasSecret: Boolean(secrets.clientSecret),
    status,
    text,
    error,
    folderUrl: secrets.folderUrl || null,
  };
}

export function getDrivePublicStatus(): DrivePublicStatus {
  return publicStatus();
}

export function saveDriveCredentials(clientId: string, clientSecret?: string): DrivePublicStatus {
  const current = readSecrets();
  const nextId = clientId.trim();
  const nextSecret = (clientSecret || '').trim() || current.clientSecret;
  writeSecrets({
    ...current,
    clientId: nextId,
    clientSecret: nextSecret,
  });
  return publicStatus();
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function isNetworkError(err: unknown): boolean {
  const message = String((err as Error)?.message || err || '').toLowerCase();
  return (
    message.includes('fetch failed') ||
    message.includes('network') ||
    message.includes('enotfound') ||
    message.includes('econnrefused') ||
    message.includes('etimedout') ||
    message.includes('offline') ||
    message.includes('getaddrinfo')
  );
}

async function exchangeToken(body: URLSearchParams): Promise<{
  access_token: string;
  refresh_token?: string;
}> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || 'Google Drive sign-in failed');
  }
  return { access_token: json.access_token, refresh_token: json.refresh_token };
}

async function accessToken(): Promise<string> {
  const secrets = readSecrets();
  if (!secrets.refreshToken || !secrets.clientId || !secrets.clientSecret) {
    throw new Error('Google Drive is not connected');
  }
  const tokens = await exchangeToken(
    new URLSearchParams({
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
      refresh_token: secrets.refreshToken,
      grant_type: 'refresh_token',
    })
  );
  return tokens.access_token;
}

async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}

async function ensureDriveFolder(token: string): Promise<{ id: string; url: string }> {
  const secrets = readSecrets();
  if (secrets.folderId) {
    return {
      id: secrets.folderId,
      url: secrets.folderUrl || `https://drive.google.com/drive/folders/${secrets.folderId}`,
    };
  }
  const q = encodeURIComponent(
    `name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listed = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name)`
  );
  const listedJson = (await listed.json()) as { files?: Array<{ id: string }>; error?: { message?: string } };
  if (!listed.ok) {
    throw new Error(listedJson.error?.message || 'Could not look up the Google Drive folder');
  }
  let folderId = listedJson.files?.[0]?.id || '';
  if (!folderId) {
    const created = await driveFetch(token, 'https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    const createdJson = (await created.json()) as { id?: string; error?: { message?: string } };
    if (!created.ok || !createdJson.id) {
      throw new Error(createdJson.error?.message || 'Could not create the CityNest Backups folder');
    }
    folderId = createdJson.id;
  }
  const folderUrl = `https://drive.google.com/drive/folders/${folderId}`;
  writeSecrets({ ...readSecrets(), folderId, folderUrl });
  return { id: folderId, url: folderUrl };
}

async function uploadResumable(token: string, filePath: string, folderId: string): Promise<void> {
  const name = path.basename(filePath);
  const size = fs.statSync(filePath).size;
  const start = await driveFetch(
    token,
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,md5Checksum',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/zip',
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ name, parents: [folderId] }),
    }
  );
  if (!start.ok) {
    const errJson = (await start.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(errJson.error?.message || 'Could not start the Google Drive upload');
  }
  const location = start.headers.get('location');
  if (!location) throw new Error('Google Drive did not return an upload address');

  const bytes = fs.readFileSync(filePath);
  const uploaded = await fetch(location, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(size),
    },
    body: bytes,
  });
  const uploadedJson = (await uploaded.json()) as {
    id?: string;
    size?: string;
    md5Checksum?: string;
    error?: { message?: string };
  };
  if (!uploaded.ok || !uploadedJson.id) {
    throw new Error(uploadedJson.error?.message || 'Google Drive upload failed');
  }

  const metaRes = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files/${uploadedJson.id}?fields=id,name,size,md5Checksum`
  );
  const meta = (await metaRes.json()) as {
    size?: string;
    md5Checksum?: string;
    error?: { message?: string };
  };
  if (!metaRes.ok) {
    throw new Error(meta.error?.message || 'Could not confirm the Google Drive upload');
  }
  const localMd5 = fileMd5(filePath);
  if (Number(meta.size) !== size || String(meta.md5Checksum || '').toLowerCase() !== localMd5) {
    throw new Error('Google Drive copy did not match the local backup');
  }
}

async function pruneDriveCopies(token: string, folderId: string, keep: number): Promise<void> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const listed = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name)&pageSize=100`
  );
  const json = (await listed.json()) as {
    files?: Array<{ id: string; name: string }>;
    error?: { message?: string };
  };
  if (!listed.ok) {
    throw new Error(json.error?.message || 'Could not list Google Drive backups');
  }
  const backups = (json.files || [])
    .filter((file) => file.name.startsWith('CityNest-backup-') && file.name.endsWith('.zip'))
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const extra of backups.slice(Math.max(1, keep))) {
    const deleted = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${extra.id}`, {
      method: 'DELETE',
    });
    if (!deleted.ok && deleted.status !== 404) {
      throw new Error('Could not remove an old Google Drive backup');
    }
  }
}

export async function uploadBackupToDrive(
  filePath: string,
  keep: number
): Promise<DrivePublicStatus> {
  const secrets = readSecrets();
  if (!secrets.refreshToken) return publicStatus(secrets);
  try {
    const token = await accessToken();
    const folder = await ensureDriveFolder(token);
    await uploadResumable(token, filePath, folder.id);
    await pruneDriveCopies(token, folder.id, keep);
    writePending(null);
    writeSecrets({
      ...readSecrets(),
      lastStatus: 'Uploaded',
      lastError: null,
      lastUploadedName: path.basename(filePath),
    });
  } catch (err) {
    const message = (err as Error).message || 'Google Drive upload failed';
    if (isNetworkError(err)) {
      writePending({ filePath, error: message });
      writeSecrets({ ...readSecrets(), lastStatus: 'Pending', lastError: message });
    } else {
      writePending({ filePath, error: message });
      writeSecrets({ ...readSecrets(), lastStatus: 'Failed', lastError: message });
    }
  }
  return publicStatus();
}

export async function retryPendingDriveUpload(keep: number): Promise<void> {
  const pending = readPending();
  if (!pending || !readSecrets().refreshToken) return;
  if (!fs.existsSync(pending.filePath)) {
    writePending(null);
    return;
  }
  await uploadBackupToDrive(pending.filePath, keep);
}

function waitForLoopbackCode(
  expectedState: string
): Promise<{ redirectUri: string; code: Promise<string>; close: () => void }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not start the Google sign-in listener'));
        return;
      }
      const redirectUri = `http://127.0.0.1:${address.port}`;
      const code = new Promise<string>((resolveCode, rejectCode) => {
        const timer = setTimeout(() => {
          rejectCode(new Error('Google Drive sign-in timed out'));
        }, 5 * 60 * 1000);
        server.on('request', (req, res) => {
          try {
            const url = new URL(req.url || '/', redirectUri);
            const error = url.searchParams.get('error');
            const state = url.searchParams.get('state') || '';
            const authCode = url.searchParams.get('code') || '';
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            if (error) {
              res.end('Google Drive sign-in was cancelled. You can close this window.');
              clearTimeout(timer);
              rejectCode(new Error(error));
              return;
            }
            if (state !== expectedState || !authCode) {
              res.end('Google Drive sign-in could not be verified. You can close this window.');
              clearTimeout(timer);
              rejectCode(new Error('Google Drive sign-in state did not match'));
              return;
            }
            res.end('Google Drive is connected. You can close this window.');
            clearTimeout(timer);
            resolveCode(authCode);
          } catch (err) {
            clearTimeout(timer);
            rejectCode(err as Error);
          }
        });
      });
      resolve({
        redirectUri,
        code,
        close: () => server.close(),
      });
    });
  });
}

export async function connectGoogleDrive(
  clientId: string,
  clientSecret?: string
): Promise<DrivePublicStatus> {
  saveDriveCredentials(clientId, clientSecret);
  const secrets = readSecrets();
  if (!secrets.clientId || !secrets.clientSecret) {
    throw new Error('Enter the Google Drive Client ID and secret first');
  }
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  const state = base64Url(crypto.randomBytes(16));
  const loopback = await waitForLoopbackCode(state);
  try {
    const auth = new URL(AUTH_URL);
    auth.searchParams.set('client_id', secrets.clientId);
    auth.searchParams.set('redirect_uri', loopback.redirectUri);
    auth.searchParams.set('response_type', 'code');
    auth.searchParams.set('scope', DRIVE_SCOPE);
    auth.searchParams.set('code_challenge', challenge);
    auth.searchParams.set('code_challenge_method', 'S256');
    auth.searchParams.set('state', state);
    auth.searchParams.set('access_type', 'offline');
    auth.searchParams.set('prompt', 'consent');
    await openExternal(auth.toString());
    const code = await loopback.code;
    const tokens = await exchangeToken(
      new URLSearchParams({
        client_id: secrets.clientId,
        client_secret: secrets.clientSecret,
        code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: loopback.redirectUri,
      })
    );
    if (!tokens.refresh_token) {
      throw new Error('Google did not return a refresh token. Disconnect and connect again.');
    }
    writeSecrets({
      ...readSecrets(),
      refreshToken: tokens.refresh_token,
      lastStatus: 'Connected',
      lastError: null,
    });
    const token = tokens.access_token;
    await ensureDriveFolder(token);
    return publicStatus();
  } finally {
    loopback.close();
  }
}

export function disconnectGoogleDrive(): DrivePublicStatus {
  const current = readSecrets();
  writePending(null);
  writeSecrets({
    ...emptySecrets(),
    clientId: current.clientId,
    clientSecret: current.clientSecret,
  });
  return publicStatus();
}

export async function openDriveFolder(): Promise<{ ok: boolean; error?: string }> {
  const status = publicStatus();
  if (!status.folderUrl) return { ok: false, error: 'Connect Google Drive first' };
  await openExternal(status.folderUrl);
  return { ok: true };
}

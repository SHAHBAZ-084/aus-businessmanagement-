/**
 * Fallback API when running in a normal browser (no Electron preload).
 * Talks to the desktop app's local HTTP bridge on 127.0.0.1:17865.
 * Requires PBM_DEV_BRIDGE=1 on the Electron process and a per-launch token.
 */

const BRIDGE = 'http://127.0.0.1:17865';

let cachedToken: string | null = null;

async function getBridgeToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  const res = await fetch(`${BRIDGE}/token`, { method: 'GET' });
  if (!res.ok) throw new Error('Bridge token unavailable');
  const data = (await res.json()) as { token?: string };
  if (!data.token) throw new Error('Bridge token missing');
  cachedToken = data.token;
  return cachedToken;
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const token = await getBridgeToken();
  const res = await fetch(`${BRIDGE}/invoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ channel, args }),
  });
  const data = (await res.json()) as { ok?: boolean; result?: T; error?: string };
  if (!res.ok || data.ok === false) {
    const message = data.error || `Bridge call failed: ${channel}`;
    if (/sign in required/i.test(message)) {
      window.dispatchEvent(new Event('pbm-session-locked'));
    }
    throw new Error(message);
  }
  return data.result as T;
}

function channelProxy(prefix: string): Record<string, (...args: unknown[]) => Promise<unknown>> {
  return new Proxy(
    {},
    {
      get(_t, prop: string) {
        return (...args: unknown[]) => invoke(`${prefix}:${prop}`, ...args);
      },
    }
  );
}

export function installBrowserApi(): void {
  if ((window as unknown as { api?: unknown }).api) return;

  const api = {
    auth: channelProxy('auth'),
    settings: channelProxy('settings'),
    businesses: channelProxy('businesses'),
    lists: channelProxy('lists'),
    tax: channelProxy('tax'),
    holidays: channelProxy('holidays'),
    contacts: channelProxy('contacts'),
    properties: channelProxy('properties'),
    leave: channelProxy('leave'),
    jobs: channelProxy('jobs'),
    tasks: channelProxy('tasks'),
    invoices: channelProxy('invoices'),
    repeating: channelProxy('repeating'),
    bills: channelProxy('bills'),
    transactions: channelProxy('transactions'),
    payroll: channelProxy('payroll'),
    search: channelProxy('search'),
    reports: channelProxy('reports'),
    notifications: channelProxy('notifications'),
    backup: channelProxy('backup'),
    documents: channelProxy('documents'),
    templates: channelProxy('templates'),
    portfolio: channelProxy('portfolio'),
    audit: channelProxy('audit'),
  };

  (window as unknown as { api: typeof api }).api = api;
}

export async function bridgeAvailable(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 800);
    const res = await fetch(`${BRIDGE}/health`, { method: 'GET', signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

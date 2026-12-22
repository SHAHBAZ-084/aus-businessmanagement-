import { afterEach, describe, expect, it } from 'vitest';
import {
  BRIDGE_ALLOW_CHANNELS,
  DEV_ORIGIN,
  shouldStartHttpBridge,
  stopHttpBridge,
} from '../src/main/httpBridge';
import { PRODUCTION_CSP } from '../src/shared/csp';
import {
  assertChannelAllowed,
  lockSession,
  markAdminElevated,
  markSessionUnlocked,
  resetSessionGateForTests,
} from '../src/main/sessionGate';

describe('HTTP bridge gating', () => {
  afterEach(() => {
    stopHttpBridge();
    resetSessionGateForTests();
  });

  it('never starts when packaged', () => {
    expect(
      shouldStartHttpBridge({ isPackaged: true, env: { PBM_DEV_BRIDGE: '1' } })
    ).toBe(false);
  });

  it('never starts in unpackaged mode without PBM_DEV_BRIDGE', () => {
    expect(shouldStartHttpBridge({ isPackaged: false, env: {} })).toBe(false);
  });

  it('starts only when unpackaged and PBM_DEV_BRIDGE=1', () => {
    expect(
      shouldStartHttpBridge({ isPackaged: false, env: { PBM_DEV_BRIDGE: '1' } })
    ).toBe(true);
  });

  it('excludes backup and credential channels from allow-list', () => {
    expect(BRIDGE_ALLOW_CHANNELS.has('backup:runNow')).toBe(false);
    expect(BRIDGE_ALLOW_CHANNELS.has('backup:restore')).toBe(false);
    expect(BRIDGE_ALLOW_CHANNELS.has('auth:changeCredentials')).toBe(false);
    expect(BRIDGE_ALLOW_CHANNELS.has('auth:changeUserPassword')).toBe(false);
    expect(BRIDGE_ALLOW_CHANNELS.has('auth:changeAdminPassword')).toBe(false);
    expect(BRIDGE_ALLOW_CHANNELS.has('auth:adminLogin')).toBe(true);
    expect(BRIDGE_ALLOW_CHANNELS.has('businesses:delete')).toBe(false);
    expect(BRIDGE_ALLOW_CHANNELS.has('contacts:listPage')).toBe(true);
  });

  it('dev origin constant is exact localhost Vite URL', () => {
    expect(DEV_ORIGIN).toBe('http://localhost:5173');
  });
});

describe('production CSP', () => {
  it("connect-src is exactly 'none'", () => {
    expect(PRODUCTION_CSP).toContain("connect-src 'none'");
    expect(PRODUCTION_CSP).not.toContain('17865');
    expect(PRODUCTION_CSP).toBe(
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'"
    );
  });
});

describe('IPC session gate', () => {
  afterEach(() => resetSessionGateForTests());

  it('refuses data channels before login', () => {
    expect(() => assertChannelAllowed('contacts:listPage')).toThrow(/Sign in required/);
  });

  it('allows auth:login and settings:getAll before login', () => {
    expect(() => assertChannelAllowed('auth:login')).not.toThrow();
    expect(() => assertChannelAllowed('settings:getAll')).not.toThrow();
    expect(() => assertChannelAllowed('auth:adminLogin')).toThrow(/Sign in required/);
  });

  it('allows data channels after login', () => {
    markSessionUnlocked();
    expect(() => assertChannelAllowed('contacts:listPage')).not.toThrow();
    expect(() => assertChannelAllowed('invoices:listPage')).not.toThrow();
  });

  it('lock clears session again', () => {
    markSessionUnlocked();
    lockSession();
    expect(() => assertChannelAllowed('contacts:listPage')).toThrow(/Sign in required/);
  });

  it('admin mutations need elevation', () => {
    markSessionUnlocked();
    expect(() => assertChannelAllowed('businesses:delete')).toThrow(/Admin sign in/);
    markSessionUnlocked();
    expect(() => assertChannelAllowed('businesses:delete')).toThrow(/Admin sign in/);
    markAdminElevated();
    expect(() => assertChannelAllowed('businesses:delete')).not.toThrow();
  });
});

import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  corsHeadersForOrigin,
  DEV_ORIGIN,
  isAuthorizedBridgeToken,
} from '../src/main/httpBridge';

describe('HTTP bridge auth + CORS helpers', () => {
  it('rejects missing token', () => {
    const token = crypto.randomBytes(32);
    expect(isAuthorizedBridgeToken(undefined, token)).toBe(false);
    expect(isAuthorizedBridgeToken('Bearer', token)).toBe(false);
  });

  it('accepts matching Bearer token (constant-time path)', () => {
    const token = crypto.randomBytes(32);
    const hex = token.toString('hex');
    expect(isAuthorizedBridgeToken(`Bearer ${hex}`, token)).toBe(true);
    expect(isAuthorizedBridgeToken(`Bearer ${'00'.repeat(32)}`, token)).toBe(false);
  });

  it('CORS only for exact DEV_ORIGIN — never reflects foreign Origin', () => {
    expect(corsHeadersForOrigin(DEV_ORIGIN)?.['Access-Control-Allow-Origin']).toBe(DEV_ORIGIN);
    expect(corsHeadersForOrigin('http://evil.example')).toBeNull();
    expect(corsHeadersForOrigin('http://127.0.0.1:5173')).toBeNull();
    expect(corsHeadersForOrigin(undefined)).toBeNull();
  });
});

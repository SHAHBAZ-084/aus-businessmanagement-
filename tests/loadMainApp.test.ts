import { describe, expect, it } from 'vitest';
import { isRecoveryPageUrl } from '../src/main/loadMainApp';

describe('loadMainApp', () => {
  it('detects recovery page URLs', () => {
    expect(
      isRecoveryPageUrl('file:///C:/Users/x/AppData/Roaming/property-business-management/recovery/reload.html')
    ).toBe(true);
    expect(isRecoveryPageUrl('file:///C:/app/dist/index.html')).toBe(false);
  });
});
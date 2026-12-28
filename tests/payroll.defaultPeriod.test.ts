import { describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { getDefaultPayPeriod } from '../src/main/services/payroll';

describe('getDefaultPayPeriod', () => {
  it('returns payroll_configured false without throwing when settings are missing', () => {
    const ctx = createTestDb('payroll-default-period');
    try {
      const row = getDefaultPayPeriod(1, ctx.db);
      expect(row.payroll_configured).toBe(false);
      expect(row.period_start).toBe('');
      expect(row.period_end).toBe('');
    } finally {
      ctx.close();
    }
  });
});